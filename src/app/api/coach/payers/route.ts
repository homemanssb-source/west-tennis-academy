import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireCoach, periodOf } from '@/lib/coachSelf'
import { ok, fail } from '@/lib/respond'

// 강사 본인의 해당 월 결제자 목록 (운영자 화면의 '결제자목록'과 같은 내용, 본인 것만)
export async function GET(req: NextRequest) {
  const c = await requireCoach()
  if (c instanceof NextResponse) return c
  const { year, month } = periodOf(req.nextUrl.searchParams)

  const [coach, members, paid] = await Promise.all([
    supabaseAdmin.from('fee_coaches').select('name').eq('id', c.coachId).maybeSingle(),
    supabaseAdmin.from('fee_members').select('id, name').eq('coach_id', c.coachId).order('sort_order').order('created_at').limit(5000),
    supabaseAdmin.from('fee_payments').select('member_id, amount, member:fee_members!inner(coach_id)')
      .eq('member.coach_id', c.coachId).eq('year', year).eq('month', month).gt('amount', 0).limit(5000),
  ])
  const err = coach.error ?? members.error ?? paid.error
  if (err) return fail(err.message, 500)

  const amountOf = new Map((paid.data ?? []).map(r => [r.member_id, r.amount as number]))
  const payers = (members.data ?? []).filter(m => amountOf.has(m.id)).map(m => ({ name: m.name, amount: amountOf.get(m.id)! }))
  return ok({ year, month, coach_name: coach.data?.name ?? '', payers }, { sensitive: true })
}
