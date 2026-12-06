import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'

const COLS = 'id, year, member_name, amount, paid_on, coach_name, deduct_month, deducted_amount, memo, created_by, created_by_name'

function clean(b: Record<string, unknown>) {
  const out: Record<string, unknown> = {}
  if (typeof b.member_name === 'string') out.member_name = b.member_name.trim()
  if ('amount' in b) out.amount = Math.max(0, Math.round(Number(b.amount) || 0))
  if ('paid_on' in b) out.paid_on = b.paid_on || null
  if ('coach_name' in b) out.coach_name = (b.coach_name as string) || null
  if ('memo' in b) out.memo = String(b.memo ?? '').trim().slice(0, 200) || null
  if ('deduct_month' in b) {
    const m = Number(b.deduct_month)
    out.deduct_month = Number.isInteger(m) && m >= 1 && m <= 12 ? m : null
  }
  if ('deducted_amount' in b) {
    const v = b.deducted_amount
    out.deducted_amount = v === null || v === '' ? null : Math.max(0, Math.round(Number(v) || 0))
  }
  return out
}

type Row = { created_by: string | null } & Record<string, unknown>
/** 화면에 내려줄 모양: 입력자 id 는 빼고, 내가 지울 수 있는지만 알려준다 */
const view = (r: Row, me: { id: string; role: string }) => {
  const { created_by, ...rest } = r
  return { ...rest, can_delete: me.role === 'owner' || created_by === me.id }
}

// 예약금 목록. 결제담당도 볼 수 있다(중복 입력 확인용).
export async function GET(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const year = parseInt(req.nextUrl.searchParams.get('year') ?? '', 10) || new Date().getFullYear()
  const { data, error } = await supabaseAdmin.from('fee_deposits').select(COLS)
    .eq('year', year).order('paid_on', { nullsFirst: false }).order('created_at')
  if (error) return fail(error.message, 500)
  return ok((data as unknown as Row[]).map(r => view(r, g)), { sensitive: true })
}

// 예약금 입력. 결제담당도 넣을 수 있다. 차감 정보는 대표만 넣는다.
export async function POST(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  const row = clean(b ?? {})
  if (g.role !== 'owner') { delete row.deduct_month; delete row.deducted_amount }
  const year = Number(b?.year)
  if (!row.member_name || !Number.isInteger(year)) return fail('회원명을 입력하세요')
  if (!row.amount) return fail('예약금액을 입력하세요')
  const { data, error } = await supabaseAdmin.from('fee_deposits')
    .insert({ ...row, year, created_by: g.id, created_by_name: g.name }).select(COLS).single()
  if (error) return fail(error.message, 500)
  return ok(view(data as unknown as Row, g))
}

// 수정(차감 처리 포함)은 대표만
export async function PATCH(req: NextRequest) {
  const g = await requireRole('owner')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  if (!b?.id) return fail('잘못된 요청입니다')
  const row = clean(b)
  if (row.member_name === '') return fail('회원명을 입력하세요')
  const { data, error } = await supabaseAdmin.from('fee_deposits').update(row).eq('id', b.id).select(COLS).single()
  if (error) return fail(error.message, 500)
  return ok(view(data as unknown as Row, g))
}

// 삭제: 대표는 모두, 결제담당은 본인이 넣었고 아직 차감되지 않은 것만
export async function DELETE(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return fail('잘못된 요청입니다')
  if (g.role !== 'owner') {
    const { data: d } = await supabaseAdmin.from('fee_deposits').select('created_by, deducted_amount').eq('id', id).maybeSingle()
    if (!d) return fail('예약금 기록을 찾을 수 없습니다', 404)
    if (d.created_by !== g.id) return fail('본인이 입력한 것만 삭제할 수 있습니다', 403)
    if (d.deducted_amount !== null) return fail('이미 차감 처리된 예약금은 삭제할 수 없습니다')
  }
  const { error } = await supabaseAdmin.from('fee_deposits').delete().eq('id', id)
  if (error) return fail(error.message, 500)
  return ok({ ok: true })
}
