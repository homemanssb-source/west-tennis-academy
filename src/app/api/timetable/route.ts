import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'
import { loadLessonCounts } from '@/lib/lessonCounts'

// 주간 시간표(해당 월 기준): 강사, 채워진 칸, 근무시간, 장부 회원명과 해당 월 결제 여부·수업 횟수·출석 횟수(금액은 내려주지 않는다)
export async function GET(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g

  const now = new Date()
  const year = parseInt(req.nextUrl.searchParams.get('year') ?? '', 10) || now.getFullYear()
  const monthRaw = parseInt(req.nextUrl.searchParams.get('month') ?? '', 10)
  const month = monthRaw >= 1 && monthRaw <= 12 ? monthRaw : now.getMonth() + 1

  const paidPage = (from: number) => supabaseAdmin.from('fee_payments').select('member_id')
    .eq('year', year).eq('month', month).gt('amount', 0).order('member_id').range(from, from + 999)

  const ym = year * 12 + month
  const [coaches, slots, hours, members, paid, leaves, counts] = await Promise.all([
    supabaseAdmin.from('fee_coaches').select('id, name').eq('is_active', true).order('sort_order'),
    // 그 달에 유효한 칸만: 그 달 이전에 시작했고 아직 끝나지 않은 것
    supabaseAdmin.from('tt_slots').select('coach_id, weekday, start_min, names')
      .lte('from_ym', year * 12 + month).or(`until_ym.is.null,until_ym.gt.${year * 12 + month}`).limit(10000),
    supabaseAdmin.from('tt_coach_hours').select('coach_id, weekday, is_off, start_min, end_min'),
    supabaseAdmin.from('fee_members').select('id, coach_id, name').order('name').limit(5000),
    paidPage(0),
    // 그 달에 쉬고 있는 회원. 휴원 테이블을 아직 만들지 않았으면(오류) 빈 목록으로 본다.
    supabaseAdmin.from('tt_leaves').select('id, coach_id, weekday, start_min, end_min, name, from_ym, return_ym, sub_names, memo')
      .lte('from_ym', ym).or(`return_ym.is.null,return_ym.gt.${ym}`).limit(2000),
    loadLessonCounts(year, month),
  ])
  const err = coaches.error ?? slots.error ?? hours.error ?? members.error ?? paid.error
  if (err) return fail(err.message, 500)

  const paidIds = new Set<string>((paid.data ?? []).map(r => r.member_id))
  for (let from = 1000, last = paid.data?.length ?? 0; last === 1000; from += 1000) {
    const { data, error } = await paidPage(from)
    if (error) return fail(error.message, 500)
    for (const r of data ?? []) paidIds.add(r.member_id)
    last = data?.length ?? 0
  }

  return ok({
    year, month,
    coaches: coaches.data,
    slots: slots.data,
    hours: hours.data,
    leaves: leaves.error ? [] : leaves.data,
    members: (members.data ?? []).map(m => ({ coach_id: m.coach_id, name: m.name, paid: paidIds.has(m.id), lessons: counts.lessons.get(m.id) ?? null })),
    attended: counts.attended,
  }, { sensitive: true })
}
