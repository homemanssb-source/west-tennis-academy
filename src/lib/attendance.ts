/** 수업 기록(출석부) 공용 정의. 명단은 시간표에서 나오고, 출석은 날짜별로 따로 적는다. */

import { STEP } from './timetable'

/**
 * 수업 하나: 같은 사람들로 이어진 칸 묶음. names = 그 달에 실제로 나오는 사람(쉬는 회원 빼고 임시 회원 더함)
 * solo = 혼자 듣는 개인 레슨 (없으면 그룹 수업)
 */
export interface GroupClass { coach_id: string; weekday: number; start_min: number; end_min: number; names: string[]; solo?: boolean }
/** present = 수업함(출석), absent = 결석, off = 수업 없음(취소·휴강·결제에서 뺀 날). 횟수는 present 만 센다 */
export type AttStatus = 'present' | 'absent' | 'off'
export const ATT_STATUSES: AttStatus[] = ['present', 'absent', 'off']
/** 보강이 대신하는 수업: 그 학생이 원래 듣기로 돼 있던 날짜·수업 */
export interface MakeupSrc { date: string; coach_id: string; start_min: number }
interface MakeupCols { makeup_date: string | null; makeup_coach_id: string | null; makeup_start_min: number | null }
export interface AttRecord extends MakeupCols { date: string; coach_id: string; start_min: number; name: string; status: AttStatus; is_guest: boolean; memo?: string | null }
export const MEMO_MAX = 200
/** 그날 자기 반이 아닌 수업에 가서 출석한 기록 (어느 수업으로 갔는지) */
export interface AttMove extends MakeupCols { date: string; name: string; coach_id: string; start_min: number; coach_name: string }

interface SlotLike { coach_id: string; weekday: number; start_min: number; names: string[] }
interface LeaveLike { coach_id: string; weekday: number; start_min: number; end_min: number; name: string; sub_names: string[] }

/**
 * 그 달의 시간표 칸과 휴원에서 수업을 골라낸다. 같은 사람들로 이어진 칸은 수업 하나로 묶는다.
 * 원래 적힌 이름이나 실제로 나오는 사람이 2명 이상인 칸이 그룹이고, 한 명뿐이면 개인 레슨(solo)이다.
 */
export function lessonClasses(slots: SlotLike[], leaves: LeaveLike[]): GroupClass[] {
  type Cell = { base: string[]; gone: string[]; temps: string[] }
  const days = new Map<string, Map<number, Cell>>()
  const cellOf = (coachId: string, weekday: number, min: number) => {
    const dk = `${coachId}|${weekday}`
    let day = days.get(dk)
    if (!day) { day = new Map(); days.set(dk, day) }
    let cell = day.get(min)
    if (!cell) { cell = { base: [], gone: [], temps: [] }; day.set(min, cell) }
    return cell
  }
  for (const s of slots) cellOf(s.coach_id, s.weekday, s.start_min).base = s.names
  for (const l of leaves) {
    for (let m = l.start_min; m < l.end_min; m += STEP) {
      const cell = cellOf(l.coach_id, l.weekday, m)
      cell.gone.push(l.name)
      cell.temps.push(...l.sub_names)
    }
  }

  const out: (GroupClass & { sig: string })[] = []
  for (const [dk, day] of days) {
    const [coach_id, wd] = dk.split('|')
    let open: (GroupClass & { sig: string }) | null = null
    for (const min of Array.from(day.keys()).sort((a, b) => a - b)) {
      const cell = day.get(min)!
      const show = Array.from(new Set([...cell.base.filter(n => !cell.gone.includes(n)), ...cell.temps]))
      if (show.length === 0) { open = null; continue }
      const solo = show.length < 2 && cell.base.length < 2
      const sig = show.join('|')
      // 혼자 듣는 수업이 쉬는 회원 자리 위로 이어지면(그 칸은 원래 이름이 2명) 그대로 개인 레슨 하나로 본다
      if (open && open.end_min === min && open.sig === sig && (!!open.solo === solo || show.length === 1)) {
        open.end_min = min + STEP
        if (solo) open.solo = true
        continue
      }
      open = { coach_id, weekday: Number(wd), start_min: min, end_min: min + STEP, names: show, sig, ...(solo ? { solo } : {}) }
      out.push(open)
    }
  }
  return out.map((c): GroupClass => ({ coach_id: c.coach_id, weekday: c.weekday, start_min: c.start_min, end_min: c.end_min, names: c.names, ...(c.solo ? { solo: true } : {}) }))
    .sort((a, b) => a.weekday - b.weekday || a.start_min - b.start_min)
}
/** 그 달의 그룹 수업만 */
export const groupClasses = (slots: SlotLike[], leaves: LeaveLike[]) => lessonClasses(slots, leaves).filter(c => !c.solo)

