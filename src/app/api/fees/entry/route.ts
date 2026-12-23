import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'
import { logAudit, memberLabel } from '@/lib/feeAudit'
import { METHOD_LABEL } from '@/lib/feeCalc'
import { LESSONS_MISSING, lessonsMissing, parseLessons } from '@/lib/lessonCounts'

const BUCKET = 'fee-receipts'
const MAX_FILE = 4 * 1024 * 1024
const MAX_TOTAL = 4 * 1024 * 1024   // 요청 한 번에 보낼 수 있는 크기 제한(약 4.5MB) 안쪽
const MAX_RECEIPTS = 5

type One<T> = T | T[] | null | undefined
const one = <T,>(v: One<T>): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)

type DbErr = { message: string; code?: string } | null
/** 횟수 칸(lessons)까지 읽되, 그 칸을 아직 만들지 않았으면 빼고 읽는다 */
async function withLessons<R extends { error: DbErr }>(run: (cols: string) => PromiseLike<R>, cols: string): Promise<R> {
  const r = await run(cols + ', lessons')
  return lessonsMissing(r.error) ? run(cols) : r
}

/** 영수증 경로 목록. 예전 기록은 receipt_path 한 장만 있다. */
function pathsOf(e: { receipt_paths?: string[] | null; receipt_path?: string | null }): string[] {
  if (e.receipt_paths && e.receipt_paths.length) return e.receipt_paths
  return e.receipt_path ? [e.receipt_path] : []
}

/**
 * 결제 입력 화면용 조회 (대표, 결제담당).
 *   (인자 없음)                  → 강사 목록 + 회원명 목록 (금액 없음)
 *   ?member_id=&year=&month=     → 그 회원의 해당 월 입력 금액과 입력 기록(메모·영수증 장수)
 *   ?list=1&year=&month=         → 그 달에 입력된 기록 전체 (누가 넣었는지 포함)
 *   ?receipts=<입력 id>          → 그 입력의 영수증 사진 주소들(5분간 유효)
 *   ?cancels=1&year=&month=      → 그 달 결제 입력 취소 내역 (경고 표시용)
 */
export async function GET(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const sp = req.nextUrl.searchParams

  const receiptsOf = sp.get('receipts')
  if (receiptsOf) {
    const { data: e } = await supabaseAdmin.from('fee_entries').select('receipt_path, receipt_paths').eq('id', receiptsOf).maybeSingle()
    const paths = e ? pathsOf(e) : []
    if (paths.length === 0) return fail('영수증이 없습니다', 404)
    const { data, error } = await supabaseAdmin.storage.from(BUCKET).createSignedUrls(paths, 300)
    if (error || !data) return fail(error?.message ?? '영수증을 열 수 없습니다', 500)
    return ok({ urls: data.map(d => d.signedUrl).filter(Boolean) }, { sensitive: true })
  }

  const year = Number(sp.get('year')), month = Number(sp.get('month'))
  const periodOk = Number.isInteger(year) && Number.isInteger(month) && month >= 1 && month <= 12

  if (sp.get('cancels')) {
    if (!periodOk) return fail('잘못된 요청입니다')
    const { data, error } = await supabaseAdmin.from('fee_audit')
      .select('id, at, actor_name, member_name, coach_name, before_value, after_value')
      .eq('action', 'entry_cancel').eq('year', year).eq('month', month).order('at', { ascending: false }).limit(200)
    if (error) return fail(error.message, 500)
    return ok(data, { sensitive: true })
  }

  if (sp.get('list')) {
    if (!periodOk) return fail('잘못된 요청입니다')
    const { data, error } = await withLessons(cols => supabaseAdmin.from('fee_entries').select(cols)
      .eq('year', year).eq('month', month).order('created_at', { ascending: false }).limit(2000),
      'id, amount, method, receipt_path, receipt_paths, memo, created_at, created_by, created_by_name, member:fee_members(name, coach:fee_coaches(name))')
    if (error) return fail(error.message, 500)
    type Row = {
      id: string; amount: number; method: string; receipt_path: string | null; receipt_paths: string[] | null; memo: string | null; created_at: string
      lessons?: number | null; created_by: string | null; created_by_name: string | null
      member: One<{ name: string; coach: One<{ name: string }> }>
    }
    return ok((data as unknown as Row[]).map(r => {
      const m = one(r.member)
      return {
        id: r.id, amount: r.amount, method: r.method, memo: r.memo ?? null, lessons: r.lessons ?? null, created_at: r.created_at,
        receipt_count: pathsOf(r).length, member_name: m?.name ?? '', coach_name: one(m?.coach)?.name ?? '',
        created_by_name: r.created_by_name ?? '', is_mine: r.created_by === g.id,
        can_delete: g.role === 'owner' || r.created_by === g.id,
      }
    }), { sensitive: true })
  }

  const memberId = sp.get('member_id')
  if (!memberId) {
    const coaches = await supabaseAdmin.from('fee_coaches').select('id, name').eq('is_active', true).order('sort_order')
    if (coaches.error) return fail(coaches.error.message, 500)
    const ids = (coaches.data ?? []).map(c => c.id)
    const members = await supabaseAdmin.from('fee_members').select('id, coach_id, name')
      .in('coach_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']).order('name').limit(5000)
    if (members.error) return fail(members.error.message, 500)
    return ok({ coaches: coaches.data, members: members.data }, { sensitive: true })
  }

  if (!periodOk) return fail('잘못된 요청입니다')
  const [cell, entries] = await Promise.all([
    supabaseAdmin.from('fee_payments').select('amount, mark').eq('member_id', memberId).eq('year', year).eq('month', month).maybeSingle(),
    withLessons(cols => supabaseAdmin.from('fee_entries').select(cols)
      .eq('member_id', memberId).eq('year', year).eq('month', month).order('created_at', { ascending: false }),
      'id, amount, method, receipt_path, receipt_paths, memo, created_by, created_by_name, created_at'),
  ])
  const err = cell.error ?? entries.error
  if (err) return fail(err.message, 500)
  type Ent = {
    id: string; amount: number; method: string; receipt_path: string | null; receipt_paths: string[] | null; memo: string | null
    lessons?: number | null; created_by: string | null; created_by_name: string | null; created_at: string
  }
  const list = (entries.data ?? []) as unknown as Ent[]
  return ok({
    amount: cell.data?.amount ?? 0,
    mark: cell.data?.mark ?? null,
    // 그 달 수업 횟수: 입력마다 적은 횟수의 합 (하나도 적지 않았으면 null)
    lessons: list.some(e => e.lessons != null) ? list.reduce((a, e) => a + (e.lessons ?? 0), 0) : null,
    entries: list.map(e => ({
      id: e.id, amount: e.amount, method: e.method, memo: e.memo ?? null, lessons: e.lessons ?? null,
      receipt_count: pathsOf(e).length, has_receipt: pathsOf(e).length > 0,
      created_by_name: e.created_by_name, created_at: e.created_at,
      can_delete: g.role === 'owner' || e.created_by === g.id,
    })),
  }, { sensitive: true })
}

