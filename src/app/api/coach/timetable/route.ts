import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireCoach, periodOf } from '@/lib/coachSelf'
import { ok, fail } from '@/lib/respond'
import { loadLessonCounts } from '@/lib/lessonCounts'

// 강사 본인의 주간 시간표(해당 월)와 회원별 결제 여부·수업 횟수·출석 횟수(금액은 내려주지 않는다). 다른 강사 자료는 내려주지 않는다.
export async function GET(req: NextRequest) {
  const c = await requireCoach()
  if (c instanceof NextResponse) return c
  const { year, month } = periodOf(req.nextUrl.searchParams)
  const ym = year * 12 + month

  const [coach, slots, hours, members, paid, leaves, counts] = await Promise.all([
    supabaseAdmin.from('fee_coaches').select('id, name').eq('id', c.coachId),
    supabaseAdmin.from('tt_slots').select('coach_id, weekday, start_min, names').eq('coach_id', c.coachId)
      .lte('from_ym', ym).or(`until_ym.is.null,until_ym.gt.${ym}`).limit(5000),
    supabaseAdmin.from('tt_coach_hours').select('coach_id, weekday, is_off, start_min, end_min').eq('coach_id', c.coachId),
    supabaseAdmin.from('fee_members').select('id, coach_id, name').eq('coach_id', c.coachId).order('name').limit(5000),
    supabaseAdmin.from('fee_payments').select('member_id, member:fee_members!inner(coach_id)')
      .eq('member.coach_id', c.coachId).eq('year', year).eq('month', month).gt('amount', 0).limit(5000),
    // 그 달에 쉬고 있는 회원. 휴원 테이블을 아직 만들지 않았으면(오류) 빈 목록으로 본다.
    supabaseAdmin.from('tt_leaves').select('id, coach_id, weekday, start_min, end_min, name, from_ym, return_ym, sub_names, memo')
      .eq('coach_id', c.coachId).lte('from_ym', ym).or(`return_ym.is.null,return_ym.gt.${ym}`).limit(2000),
    loadLessonCounts(year, month, c.coachId),
  ])
  const err = coach.error ?? slots.error ?? hours.error ?? members.error ?? paid.error
  if (err) return fail(err.message, 500)

  const paidIds = new Set((paid.data ?? []).map(r => r.member_id))
  return ok({
    year, month,
    coaches: coach.data,
    slots: slots.data,
    hours: hours.data,
    leaves: leaves.error ? [] : leaves.data,
    members: (members.data ?? []).map(m => ({ coach_id: m.coach_id, name: m.name, paid: paidIds.has(m.id), lessons: counts.lessons.get(m.id) ?? null })),
    attended: counts.attended,
  }, { sensitive: true })
}
