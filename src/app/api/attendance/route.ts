import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { requireCoach, periodOf } from '@/lib/coachSelf'
import { ok, fail } from '@/lib/respond'
import { ATT_STATUSES, AttMove, AttRecord, GroupClass, MEMO_MAX, recKey, dateStr, daysIn, kstToday, parseDate, rosterOn, weekdayOf } from '@/lib/attendance'
import { ATT_COLS, dbFail, loadClasses, loadEnrollments, resolveMakeup } from '@/lib/attendanceServer'
import { kioskKey } from '@/lib/kiosk'
import { loadLessonCounts } from '@/lib/lessonCounts'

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

// 한 달 치 수업 기록: 개인·그룹 수업 명단과 그 달의 기록, 회원별 결제 횟수(금액은 내려주지 않는다)
export async function GET(req: NextRequest) {
  const s = await scope()
  if (s instanceof NextResponse) return s
  const { year, month } = periodOf(req.nextUrl.searchParams)
  const from = dateStr(year, month, 1)
  const to = month === 12 ? dateStr(year + 1, 1, 1) : dateStr(year, month + 1, 1)

  const membersQ = supabaseAdmin.from('fee_members').select('id, coach_id, name').order('name').limit(5000)
  const [coaches, loaded, enrolled, members, counts] = await Promise.all([
    supabaseAdmin.from('fee_coaches').select('id, name').eq('is_active', true).order('sort_order'),
    loadClasses(year, month, { solo: true }),
    loadEnrollments(from, dateStr(year, month, daysIn(year, month))),
    s.coachId ? membersQ.eq('coach_id', s.coachId) : membersQ,
    loadLessonCounts(year, month, s.coachId ?? undefined),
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

  // 메모는 따로 읽는다: 메모 칸을 아직 만들지 않았어도(오류) 나머지는 그대로 보이게
  const memos = await supabaseAdmin.from('tt_attendance').select('date, coach_id, start_min, name, memo')
    .gte('date', from).lt('date', to).not('memo', 'is', null).limit(5000)
  const memoOf = new Map((memos.data ?? []).map(m => [recKey(m.date, m.coach_id, m.start_min, m.name), m.memo as string]))
  for (const r of all) r.memo = memoOf.get(recKey(r.date, r.coach_id, r.start_min, r.name)) ?? null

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
    // 결제할 때 적은 이달 수업 횟수 (월별 기록에서 수업한 횟수와 견준다)
    lessons: (members.data ?? []).filter(m => counts.lessons.has(m.id))
      .map(m => ({ coach_id: m.coach_id, name: m.name, lessons: counts.lessons.get(m.id) })),
  }, { sensitive: true })
}

/**
 * 수업 체크. marks: [{ name, status }] — status 가 'present'(수업함)·'absent'(결석)·'off'(수업 없음) 면 적고, null 이면 지운다(체크 안 한 상태).
 * 그 수업 명단에 없는 이름은 그날만 온 회원으로 적는다. 이때 makeup: { date, coach_id, start_min } 으로 어느 날 수업 대신인지 연결한다
 * (없으면 같은 날 자기 수업이 있을 때만 저절로 연결, null 이면 연결 없음).
 * 시간표에 없는 시각이면 그날만 따로 한 추가 수업으로 적는다. 아직 오지 않은 날에는 '수업 없음'만 미리 적을 수 있다.
 * status 없이 { name, memo } 만 보내면 이미 적힌 기록의 메모만 고친다(빈 글이면 메모를 지운다).
 */
export async function PUT(req: NextRequest) {
  const s = await scope()
  if (s instanceof NextResponse) return s
  const b = await req.json().catch(() => null)
  const day = parseDate(b?.date)
  const start = Number(b?.start_min)
  const coachId = s.coachId ?? (typeof b?.coach_id === 'string' ? b.coach_id : '')
  if (!day || !coachId || !Number.isInteger(start) || start < 0 || start > 1435 || start % 5 !== 0
    || !Array.isArray(b.marks) || b.marks.length === 0 || b.marks.length > 60) return fail('잘못된 요청입니다')
  if (s.coachId !== null && b.coach_id && b.coach_id !== s.coachId) return fail('다른 강사의 수업 기록은 고칠 수 없습니다', 403)
  const future = b.date > kstToday()

  const loaded = await loadClasses(day.year, day.month, { solo: true })
  if (loaded.error) return fail(loaded.error.message, 500)
  const weekday = weekdayOf(day.year, day.month, day.day)
  // 시간표에 없는 시각 = 그날만 따로 한 추가 수업 (명단 없음)
  const cls: GroupClass = loaded.classes.find(c => c.coach_id === coachId && c.weekday === weekday && c.start_min === start)
    ?? { coach_id: coachId, weekday, start_min: start, end_min: start + 20, names: [] }
  const enrolled = await loadEnrollments(dateStr(day.year, day.month, 1), dateStr(day.year, day.month, daysIn(day.year, day.month)))
  if (enrolled.error) return dbFail(enrolled.error)
  const roster = rosterOn(cls, b.date, enrolled.enrollments)

  const upserts: Record<string, unknown>[] = []
  const removes: string[] = []
  const memos: { name: string; memo: string | null }[] = []
  const now = new Date().toISOString()
  for (const m of b.marks) {
    const name = String(m?.name ?? '').trim()
    if (!name || name.length > 40) return fail('이름이 올바르지 않습니다')
    if (m.status === undefined && typeof m.memo === 'string') {
      const memo = m.memo.trim()
      if (memo.length > MEMO_MAX) return fail(`메모는 ${MEMO_MAX}자까지 적을 수 있습니다`)
      memos.push({ name, memo: memo || null })
      continue
    }
    if (m.status === null) { removes.push(name); continue }
    if (!ATT_STATUSES.includes(m.status)) return fail('출석 값이 올바르지 않습니다')
    if (future && m.status !== 'off') return fail('아직 오지 않은 날에는 “수업 없음”만 미리 적을 수 있습니다')
    const isGuest = !roster.includes(name)
    if (isGuest && m.status !== 'present') return fail('명단에 없는 회원은 수업한 것만 적을 수 있습니다')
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
  for (const m of memos) {
    const { data, error } = await supabaseAdmin.from('tt_attendance')
      .update({ memo: m.memo, updated_by_name: s.session.name, updated_at: now })
      .eq('date', b.date).eq('coach_id', coachId).eq('start_min', start).eq('name', m.name).select('id')
    if (error) {
      return error.code === '42703' || error.code === 'PGRST204'
        ? fail('메모를 적으려면 Supabase 에서 db/migration_lesson_log.sql 을 먼저(다시) 실행해야 합니다', 500) : dbFail(error)
    }
    if (!data?.length) return fail('먼저 수업함·결석·수업 없음 중 하나로 체크한 뒤 메모를 적어 주세요')
  }
  return ok({ ok: true })
}
