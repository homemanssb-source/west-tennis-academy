/** 고정 주간 시간표 공용 정의. 20분 한 칸, 06:00 ~ 22:00. */

export const STEP = 20
export const DAY_START = 6 * 60
export const DAY_END = 22 * 60
export const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일']
export const SLOT_MINS: number[] = []
for (let m = DAY_START; m < DAY_END; m += STEP) SLOT_MINS.push(m)

export interface TtSlot { coach_id: string; weekday: number; start_min: number; names: string[] }
export interface TtHours { coach_id: string; weekday: number; is_off: boolean; start_min: number; end_min: number }
export interface TtCoach { id: string; name: string }
/** 휴원: 회원이 from_ym 부터 쉬고 return_ym 에 돌아온다(null = 미정). 그 동안 sub_names 가 임시로 들어온다. */
export interface TtLeave {
  id: string; coach_id: string; weekday: number; start_min: number; end_min: number
  name: string; from_ym: number; return_ym: number | null; sub_names: string[]; memo: string | null
}

export const toYm = (year: number, month: number) => year * 12 + month
export const ymParts = (ym: number) => { const year = Math.floor((ym - 1) / 12); return { year, month: ym - year * 12 } }
/** "2월", 올해가 아니면 "2027년 2월" */
export const ymLabel = (ym: number) => {
  const { year, month } = ymParts(ym)
  return year === new Date().getFullYear() ? `${month}월` : `${year}년 ${month}월`
}
export const returnLabel = (l: { return_ym: number | null }) => l.return_ym === null ? '복귀 미정' : `${ymLabel(l.return_ym)} 복귀`

export const slotKey = (coachId: string, weekday: number, min: number) => `${coachId}|${weekday}|${min}`
export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

/** 그 칸이 강사 근무시간 안인지. 설정이 없는 요일은 전 시간대 근무로 본다. */
export function isWorking(hours: TtHours | undefined, min: number) {
  if (!hours) return true
  if (hours.is_off) return false
  return min >= hours.start_min && min < hours.end_min
}

/** 칸에 보여줄 글자: 1명이면 이름, 여러 명이면 "첫이름 외 N" */
export function slotLabel(names: string[]) {
  return names.length <= 1 ? names[0] ?? '' : `${names[0]} 외 ${names.length - 1}`
}

/** 비어 있는 칸(분)들을 연속 구간으로 묶는다 → [[시작, 끝], …] */
export function toRanges(mins: number[]): [number, number][] {
  const out: [number, number][] = []
  for (const m of mins) {
    const last = out[out.length - 1]
    if (last && last[1] === m) last[1] = m + STEP
    else out.push([m, m + STEP])
  }
  return out
}
