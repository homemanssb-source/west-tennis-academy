import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'
import { dateStr, kstToday, parseDate } from '@/lib/attendance'
import { ENROLL_COLS, dbFail, loadClasses } from '@/lib/attendanceServer'

/** 요일 목록: 0~6 정수, 중복 없이 정렬. 잘못됐거나 비면 null */
const cleanWeekdays = (v: unknown): number[] | null => {
  if (!Array.isArray(v)) return null
  const days = Array.from(new Set(v.map(Number)))
  return days.length > 0 && days.every(d => Number.isInteger(d) && d >= 0 && d <= 6) ? days.sort((a, b) => a - b) : null
}
/** 마지막 수업일: null·빈 값 = 미정. 잘못된 날짜면 undefined */
const cleanUntil = (v: unknown): string | null | undefined => v === null || v === '' || v === undefined ? null : parseDate(v) ? v as string : undefined

// 기간 등록 목록: 이번 달 이후에 걸쳐 있는 것(끝난 지 오래된 것은 빼고)
export async function GET() {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const since = kstToday().slice(0, 8) + '01'
  const { data, error } = await supabaseAdmin.from('tt_enrollments').select(ENROLL_COLS + ', created_by_name')
    .or(`until_date.is.null,until_date.gte.${since}`).order('start_min').order('name').limit(5000)
  if (error) return dbFail(error)
  return ok(data)
}

// 학생을 그룹 수업에 넣기: 무슨 요일에, 며칠부터 며칠까지
export async function POST(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  const start = Number(b?.start_min)
  const name = String(b?.name ?? '').trim()
  const weekdays = cleanWeekdays(b?.weekdays)
  const from = parseDate(b?.from_date)
  const until = cleanUntil(b?.until_date)
  if (typeof b?.coach_id !== 'string' || !b.coach_id || !Number.isInteger(start)) return fail('잘못된 요청입니다')
  if (!name || name.length > 40) return fail('학생 이름을 입력하세요')
  if (!weekdays) return fail('요일을 하나 이상 고르세요')
  if (!from) return fail('시작하는 날짜를 넣으세요')
  if (until === undefined) return fail('마지막 수업일이 올바르지 않습니다')
  if (until !== null && until < b.from_date) return fail('마지막 수업일은 시작하는 날보다 앞일 수 없습니다')

  // 시작하는 달의 시간표에 그 요일·그 시각 그룹 수업이 있어야 한다
  const loaded = await loadClasses(from.year, from.month)
  if (loaded.error) return fail(loaded.error.message, 500)
  const has = (wd: number) => loaded.classes.some(c => c.coach_id === b.coach_id && c.start_min === start && c.weekday === wd)
  const none = weekdays.filter(wd => !has(wd))
  if (none.length) return fail(`${none.map(wd => '월화수목금토일'[wd]).join('·')}요일에는 시간표에 이 시각의 그룹 수업이 없습니다`)

  // 같은 학생이 같은 수업에 기간이 겹치게 두 번 들어가지 않게 한다
  const { data: same, error: e1 } = await supabaseAdmin.from('tt_enrollments').select('weekdays, from_date, until_date')
    .eq('coach_id', b.coach_id).eq('start_min', start).eq('name', name)
  if (e1) return dbFail(e1)
  const far = dateStr(9999, 12, 31)
  const clash = (same ?? []).some(r => r.from_date <= (until ?? far) && b.from_date <= (r.until_date ?? far) && (r.weekdays as number[]).some(wd => weekdays.includes(wd)))
  if (clash) return fail(`${name} 학생은 이 수업에 같은 요일·기간으로 이미 들어 있습니다. 기존 등록의 날짜를 고치세요.`)

  const { data, error } = await supabaseAdmin.from('tt_enrollments').insert({
    coach_id: b.coach_id, start_min: start, name, weekdays, from_date: b.from_date, until_date: until, created_by_name: g.name,
  }).select(ENROLL_COLS).single()
  if (error) return dbFail(error)
  return ok(data)
}

// 요일이나 마지막 수업일 고치기
export async function PATCH(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  if (typeof b?.id !== 'string' || !b.id) return fail('잘못된 요청입니다')
  const { data: row, error: e1 } = await supabaseAdmin.from('tt_enrollments').select('from_date').eq('id', b.id).maybeSingle()
  if (e1) return dbFail(e1)
  if (!row) return fail('이미 지워진 등록입니다', 404)

  const change: Record<string, unknown> = {}
  if ('until_date' in b) {
    const until = cleanUntil(b.until_date)
    if (until === undefined) return fail('마지막 수업일이 올바르지 않습니다')
    if (until !== null && until < row.from_date) return fail('마지막 수업일은 시작하는 날보다 앞일 수 없습니다')
    change.until_date = until
  }
  if ('weekdays' in b) {
    const weekdays = cleanWeekdays(b.weekdays)
    if (!weekdays) return fail('요일을 하나 이상 고르세요')
    change.weekdays = weekdays
  }
  if (Object.keys(change).length === 0) return fail('고칠 내용이 없습니다')
  const { data, error } = await supabaseAdmin.from('tt_enrollments').update(change).eq('id', b.id).select(ENROLL_COLS).single()
  if (error) return dbFail(error)
  return ok(data)
}

// 등록 지우기 (이미 적은 출석 기록은 남는다)
export async function DELETE(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return fail('잘못된 요청입니다')
  const { error } = await supabaseAdmin.from('tt_enrollments').delete().eq('id', id)
  if (error) return dbFail(error)
  return ok({ ok: true })
}
