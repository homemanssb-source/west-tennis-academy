import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { requireCoach, periodOf } from '@/lib/coachSelf'
import { ok, fail } from '@/lib/respond'
import { AttMove, AttRecord, dateStr, daysIn, kstToday, parseDate, rosterOn, weekdayOf } from '@/lib/attendance'
import { ATT_COLS, dbFail, loadClasses, loadEnrollments, resolveMakeup } from '@/lib/attendanceServer'
import { kioskKey } from '@/lib/kiosk'

/**
 * 출석부를 쓸 수 있는 사람: 운영자·결제담당(모든 강사), 강사(자기 수업만).
 * 강사가 볼 강사는 요청 값이 아니라 계정의 연결에서만 정한다. coachId = null 이면 전체.
 */
async function scope() {
  const g = await requireRole('owner', 'payment', 'coach')
  if (g instanceof NextResponse) return g
  if (g.role !== 'coach') return { session: g, coachId: null as string | null }
  const c = await requireCoach()
  if (c instanceof NextResponse) return c
  return { session: g, coachId: c.coachId as string | null }
}

// 한 달 치 출석부: 그룹 수업 명단과 그 달의 출석 기록
export async function GET(req: NextRequest) {
  const s = await scope()
  if (s instanceof NextResponse) return s
  const { year, month } = periodOf(req.nextUrl.searchParams)
  const from = dateStr(year, month, 1)
  const to = month === 12 ? dateStr(year + 1, 1, 1) : dateStr(year, month + 1, 1)

  const [coaches, loaded, enrolled] = await Promise.all([
    supabaseAdmin.from('fee_coaches').select('id, name').eq('is_active', true).order('sort_order'),
    loadClasses(year, month),
    loadEnrollments(from, dateStr(year, month, daysIn(year, month))),
  ])
  if (coaches.error) return fail(coaches.error.message, 500)
  if (loaded.error) return fail(loaded.error.message, 500)
  if (enrolled.error) return dbFail(enrolled.error)

  const all: AttRecord[] = []
  for (let at = 0; ; at += 1000) {
    const { data, error } = await supabaseAdmin.from('tt_attendance')
      .select(ATT_COLS)
      .gte('date', from).lt('date', to).order('date').order('id').range(at, at + 999)
    if (error) return dbFail(error)
    all.push(...(data as unknown as AttRecord[]))
    if (data.length < 1000) break
  }

  const mine = (coachId: string) => s.coachId === null || coachId === s.coachId
  const classes = loaded.classes.filter(c => mine(c.coach_id))
  // 강사에게는 자기 수업과, 자기 반 아이가 다른 수업으로 간 사실만 알려 준다
  const enrollments = enrolled.enrollments.filter(e => mine(e.coach_id))
  const ownNames = new Set([...classes.flatMap(c => c.names), ...enrollments.map(e => e.name)])
  const coachName = new Map((coaches.data ?? []).map(c => [c.id, c.name]))
  const moves: AttMove[] = all
    .filter(r => r.is_guest && r.status === 'present' && (s.coachId === null || ownNames.has(r.name)))
    .map(r => ({
      date: r.date, name: r.name, coach_id: r.coach_id, start_min: r.start_min, coach_name: coachName.get(r.coach_id) ?? '',
      makeup_date: r.makeup_date, makeup_coach_id: r.makeup_coach_id, makeup_start_min: r.makeup_start_min,
    }))

  return ok({
    year, month, today: kstToday(),
    coaches: (coaches.data ?? []).filter(c => mine(c.id)),
    classes,
    enrollments,
    // 학생을 무슨 요일에 며칠까지 넣을지는 운영자·결제담당만 정한다
    can_manage: s.coachId === null,
    group_times: s.coachId === null ? loaded.groupTimes : [],
    kiosk_path: s.coachId === null && kioskKey() ? `/kiosk/${kioskKey()}` : null,
    records: all.filter(r => mine(r.coach_id)),
    moves,
  }, { sensitive: true })
}

/**
 * 출석 체크. marks: [{ name, status }] — status 가 'present'·'absent' 면 적고, null 이면 지운다(체크 안 한 상태).
 * 그 반 명단에 없는 이름은 그날만 온 아이로 적는다. 이때 makeup: { date, coach_id, start_min } 으로 어느 날 수업 대신인지 연결한다
 * (없으면 같은 날 자기 수업이 있을 때만 저절로 연결, null 이면 연결 없음).
 */
export async function PUT(req: NextRequest) {
  const s = await scope()
  if (s instanceof NextResponse) return s
  const b = await req.json().catch(() => null)
  const day = parseDate(b?.date)
  const start = Number(b?.start_min)
  const coachId = s.coachId ?? (typeof b?.coach_id === 'string' ? b.coach_id : '')
  if (!day || !coachId || !Number.isInteger(start) || !Array.isArray(b.marks) || b.marks.length === 0 || b.marks.length > 60) return fail('잘못된 요청입니다')
  if (s.coachId !== null && b.coach_id && b.coach_id !== s.coachId) return fail('다른 강사의 출석부는 고칠 수 없습니다', 403)
  if (b.date > kstToday()) return fail('아직 오지 않은 날짜는 체크할 수 없습니다')

  const loaded = await loadClasses(day.year, day.month)
  if (loaded.error) return fail(loaded.error.message, 500)
  const weekday = weekdayOf(day.year, day.month, day.day)
  const cls = loaded.classes.find(c => c.coach_id === coachId && c.weekday === weekday && c.start_min === start)
  if (!cls) return fail('그 날 그 시간에는 그룹 수업이 없습니다')
  const enrolled = await loadEnrollments(dateStr(day.year, day.month, 1), dateStr(day.year, day.month, daysIn(day.year, day.month)))
  if (enrolled.error) return dbFail(enrolled.error)
  const roster = rosterOn(cls, b.date, enrolled.enrollments)

  const upserts: Record<string, unknown>[] = []
  const removes: string[] = []
  const now = new Date().toISOString()
  for (const m of b.marks) {
    const name = String(m?.name ?? '').trim()
    if (!name || name.length > 40) return fail('이름이 올바르지 않습니다')
    if (m.status === null) { removes.push(name); continue }
    if (m.status !== 'present' && m.status !== 'absent') return fail('출석 값이 올바르지 않습니다')
    const isGuest = !roster.includes(name)
    if (isGuest && m.status !== 'present') return fail('다른 반 아이는 출석만 적을 수 있습니다')
    let makeup = null
    if (isGuest) {
      const r = await resolveMakeup({ name, date: b.date, cls, classes: loaded.classes, enrollments: enrolled.enrollments, wanted: m.makeup })
      if ('error' in r) return fail(r.error, r.status ?? 400)
      makeup = r.makeup
    }
    upserts.push({
      date: b.date, coach_id: coachId, start_min: start, name, status: m.status, is_guest: isGuest,
      makeup_date: makeup?.date ?? null, makeup_coach_id: makeup?.coach_id ?? null, makeup_start_min: makeup?.start_min ?? null,
      updated_by_name: s.session.name, updated_at: now,
    })
  }

  if (removes.length) {
    const { error } = await supabaseAdmin.from('tt_attendance').delete()
      .eq('date', b.date).eq('coach_id', coachId).eq('start_min', start).in('name', removes)
    if (error) return dbFail(error)
  }
  if (upserts.length) {
    const { error } = await supabaseAdmin.from('tt_attendance').upsert(upserts, { onConflict: 'date,coach_id,start_min,name' })
    if (error) return dbFail(error)
  }
  return ok({ ok: true })
}
