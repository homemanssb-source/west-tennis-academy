import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { fail } from './respond'
import { Enrollment, GroupTime, groupClasses, withGroupTimes } from './attendance'

const MISSING = '출석부를 쓰려면 Supabase 에서 db/migration_attendance.sql 을 먼저(다시) 실행해야 합니다'
/** 출석부 테이블을 아직 만들지 않았으면 무엇을 해야 하는지 알려 준다 */
export const dbFail = (e: { message: string; code?: string }) => fail(e.code === '42P01' || e.code === 'PGRST205' ? MISSING : e.message, 500)

export const ENROLL_COLS = 'id, coach_id, start_min, name, weekdays, from_date, until_date'

export const GROUPS_MISSING = '그룹 수업을 만들려면 Supabase 에서 db/migration_attendance_groups.sql 을 먼저 실행해야 합니다'

/**
 * 그 달의 그룹 수업(모든 강사): 시간표에서 2명 이상인 칸 + 직접 만든 그룹 수업 시간.
 * 휴원·그룹 수업 테이블이 아직 없으면 그것 없이 계산한다.
 */
export async function loadClasses(year: number, month: number) {
  const ym = year * 12 + month
  const [slots, leaves, times] = await Promise.all([
    supabaseAdmin.from('tt_slots').select('coach_id, weekday, start_min, names')
      .lte('from_ym', ym).or(`until_ym.is.null,until_ym.gt.${ym}`).limit(10000),
    supabaseAdmin.from('tt_leaves').select('coach_id, weekday, start_min, end_min, name, sub_names')
      .lte('from_ym', ym).or(`return_ym.is.null,return_ym.gt.${ym}`).limit(2000),
    supabaseAdmin.from('tt_group_times').select('id, coach_id, weekdays, start_min, end_min').limit(500),
  ])
  if (slots.error) return { error: slots.error }
  const groupTimes = times.error ? [] : times.data as GroupTime[]
  return { classes: withGroupTimes(groupClasses(slots.data ?? [], leaves.error ? [] : leaves.data ?? []), groupTimes), groupTimes }
}

/** from ~ to(둘 다 포함) 사이에 하루라도 걸치는 기간 등록 (모든 강사) */
export async function loadEnrollments(from: string, to: string) {
  const { data, error } = await supabaseAdmin.from('tt_enrollments').select(ENROLL_COLS)
    .lte('from_date', to).or(`until_date.is.null,until_date.gte.${from}`).order('created_at').limit(5000)
  return error ? { error } : { enrollments: data as Enrollment[] }
}