/** 결제 1건 입력: 장부의 해당 월 금액에 더하고, 영수증(여러 장 가능)·메모와 함께 기록을 남긴다. 방식은 카드·현금·계좌. 카드만 영수증 필수. */
export async function POST(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g

  const form = await req.formData().catch(() => null)
  if (!form) return fail('잘못된 요청입니다')
  const memberId = String(form.get('member_id') ?? '')
  const year = Number(form.get('year')), month = Number(form.get('month')), amount = Number(form.get('amount'))
  const method = String(form.get('method') ?? '')
  const files = form.getAll('receipt').filter((f): f is File => f instanceof File && f.size > 0)
  const memo = String(form.get('memo') ?? '').trim().slice(0, 200) || null
  const lessons = parseLessons(form.get('lessons'))

  if (lessons === undefined) return fail('수업 횟수는 1~99 사이 숫자로 입력하세요')
  if (!memberId || !Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return fail('잘못된 요청입니다')
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000) return fail('금액을 올바르게 입력하세요')
  if (method !== 'card' && method !== 'cash' && method !== 'transfer') return fail('결제 방법이 올바르지 않습니다')
  if (method === 'card' && files.length === 0) return fail('카드 결제는 영수증 사진을 첨부해야 합니다.')
  if (files.length > MAX_RECEIPTS) return fail(`영수증은 ${MAX_RECEIPTS}장까지 첨부할 수 있습니다`)
  if (files.some(f => !f.type.startsWith('image/'))) return fail('영수증은 사진 파일만 올릴 수 있습니다')
  if (files.some(f => f.size > MAX_FILE) || files.reduce((a, f) => a + f.size, 0) > MAX_TOTAL) return fail('사진 용량이 너무 큽니다')

  const { data: member } = await supabaseAdmin.from('fee_members').select('id').eq('id', memberId).maybeSingle()
  if (!member) return fail('회원을 찾을 수 없습니다', 404)

  const paths: string[] = []
  const cleanup = async () => { if (paths.length) await supabaseAdmin.storage.from(BUCKET).remove(paths) }
  for (const f of files) {
    const path = `${year}/${String(month).padStart(2, '0')}/${randomUUID()}.jpg`
    const body = Buffer.from(await f.arrayBuffer())
    let up = await supabaseAdmin.storage.from(BUCKET).upload(path, body, { contentType: f.type })
    if (up.error && /bucket/i.test(up.error.message)) {
      await supabaseAdmin.storage.createBucket(BUCKET, { public: false })
      up = await supabaseAdmin.storage.from(BUCKET).upload(path, body, { contentType: f.type })
    }
    if (up.error) { await cleanup(); return fail('영수증 저장 실패: ' + up.error.message, 500) }
    paths.push(path)
  }

  const { data: entry, error } = await supabaseAdmin.from('fee_entries')
    .insert({
      member_id: memberId, year, month, amount, method, memo, ...(lessons === null ? {} : { lessons }),
      receipt_path: paths[0] ?? null, receipt_paths: paths.length ? paths : null,
      created_by: g.id, created_by_name: g.name,
    })
    .select('id').single()
  if (error) { await cleanup(); return fail(lessonsMissing(error) ? LESSONS_MISSING : error.message, 500) }

  // 장부 칸에 반영 (기존 금액 + 이번 금액). '중단' 같은 표시는 지운다.
  const { data: cell } = await supabaseAdmin.from('fee_payments').select('amount')
    .eq('member_id', memberId).eq('year', year).eq('month', month).maybeSingle()
  const total = (cell?.amount ?? 0) + amount
  const up2 = await supabaseAdmin.from('fee_payments').upsert(
    { member_id: memberId, year, month, amount: total, mark: null, updated_at: new Date().toISOString() },
    { onConflict: 'member_id,year,month' },
  )
  if (up2.error) {
    await supabaseAdmin.from('fee_entries').delete().eq('id', entry.id)
    await cleanup()
    return fail(up2.error.message, 500)
  }
  return ok({ ok: true, id: entry.id, total })
}

