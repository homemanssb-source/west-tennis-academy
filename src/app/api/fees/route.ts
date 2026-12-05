import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'

const PAGE = 1000

// 강사료 장부 전체(연도별). 화면에서 정산을 계산하므로 원본 데이터만 내려준다.
// 조회는 서로 기다리지 않도록 한꺼번에 보낸다 (화면 여는 속도에 직접 영향).
export async function GET(req: NextRequest) {
  const g = await requireRole('owner')
  if (g instanceof NextResponse) return g

  const year = parseInt(req.nextUrl.searchParams.get('year') ?? '', 10) || new Date().getFullYear()

  const payPage = (from: number) => supabaseAdmin.from('fee_payments')
    .select('member_id, year, month, amount, mark', from === 0 ? { count: 'exact' } : undefined)
    .eq('year', year).order('member_id').order('month').range(from, from + PAGE - 1)

  const [coaches, members, terms, firstPay, past, stops] = await Promise.all([
    supabaseAdmin.from('fee_coaches').select('id, name, sort_order, is_active, ended_on').order('sort_order'),
    supabaseAdmin.from('fee_members').select('id, coach_id, name, sort_order').order('sort_order').order('created_at').limit(5000),
    supabaseAdmin.from('fee_coach_months')
      .select('coach_id, year, month, coach_pct, extra_amount, group_hours, group_rate').eq('year', year),
    payPage(0),
    // 이전 해의 강사별 마지막 정산 조건 (새해에 조건을 따로 넣지 않아도 이어받도록)
    supabaseAdmin.from('fee_coach_months')
      .select('coach_id, year, month, coach_pct, extra_amount, group_hours, group_rate')
      .lt('year', year).order('year', { ascending: false }).order('month', { ascending: false }).limit(2000),
    // 이전 해에 '중단' 표시가 있는 회원
    supabaseAdmin.from('fee_payments').select('member_id, year, month').eq('mark', 'stopped').lt('year', year).limit(5000),
  ])
  const err = coaches.error ?? members.error ?? terms.error ?? firstPay.error ?? past.error ?? stops.error
  if (err) return fail(err.message, 500)

  // Supabase 는 한 번에 1000행까지 → 나머지 쪽은 전체 건수를 보고 동시에 받는다
  const stopAt = new Map<string, number>()
  for (const r of stops.data ?? []) stopAt.set(r.member_id, Math.max(stopAt.get(r.member_id) ?? 0, r.year * 12 + r.month))
  const stopIds = Array.from(stopAt.keys())
  const restFrom: number[] = []
  for (let from = PAGE; from < (firstPay.count ?? 0); from += PAGE) restFrom.push(from)
  const stopChunks: string[][] = []
  for (let i = 0; i < stopIds.length; i += 100) stopChunks.push(stopIds.slice(i, i + 100))

  const [restPays, paidAfter] = await Promise.all([
    Promise.all(restFrom.map(payPage)),
    Promise.all(stopChunks.map(ids => supabaseAdmin.from('fee_payments').select('member_id, year, month')
      .in('member_id', ids).gt('amount', 0).lt('year', year).limit(10000))),
  ])
  const err2 = restPays.find(r => r.error)?.error ?? paidAfter.find(r => r.error)?.error
  if (err2) return fail(err2.message, 500)

  const payments = [...(firstPay.data ?? []), ...restPays.flatMap(r => r.data ?? [])]
  // 마지막 중단 표시 뒤에 다시 결제가 있으면 중단이 아니다
  for (const res of paidAfter) {
    for (const r of res.data ?? []) if (r.year * 12 + r.month > (stopAt.get(r.member_id) ?? Infinity)) stopAt.delete(r.member_id)
  }
  const baseTerms = new Map<string, NonNullable<typeof past.data>[number]>()
  for (const t of past.data ?? []) if (!baseTerms.has(t.coach_id)) baseTerms.set(t.coach_id, t)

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
