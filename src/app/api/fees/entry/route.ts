import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'
import { logAudit, memberLabel } from '@/lib/feeAudit'

const BUCKET = 'fee-receipts'
const MAX_FILE = 4 * 1024 * 1024

/**
 * 결제 입력 화면용 조회.
 *   (인자 없음)                  → 강사 목록 + 회원명 목록 (금액 없음)
 *   ?member_id=&year=&month=     → 그 회원의 해당 월 입력 금액과 입력 기록
 */
export async function GET(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const sp = req.nextUrl.searchParams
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

  const year = Number(sp.get('year')), month = Number(sp.get('month'))
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return fail('잘못된 요청입니다')
  const [cell, entries] = await Promise.all([
    supabaseAdmin.from('fee_payments').select('amount, mark').eq('member_id', memberId).eq('year', year).eq('month', month).maybeSingle(),
    supabaseAdmin.from('fee_entries').select('id, amount, method, receipt_path, memo, created_by, created_by_name, created_at')
      .eq('member_id', memberId).eq('year', year).eq('month', month).order('created_at', { ascending: false }),
  ])
  const err = cell.error ?? entries.error
  if (err) return fail(err.message, 500)
  return ok({
    amount: cell.data?.amount ?? 0,
    mark: cell.data?.mark ?? null,
    entries: (entries.data ?? []).map(e => ({
      id: e.id, amount: e.amount, method: e.method, has_receipt: !!e.receipt_path, memo: e.memo ?? null,
      created_by_name: e.created_by_name, created_at: e.created_at,
      can_delete: g.role === 'owner' || e.created_by === g.id,
    })),
  }, { sensitive: true })
}

/** 결제 1건 입력: 장부의 해당 월 금액에 더하고, 영수증과 함께 기록을 남긴다. 현금이 아니면 영수증 사진 필수. */
export async function POST(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g

  const form = await req.formData().catch(() => null)
  if (!form) return fail('잘못된 요청입니다')
  const memberId = String(form.get('member_id') ?? '')
  const year = Number(form.get('year')), month = Number(form.get('month')), amount = Number(form.get('amount'))
  const method = String(form.get('method') ?? '')
  const file = form.get('receipt')
  const memo = String(form.get('memo') ?? '').trim().slice(0, 200) || null

  if (!memberId || !Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return fail('잘못된 요청입니다')
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000) return fail('금액을 올바르게 입력하세요')
  if (method !== 'card' && method !== 'cash') return fail('결제 방법이 올바르지 않습니다')
  const hasFile = file instanceof File && file.size > 0
  if (method !== 'cash' && !hasFile) return fail('영수증 사진을 첨부하세요. 현금 결제만 영수증 없이 입력할 수 있습니다.')

  const { data: member } = await supabaseAdmin.from('fee_members').select('id').eq('id', memberId).maybeSingle()
  if (!member) return fail('회원을 찾을 수 없습니다', 404)

  let receiptPath: string | null = null
  if (hasFile) {
    const f = file as File
    if (!f.type.startsWith('image/')) return fail('영수증은 사진 파일만 올릴 수 있습니다')
    if (f.size > MAX_FILE) return fail('사진 용량이 너무 큽니다')
    receiptPath = `${year}/${String(month).padStart(2, '0')}/${randomUUID()}.jpg`
    const body = Buffer.from(await f.arrayBuffer())
    let up = await supabaseAdmin.storage.from(BUCKET).upload(receiptPath, body, { contentType: f.type })
    if (up.error && /bucket/i.test(up.error.message)) {
      await supabaseAdmin.storage.createBucket(BUCKET, { public: false })
      up = await supabaseAdmin.storage.from(BUCKET).upload(receiptPath, body, { contentType: f.type })
    }
    if (up.error) return fail('영수증 저장 실패: ' + up.error.message, 500)
  }

  const { data: entry, error } = await supabaseAdmin.from('fee_entries')
    .insert({ member_id: memberId, year, month, amount, method, receipt_path: receiptPath, memo, created_by: g.id, created_by_name: g.name })
    .select('id').single()
  if (error) {
    if (receiptPath) await supabaseAdmin.storage.from(BUCKET).remove([receiptPath])
    return fail(error.message, 500)
  }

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
    if (receiptPath) await supabaseAdmin.storage.from(BUCKET).remove([receiptPath])
    return fail(up2.error.message, 500)
  }
  return ok({ ok: true, id: entry.id, total })
}

/** 입력 취소: 기록을 지우고 장부 금액에서 뺀다. 대표는 모두, 결제담당은 본인이 넣은 것만. */
export async function DELETE(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return fail('잘못된 요청입니다')

  const { data: e } = await supabaseAdmin.from('fee_entries')
    .select('id, member_id, year, month, amount, receipt_path, created_by').eq('id', id).maybeSingle()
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
  if (e.receipt_path) await supabaseAdmin.storage.from(BUCKET).remove([e.receipt_path])
  await logAudit(g, { action: 'entry_cancel', member_id: e.member_id, ...(await memberLabel(e.member_id)), year: e.year, month: e.month,
    before: e.amount.toLocaleString('ko-KR') + ' 입력', after: '취소 (남은 금액 ' + total.toLocaleString('ko-KR') + ')' })
  return ok({ ok: true, total })
}
