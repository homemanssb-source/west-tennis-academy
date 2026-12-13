import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'
import { STEP } from '@/lib/timetable'

const COLS = 'id, coach_id, weekday, start_min, end_min, name, from_ym, return_ym, sub_names, memo, created_by_name'
const MISSING = '휴원 기능을 쓰려면 Supabase 에서 db/migration_timetable_leaves.sql 을 먼저 실행해야 합니다'

interface Row { id: string; from_ym: number; return_ym: number | null; sub_names: string[] }

const cleanNames = (v: unknown): string[] => Array.isArray(v)
  ? Array.from(new Set<string>(v.map(n => String(n).trim()).filter(n => n && n.length <= 40))).slice(0, 10)
  : []
/** 돌아오는 달: null·빈 값 = 미정, 아니면 정수 ym. 잘못된 값이면 undefined */
const cleanYm = (v: unknown): number | null | undefined => {
  if (v === null || v === '' || v === undefined) return null
  const n = Number(v)
  return Number.isInteger(n) && n > 2000 * 12 && n < 2200 * 12 ? n : undefined
}
const dbFail = (e: { message: string; code?: string }) => fail(e.code === '42P01' || e.code === 'PGRST205' ? MISSING : e.message, 500)

// 지금 쉬고 있거나 앞으로 쉴 회원 목록 (이번 달에 돌아오는 사람까지)
export async function GET(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const now = new Date()
  const from = parseInt(req.nextUrl.searchParams.get('from') ?? '', 10) || now.getFullYear() * 12 + now.getMonth() + 1
  const { data, error } = await supabaseAdmin.from('tt_leaves').select(COLS)
    .or(`return_ym.is.null,return_ym.gte.${from}`).order('return_ym', { nullsFirst: false }).order('created_at').limit(2000)
  if (error) return dbFail(error)
  return ok(data)
}

// 휴원 처리. 예약금을 받으면서 넣을 수 있도록 결제담당도 가능.
export async function POST(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  const weekday = Number(b?.weekday), start = Number(b?.start_min), end = Number(b?.end_min)
  const name = String(b?.name ?? '').trim()
  const fromYm = cleanYm(b?.from_ym), returnYm = cleanYm(b?.return_ym)
  if (!b?.coach_id || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) return fail('잘못된 요청입니다')
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 1440 || end <= start || start % STEP || end % STEP) return fail('시간이 올바르지 않습니다')
  if (!name || name.length > 40) return fail('쉬는 회원명을 입력하세요')
  if (!fromYm || returnYm === undefined) return fail('기간이 올바르지 않습니다')
  if (returnYm !== null && returnYm <= fromYm) return fail('돌아오는 달은 쉬기 시작하는 달보다 뒤여야 합니다')

  // 같은 회원·같은 시간에 기간이 겹치는 휴원이 이미 있으면 막는다
  const { data: same, error: e1 } = await supabaseAdmin.from('tt_leaves').select('from_ym, return_ym')
    .eq('coach_id', b.coach_id).eq('weekday', weekday).eq('name', name).lt('start_min', end).gt('end_min', start)
  if (e1) return dbFail(e1)
  const overlaps = (same ?? []).some(r => r.from_ym < (returnYm ?? Infinity) && fromYm < (r.return_ym ?? Infinity))
  if (overlaps) return fail(`${name} 님은 이 시간에 이미 휴원 처리돼 있습니다`)

  const { data, error } = await supabaseAdmin.from('tt_leaves').insert({
    coach_id: b.coach_id, weekday, start_min: start, end_min: end, name, from_ym: fromYm, return_ym: returnYm,
    sub_names: cleanNames(b.sub_names), memo: String(b.memo ?? '').trim().slice(0, 200) || null,
    deposit_id: typeof b.deposit_id === 'string' && b.deposit_id ? b.deposit_id : null, created_by_name: g.name,
  }).select(COLS).single()
  if (error) return dbFail(error)
  return ok(data)
}

// 수정. 임시 회원 한 명 추가(add_sub)는 결제담당도 가능, 나머지(복귀 달·임시 명단·메모)는 대표만.
export async function PATCH(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  if (!b?.id) return fail('잘못된 요청입니다')
  const { data: cur, error: e1 } = await supabaseAdmin.from('tt_leaves').select('id, from_ym, return_ym, sub_names').eq('id', b.id).maybeSingle()
  if (e1) return dbFail(e1)
  if (!cur) return fail('휴원 기록을 찾을 수 없습니다', 404)
  const row = cur as Row

  const change: Record<string, unknown> = {}
  if (typeof b.add_sub === 'string') {
    const add = cleanNames(b.add_sub.split(/[,\/]/))
    if (add.length === 0) return fail('임시로 들어올 회원명을 입력하세요')
    change.sub_names = cleanNames([...row.sub_names, ...add])
  }
  const ownerOnly = 'return_ym' in b || 'sub_names' in b || 'memo' in b
  if (ownerOnly && g.role !== 'owner') return fail('권한이 없습니다', 403)
  if ('return_ym' in b) {
    const r = cleanYm(b.return_ym)
    if (r === undefined || (r !== null && r <= row.from_ym)) return fail('돌아오는 달은 쉬기 시작하는 달보다 뒤여야 합니다')
    change.return_ym = r
  }
  if ('sub_names' in b) change.sub_names = cleanNames(b.sub_names)
  if ('memo' in b) change.memo = String(b.memo ?? '').trim().slice(0, 200) || null
  if (Object.keys(change).length === 0) return fail('바꿀 내용이 없습니다')

  const { data, error } = await supabaseAdmin.from('tt_leaves').update(change).eq('id', row.id).select(COLS).single()
  if (error) return dbFail(error)
  return ok(data)
}

// 휴원 취소(기록 삭제)는 대표만. 원래 회원이 쉬지 않은 것으로 돌아가고 임시 회원도 함께 빠진다.
export async function DELETE(req: NextRequest) {
  const g = await requireRole('owner')
  if (g instanceof NextResponse) return g
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return fail('잘못된 요청입니다')
  const { error } = await supabaseAdmin.from('tt_leaves').delete().eq('id', id)
  if (error) return dbFail(error)
  return ok({ ok: true })
}
