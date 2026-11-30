import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'

// 강사료 장부 전체(연도별). 화면에서 정산을 계산하므로 원본 데이터만 내려준다.
export async function GET(req: NextRequest) {
  const g = await requireRole('owner')
  if (g instanceof NextResponse) return g

  const year = parseInt(req.nextUrl.searchParams.get('year') ?? '', 10) || new Date().getFullYear()

  const [coaches, members, terms] = await Promise.all([
    supabaseAdmin.from('fee_coaches').select('id, name, sort_order, is_active, ended_on').order('sort_order'),
    supabaseAdmin.from('fee_members').select('id, coach_id, name, sort_order').order('sort_order').order('created_at').limit(5000),
    supabaseAdmin.from('fee_coach_months')
      .select('coach_id, year, month, coach_pct, extra_amount, group_hours, group_rate').eq('year', year),
  ])
  const err = coaches.error ?? members.error ?? terms.error
  if (err) return fail(err.message, 500)

  // Supabase 기본 1000행 제한 → 페이지 단위로 모두 읽는다
  const payments: unknown[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin.from('fee_payments')
      .select('member_id, year, month, amount, mark')
      .eq('year', year).order('member_id').order('month').range(from, from + 999)
    if (error) return fail(error.message, 500)
    payments.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }

  // 이전 해의 강사별 마지막 정산 조건 (새해에 조건을 따로 넣지 않아도 이어받도록)
  const past = await supabaseAdmin.from('fee_coach_months')
    .select('coach_id, year, month, coach_pct, extra_amount, group_hours, group_rate')
    .lt('year', year).order('year', { ascending: false }).order('month', { ascending: false }).limit(2000)
  if (past.error) return fail(past.error.message, 500)
  const baseTerms = new Map<string, NonNullable<typeof past.data>[number]>()
  for (const t of past.data ?? []) if (!baseTerms.has(t.coach_id)) baseTerms.set(t.coach_id, t)

  // 이전 해에 '중단' 으로 끝난 회원: 마지막 중단 표시 뒤에 결제가 없는 경우
  const stops = await supabaseAdmin.from('fee_payments').select('member_id, year, month')
    .eq('mark', 'stopped').lt('year', year).limit(5000)
  if (stops.error) return fail(stops.error.message, 500)
  const stopAt = new Map<string, number>()
  for (const r of stops.data ?? []) stopAt.set(r.member_id, Math.max(stopAt.get(r.member_id) ?? 0, r.year * 12 + r.month))
  const stopIds = Array.from(stopAt.keys())
  for (let i = 0; i < stopIds.length; i += 100) {
    const { data, error } = await supabaseAdmin.from('fee_payments').select('member_id, year, month')
      .in('member_id', stopIds.slice(i, i + 100)).gt('amount', 0).lt('year', year).limit(10000)
    if (error) return fail(error.message, 500)
    for (const r of data ?? []) if (r.year * 12 + r.month > (stopAt.get(r.member_id) ?? Infinity)) stopAt.delete(r.member_id)
  }

  return ok({
    year,
    priorStops: Array.from(stopAt.keys()),
    baseTerms: Array.from(baseTerms.values()).map(t => ({ ...t, group_hours: Number(t.group_hours) })),
    role: g.role,
    coaches: coaches.data,
    members: members.data,
    payments,
    coachMonths: (terms.data ?? []).map(t => ({ ...t, group_hours: Number(t.group_hours) })),
  }, { sensitive: true })
}
