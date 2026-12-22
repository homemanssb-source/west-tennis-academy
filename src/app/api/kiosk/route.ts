import { NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { ok, fail } from '@/lib/respond'
import { validKioskKey } from '@/lib/kiosk'
import { KIOSK_OPEN_BEFORE, dateStr, daysIn, kstNowMin, kstToday, parseDate, rosterOn, weekdayOf } from '@/lib/attendance'
import { dbFail, loadClasses, loadEnrollments, resolveMakeup } from '@/lib/attendanceServer'

/**
 * 태블릿 셀프 출석. 로그인 대신 주소에 든 열쇠로만 열린다.
 * 할 수 있는 일은 오늘 그룹 수업의 이름을 보고, 수업 시간에 출석을 누르거나 방금 누른 출석을 취소하는 것뿐이다.
 */
async function today() {
  const date = kstToday()
  const { year, month, day } = parseDate(date)!
  const [loaded, enrolled] = await Promise.all([
    loadClasses(year, month),
    loadEnrollments(dateStr(year, month, 1), dateStr(year, month, daysIn(year, month))),
  ])
  if (loaded.error) return { error: fail(loaded.error.message, 500) }
  if (enrolled.error) return { error: dbFail(enrolled.error) }
  const weekday = weekdayOf(year, month, day)
  const classes = loaded.classes.filter(c => c.weekday === weekday)
    .map(c => ({ ...c, names: rosterOn(c, date, enrolled.enrollments) }))
  // 그룹 수업을 듣는 모든 아이 (다른 시간에서 옮겨 온 아이가 자기 이름을 찾을 수 있게)
  const everyone = Array.from(new Set([...loaded.classes.flatMap(c => c.names), ...enrolled.enrollments.map(e => e.name)]))
  return { date, classes, everyone, allClasses: loaded.classes, enrollments: enrolled.enrollments }
}

export async function GET(req: NextRequest) {
  if (!validKioskKey(req.nextUrl.searchParams.get('key'))) return fail('주소가 올바르지 않습니다', 403)
  const t = await today()
  if (t.error) return t.error

  const [coaches, records] = await Promise.all([
    supabaseAdmin.from('fee_coaches').select('id, name'),
    supabaseAdmin.from('tt_attendance').select('coach_id, start_min, name').eq('date', t.date).eq('status', 'present').limit(2000),
  ])
  if (coaches.error) return fail(coaches.error.message, 500)
  if (records.error) return dbFail(records.error)
  const coachName = new Map(coaches.data.map(c => [c.id, c.name]))

  return ok({
    date: t.date, now_min: kstNowMin(), open_before: KIOSK_OPEN_BEFORE,
    classes: t.classes.map(c => ({
      coach_id: c.coach_id, coach_name: coachName.get(c.coach_id) ?? '', start_min: c.start_min, end_min: c.end_min, names: c.names,
      present: records.data.filter(r => r.coach_id === c.coach_id && r.start_min === c.start_min).map(r => r.name),
    })),
    everyone: t.everyone.sort((a, b) => a.localeCompare(b, 'ko')),
  }, { sensitive: true })
}

// 출석 누르기(on: true) 또는 방금 누른 출석 취소(on: false)
export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null)
  if (!validKioskKey(b?.key)) return fail('주소가 올바르지 않습니다', 403)
  const name = String(b?.name ?? '').trim()
  const start = Number(b?.start_min)
  if (typeof b?.coach_id !== 'string' || !Number.isInteger(start) || !name) return fail('잘못된 요청입니다')

  const t = await today()
  if (t.error) return t.error
  const cls = t.classes.find(c => c.coach_id === b.coach_id && c.start_min === start)
  if (!cls) return fail('오늘은 이 수업이 없습니다')
  const now = kstNowMin()
  if (now < cls.start_min - KIOSK_OPEN_BEFORE || now >= cls.end_min) return fail('지금은 이 수업의 출석을 받는 시간이 아닙니다')
  const inRoster = cls.names.includes(name)
  // 명단에 없는 이름은 그룹 수업을 듣는 다른 반 아이만 받는다 (아무 이름이나 적지 못하게)
  if (!inRoster && !t.everyone.includes(name)) return fail('명단에 없는 이름입니다. 선생님께 말해 주세요.')

  const at = supabaseAdmin.from('tt_attendance')
  if (b.on === false) {
    const { error } = await at.delete().eq('date', t.date).eq('coach_id', cls.coach_id).eq('start_min', start).eq('name', name).eq('status', 'present')
    if (error) return dbFail(error)
    return ok({ ok: true })
  }
  // 다른 시간에서 온 아이: 오늘 자기 수업이 있으면 그 수업 대신으로 저절로 잇고, 없으면 선생님이 나중에 날짜를 고른다
  let makeup = null
  if (!inRoster) {
    const r = await resolveMakeup({ name, date: t.date, cls, classes: t.allClasses, enrollments: t.enrollments, wanted: undefined })
    if ('error' in r) return fail(r.error, r.status ?? 400)
    makeup = r.makeup
  }
  const { error } = await at.upsert({
    date: t.date, coach_id: cls.coach_id, start_min: start, name, status: 'present', is_guest: !inRoster,
    makeup_date: makeup?.date ?? null, makeup_coach_id: makeup?.coach_id ?? null, makeup_start_min: makeup?.start_min ?? null,
    updated_by_name: '태블릿', updated_at: new Date().toISOString(),
  }, { onConflict: 'date,coach_id,start_min,name' })
  if (error) return dbFail(error)
  return ok({ ok: true })
}