/** 한국 시간 기준 오늘 날짜 (서버 시간대와 상관없이) */
export const kstToday = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)

const p2 = (n: number) => String(n).padStart(2, '0')
export const dateStr = (year: number, month: number, day: number) => `${year}-${p2(month)}-${p2(day)}`
export const dateOf = (d: Date) => dateStr(d.getFullYear(), d.getMonth() + 1, d.getDate())
/** "2026-12-22" → { year, month, day }. 형식이 틀리거나 없는 날짜면 null */
export function parseDate(s: unknown) {
  const m = typeof s === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null
  if (!m) return null
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3])
  const d = new Date(year, month - 1, day)
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day ? { year, month, day } : null
}
/** 0=월 … 6=일 */
export const weekdayOf = (year: number, month: number, day: number) => (new Date(year, month - 1, day).getDay() + 6) % 7
export const daysIn = (year: number, month: number) => new Date(year, month, 0).getDate()
/** 날짜를 n 일 옮긴다 */
export function addDays(date: string, n: number) {
  const p = parseDate(date)!
  return dateOf(new Date(p.year, p.month - 1, p.day + n))
}

export const classKey = (c: { coach_id: string; start_min: number }) => `${c.coach_id}|${c.start_min}`
export const recKey = (date: string, coachId: string, startMin: number, name: string) => `${date}|${coachId}|${startMin}|${name}`

/** 기간 등록: 학생을 한 수업(강사 × 시작시각)에 정해진 요일·기간 동안 넣는다. until_date = 마지막 수업일(null 이면 미정) */
export interface Enrollment {
  id: string; coach_id: string; start_min: number; name: string
  weekdays: number[]; from_date: string; until_date: string | null
}
/** 그 날 이 수업에 걸려 있는 기간 등록 */
export const enrolledOn = (c: GroupClass, date: string, enrolls: Enrollment[]) => enrolls.filter(e =>
  e.coach_id === c.coach_id && e.start_min === c.start_min && e.weekdays.includes(c.weekday)
  && e.from_date <= date && (e.until_date === null || date <= e.until_date))
/** 그 날의 명단: 시간표에 적힌 사람 + 그 날 기간 등록된 학생. c 는 그 날짜의 요일 수업이어야 한다. */
export function rosterOn(c: GroupClass, date: string, enrolls: Enrollment[]): string[] {
  const extra = enrolledOn(c, date, enrolls).map(e => e.name)
  return extra.length ? Array.from(new Set([...c.names, ...extra])) : c.names
}
/** "2026-01-15" → "1/15" */
export const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`

/** 직접 만든 그룹 수업 시간: 시간표와 상관없이 강사·요일·시작~끝 시각으로 정한다 */
export interface GroupTime { id: string; coach_id: string; weekdays: number[]; start_min: number; end_min: number }
/** 직접 만든 그룹 수업을 시간표에서 나온 수업 목록에 더한다. 같은 강사·요일·시각이 시간표에 이미 있으면 그쪽을 쓴다. */
export function withGroupTimes(classes: GroupClass[], times: GroupTime[]): GroupClass[] {
  const out = [...classes]
  for (const t of times) {
    for (const weekday of t.weekdays) {
      if (classes.some(c => c.coach_id === t.coach_id && c.weekday === weekday && c.start_min === t.start_min)) continue
      out.push({ coach_id: t.coach_id, weekday, start_min: t.start_min, end_min: t.end_min, names: [] })
    }
  }
  return out.sort((a, b) => a.weekday - b.weekday || a.start_min - b.start_min)
}
/** 한국 시간 기준 지금 몇 분인지 (자정부터) */
export const kstNowMin = () => { const d = new Date(Date.now() + 9 * 3600 * 1000); return d.getUTCHours() * 60 + d.getUTCMinutes() }
/** 태블릿 출석: 수업 시작 몇 분 전부터 받을지 */
export const KIOSK_OPEN_BEFORE = 30