/**
 * 입력 수정: 금액·결제 방식·메모를 고치고 사진을 더 붙인다. 장부 금액은 차액만큼 조정한다.
 * 대표는 모두, 결제담당은 본인이 넣은 것만. 회원·월은 바꿀 수 없다(그 경우는 취소 후 다시 입력).
 */
export async function PATCH(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g

  const form = await req.formData().catch(() => null)
  if (!form) return fail('잘못된 요청입니다')
  const id = String(form.get('id') ?? '')
  const amount = Number(form.get('amount'))
  const method = String(form.get('method') ?? '')
  const files = form.getAll('receipt').filter((f): f is File => f instanceof File && f.size > 0)
  const memo = String(form.get('memo') ?? '').trim().slice(0, 200) || null
  if (!id) return fail('잘못된 요청입니다')
  // 횟수: 보내지 않으면 그대로 두고, 빈 값으로 보내면 지운다
  const lessonsIn = form.has('lessons') ? parseLessons(form.get('lessons')) : undefined
  if (form.has('lessons') && lessonsIn === undefined) return fail('수업 횟수는 1~99 사이 숫자로 입력하세요')

  type Ent = {
    id: string; member_id: string; year: number; month: number; amount: number; method: string; memo: string | null
    receipt_path: string | null; receipt_paths: string[] | null; created_by: string | null; lessons?: number | null
  }
  const found = await withLessons(cols => supabaseAdmin.from('fee_entries').select(cols).eq('id', id).maybeSingle(),
    'id, member_id, year, month, amount, method, memo, receipt_path, receipt_paths, created_by')
  const e = found.data as unknown as Ent | null
  if (!e) return fail('입력 기록을 찾을 수 없습니다', 404)
  if (g.role !== 'owner' && e.created_by !== g.id) return fail('본인이 입력한 것만 수정할 수 있습니다', 403)
  const oldLessons = e.lessons ?? null
  const lessons = lessonsIn === undefined ? oldLessons : lessonsIn
  const lessonsChanged = lessons !== oldLessons

  const oldPaths = pathsOf(e)
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000) return fail('금액을 올바르게 입력하세요')
  if (method !== 'card' && method !== 'cash' && method !== 'transfer') return fail('결제 방법이 올바르지 않습니다')
  if (method === 'card' && oldPaths.length + files.length === 0) return fail('카드 결제는 영수증 사진을 첨부해야 합니다.')
  if (oldPaths.length + files.length > MAX_RECEIPTS) return fail(`영수증은 ${MAX_RECEIPTS}장까지 첨부할 수 있습니다`)
  if (files.some(f => !f.type.startsWith('image/'))) return fail('영수증은 사진 파일만 올릴 수 있습니다')
  if (files.some(f => f.size > MAX_FILE) || files.reduce((a, f) => a + f.size, 0) > MAX_TOTAL) return fail('사진 용량이 너무 큽니다')

  const added: string[] = []
  const cleanup = async () => { if (added.length) await supabaseAdmin.storage.from(BUCKET).remove(added) }
  for (const f of files) {
    const path = `${e.year}/${String(e.month).padStart(2, '0')}/${randomUUID()}.jpg`
    const up = await supabaseAdmin.storage.from(BUCKET).upload(path, Buffer.from(await f.arrayBuffer()), { contentType: f.type })
    if (up.error) { await cleanup(); return fail('영수증 저장 실패: ' + up.error.message, 500) }
    added.push(path)
  }
  const paths = [...oldPaths, ...added]

  const upd = await supabaseAdmin.from('fee_entries')
    .update({ amount, method, memo, receipt_path: paths[0] ?? null, receipt_paths: paths.length ? paths : null, ...(lessonsChanged ? { lessons } : {}) }).eq('id', id)
  if (upd.error) { await cleanup(); return fail(lessonsMissing(upd.error) ? LESSONS_MISSING : upd.error.message, 500) }

  // 장부 칸은 차액만큼만 조정한다 (같은 달의 다른 입력은 그대로)
  const delta = amount - e.amount
  let total: number | null = null
  if (delta !== 0) {
    const { data: cell } = await supabaseAdmin.from('fee_payments').select('amount')
      .eq('member_id', e.member_id).eq('year', e.year).eq('month', e.month).maybeSingle()
    total = Math.max(0, (cell?.amount ?? 0) + delta)
    const r = total === 0
      ? await supabaseAdmin.from('fee_payments').delete().eq('member_id', e.member_id).eq('year', e.year).eq('month', e.month)
      : await supabaseAdmin.from('fee_payments').upsert(
          { member_id: e.member_id, year: e.year, month: e.month, amount: total, mark: null, updated_at: new Date().toISOString() },
          { onConflict: 'member_id,year,month' },
        )
    if (r.error) {
      await supabaseAdmin.from('fee_entries')
        .update({ amount: e.amount, method: e.method, memo: e.memo, receipt_path: e.receipt_path, receipt_paths: e.receipt_paths, ...(lessonsChanged ? { lessons: oldLessons } : {}) }).eq('id', id)
      await cleanup()
      return fail(r.error.message, 500)
    }
  }

  const label = (a: number, m: string, memoText: string | null, n: number | null) =>
    `${a.toLocaleString('ko-KR')} ${METHOD_LABEL[m] ?? m}${n ? ` · ${n}회` : ''}${memoText ? ` · ${memoText}` : ''}`
  if (delta !== 0 || method !== e.method || memo !== (e.memo ?? null) || added.length || lessonsChanged) {
    await logAudit(g, { action: 'entry_edit', member_id: e.member_id, ...(await memberLabel(e.member_id)), year: e.year, month: e.month,
      before: label(e.amount, e.method, e.memo ?? null, oldLessons),
      after: label(amount, method, memo, lessons) + (added.length ? ` · 사진 ${added.length}장 추가` : '') })
  }
  return ok({ ok: true, total })
}

