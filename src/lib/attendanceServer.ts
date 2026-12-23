import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { fail } from './respond'
import { Enrollment, GroupClass, GroupTime, MakeupSrc, dateStr, daysIn, lessonClasses, parseDate, rosterOn, weekdayOf, withGroupTimes } from './attendance'

const MISSING = '출석부를 쓰려면 Supabase 에서 db/migration_attendance.sql 을 먼저(다시) 실행해야 합니다'
/** 출석부 테이블을 아직 만들지 않았으면 무엇을 해야 하는지 알려 준다 */
export const dbFail = (e: { message: string; code?: string }) => fail(
  e.code === '42P01' || e.code === 'PGRST205' ? MISSING
    // 나중에 더한 칸(보강 연결)이 없을 때
    // "수업 없음" 표시를 아직 허용하지 않았을 때
    : e.code === '23514' ? '“수업 없음”을 적으려면 Supabase 에서 db/migration_lesson_log.sql 을 먼저 실행해야 합니다'
    : e.code === '42703' || e.code === 'PGRST204' ? '출석부를 쓰려면 Supabase 에서 db/migration_attendance_groups.sql 을 먼저(다시) 실행해야 합니다'
      : e.message, 500)

export const ENROLL_COLS = 'id, coach_id, start_min, name, weekdays, from_date, until_date'

export const GROUPS_MISSING = '그룹 수업을 만들려면 Supabase 에서 db/migration_attendance_groups.sql 을 먼저 실행해야 합니다'

/**
 * 그 달의 그룹 수업(모든 강사): 시간표에서 2명 이상인 칸 + 직접 만든 그룹 수업 시간.
 * 휴원·그룹 수업 테이블이 아직 없으면 그것 없이 계산한다.
 * solo 를 켜면 혼자 듣는 개인 레슨도 함께 준다 (같은 강사·요일·시각에 그룹 수업이 있으면 그룹이 먼저다).
 */
export async function loadClasses(year: number, month: number, opt: { solo?: boolean } = {}) {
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
  const all = lessonClasses(slots.data ?? [], leaves.error ? [] : leaves.data ?? [])
  const groups = withGroupTimes(all.filter(c => !c.solo), groupTimes)
  if (!opt.solo) return { classes: groups, groupTimes }
  const taken = new Set(groups.map(c => `${c.coach_id}|${c.weekday}|${c.start_min}`))
  const solos = all.filter(c => c.solo && !taken.has(`${c.coach_id}|${c.weekday}|${c.start_min}`))
  return { classes: [...groups, ...solos].sort((a, b) => a.weekday - b.weekday || a.start_min - b.start_min), groupTimes }
}

/** from ~ to(둘 다 포함) 사이에 하루라도 걸치는 기간 등록 (모든 강사) */
export async function loadEnrollments(from: string, to: string) {
  const { data, error } = await supabaseAdmin.from('tt_enrollments').select(ENROLL_COLS)
    .lte('from_date', to).or(`until_date.is.null,until_date.gte.${from}`).order('created_at').limit(5000)
  return error ? { error } : { enrollments: data as Enrollment[] }
}

export const ATT_COLS = 'date, coach_id, start_min, name, status, is_guest, makeup_date, makeup_coach_id, makeup_start_min'

/**
 * 자기 반이 아닌 수업에 온 학생의 보강 연결을 정한다. 대신할 수업은 같은 달 안에서, 그 학생이 명단에 있고
 * 아직 출석하지 않았으며 다른 보강에 쓰지 않은 수업이어야 한다.
 *   wanted = { date, coach_id, start_min } : 그 수업으로 연결 (검사해서 안 되면 error)
 *   wanted = null      : 연결하지 않음
 *   wanted = undefined : 같은 날 자기 수업이 있으면 그것으로 저절로 연결(시간만 옮겨 온 경우), 없으면 연결 없이 둔다
 * classes·enrollments 는 그 달 전체(모든 강사).
 */
export async function resolveMakeup(o: {
  name: string; date: string; cls: GroupClass; classes: GroupClass[]; enrollments: Enrollment[]; wanted: unknown
}): Promise<{ error: string; status?: number } | { makeup: MakeupSrc | null }> {
  if (o.wanted === null) return { makeup: null }
  const { year, month } = parseDate(o.date)!
  const { data, error } = await supabaseAdmin.from('tt_attendance').select(ATT_COLS)
    .eq('name', o.name).gte('date', dateStr(year, month, 1)).lte('date', dateStr(year, month, daysIn(year, month)))
  if (error) return { error: error.code === '42703' ? '보강 연결을 쓰려면 Supabase 에서 db/migration_attendance_groups.sql 을 먼저(다시) 실행해야 합니다' : error.message, status: 500 }
  const recs = data ?? []
  const same = (r: { date: string; coach_id: string; start_min: number }, s: MakeupSrc) => r.date === s.date && r.coach_id === s.coach_id && r.start_min === s.start_min
  const here: MakeupSrc = { date: o.date, coach_id: o.cls.coach_id, start_min: o.cls.start_min }
  const attended = (s: MakeupSrc) => recs.some(r => same(r, s) && r.status === 'present')
  const used = (s: MakeupSrc) => recs.some(r => !same(r, here) && r.makeup_date === s.date && r.makeup_coach_id === s.coach_id && r.makeup_start_min === s.start_min)
  const onRoster = (s: MakeupSrc) => {
    const p = parseDate(s.date)
    const cls = p && o.classes.find(c => c.coach_id === s.coach_id && c.start_min === s.start_min && c.weekday === weekdayOf(p.year, p.month, p.day))
    return !!cls && rosterOn(cls, s.date, o.enrollments).includes(o.name)
  }

  if (o.wanted === undefined) {
    const auto = o.classes
      .filter(c => c.weekday === o.cls.weekday && !(c.coach_id === o.cls.coach_id && c.start_min === o.cls.start_min))
      .map(c => ({ date: o.date, coach_id: c.coach_id, start_min: c.start_min }))
      .find(s => onRoster(s) && !attended(s) && !used(s))
    return { makeup: auto ?? null }
  }

  const w = o.wanted as Partial<MakeupSrc>
  const start = Number(w?.start_min)
  if (!w || typeof w.coach_id !== 'string' || !Number.isInteger(start) || !parseDate(w.date)) return { error: '대신할 수업이 올바르지 않습니다' }
  const src: MakeupSrc = { date: w.date as string, coach_id: w.coach_id, start_min: start }
  if (src.date.slice(0, 7) !== o.date.slice(0, 7)) return { error: '같은 달의 수업만 대신할 수 있습니다' }
  if (same(here, src)) return { error: '같은 수업을 대신할 수는 없습니다' }
  if (!onRoster(src)) return { error: '그 날 그 수업은 이 학생의 수업이 아닙니다' }
  if (attended(src)) return { error: '그 날 수업은 이미 출석했습니다' }
  if (used(src)) return { error: '그 날 수업은 이미 다른 보강에 썼습니다' }
  return { makeup: src }
}