/** 입력 취소: 기록을 지우고 장부 금액에서 뺀다. 대표는 모두, 결제담당은 본인이 넣은 것만. */
export async function DELETE(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return fail('잘못된 요청입니다')

  const { data: e } = await supabaseAdmin.from('fee_entries')
    .select('id, member_id, year, month, amount, receipt_path, receipt_paths, created_by').eq('id', id).maybeSingle()
  if (!e) return fail('입력 기록을 찾을 수 없습니다', 404)
  if (g.role !== 'owner' && e.created_by !== g.id) return fail('본인이 입력한 것만 취소할 수 있습니다', 403)

  const del = await supabaseAdmin.from('fee_entries').delete().eq('id', id)
  if (del.error) return fail(del.error.message, 500)

  const { data: cell } = await supabaseAdmin.from('fee_payments').select('amount')
    .eq('member_id', e.member_id).eq('year', e.year).eq('month', e.month).maybeSingle()
  const total = Math.max(0, (cell?.amount ?? 0) - e.amount)
  const q = total === 0
    ? supabaseAdmin.from('fee_payments').delete().eq('member_id', e.member_id).eq('year', e.year).eq('month', e.month)
    : supabaseAdmin.from('fee_payments').update({ amount: total, updated_at: new Date().toISOString() })
        .eq('member_id', e.member_id).eq('year', e.year).eq('month', e.month)
  const r = await q
  if (r.error) return fail(r.error.message, 500)
  const paths = pathsOf(e)
  if (paths.length) await supabaseAdmin.storage.from(BUCKET).remove(paths)
  await logAudit(g, { action: 'entry_cancel', member_id: e.member_id, ...(await memberLabel(e.member_id)), year: e.year, month: e.month,
    before: e.amount.toLocaleString('ko-KR') + ' 입력', after: '취소 (남은 금액 ' + total.toLocaleString('ko-KR') + ')' })
  return ok({ ok: true, total })
}
