/**
 * 시간표에 적힌 이름과 장부 회원명을 맞춰 보는 규칙.
 * 장부에는 "남다름/우람", "김로아/로한", "이 율", "정용우가족", "김동균(지은 부)" 처럼
 * 여러 명이 한 줄이거나 띄어쓰기·꼬리말이 섞여 있다.
 */

export const normName = (s: string) => s.replace(/\s+/g, '')

/** 괄호와 꼬리말(가족·부부·티켓 등, 시간표의 "문호건 부")을 뗀 기본 이름 */
export function baseName(s: string): string {
  return normName(
    s.replace(/\(.*?\)/g, '').replace(/\s+(부|모)$/, ''),
  ).replace(/(자녀티켓|가족|부부|티켓|엄마|아빠)$/, '')
}

/** 장부 회원명 하나가 가리킬 수 있는 이름들: 전체, '/' 로 나눈 각 이름, 성을 생략한 이름에 성을 붙인 것 */
export function nameKeys(ledgerName: string): string[] {
  const full = normName(ledgerName)
  const keys = new Set([full])
  const parts = full.split('/').filter(Boolean)
  if (parts.length > 1) {
    const surname = parts[0][0]
    for (const p of parts) {
      keys.add(p)
      if (p.length === 2) keys.add(surname + p)   // "남다름/우람" → "남우람", "김로아/로한" → "김로한"
    }
    if (parts[0].length === 3) keys.add(parts[0].slice(1) + '/' + parts.slice(1).join('/'))   // "다름/우람"
  }
  return Array.from(keys)
}

export type PayState = 'paid' | 'unpaid' | 'unknown'

export interface LedgerPerson { coach_id: string; name: string; paid: boolean; lessons?: number | null }

/**
 * 강사·이름으로 장부 회원을 찾는 함수를 만든다.
 * 정확히 같은 이름을 먼저 찾고, 없으면 꼬리말을 뗀 기본 이름으로 찾는다.
 * 같은 강사 장부에 있으면 그것만, 없으면 다른 강사 장부도 본다.
 */
export function makeLedgerLookup(people: LedgerPerson[]) {
  const exact = new Map<string, LedgerPerson[]>()
  const loose = new Map<string, LedgerPerson[]>()
  const put = (map: Map<string, LedgerPerson[]>, k: string, p: LedgerPerson) => {
    const list = map.get(k)
    if (list) list.push(p)
    else map.set(k, [p])
  }
  for (const p of people) {
    for (const k of nameKeys(p.name)) put(exact, k, p)
    const b = baseName(p.name)
    if (b) put(loose, b, p)
  }
  return (coachId: string, name: string): LedgerPerson[] => {
    const hits = exact.get(normName(name)) ?? loose.get(baseName(name)) ?? []
    const own = hits.filter(h => h.coach_id === coachId)
    return own.length ? own : hits
  }
}

/** 강사·이름으로 결제 여부를 찾는 함수를 만든다 (찾는 규칙은 makeLedgerLookup) */
export function makePayLookup(people: LedgerPerson[]) {
  const find = makeLedgerLookup(people)
  return (coachId: string, name: string): PayState => {
    const hits = find(coachId, name)
    return hits.length === 0 ? 'unknown' : hits.some(h => h.paid) ? 'paid' : 'unpaid'
  }
}

/** 한 사람의 그 달 수업 횟수 표시. total = 결제 때 적은 횟수, done = 출석부에 적힌 출석 수(출석부를 쓰는 수업만) */
export interface LessonCount { total: number; done: number | null; text: string; level: 'ok' | 'last' | 'over' }
/**
 * 강사·이름으로 그 달 수업 횟수를 찾는 함수를 만든다. 결제 때 횟수를 적지 않았으면 null.
 * attended = 출석부의 이름별 출석 수. tracked(그룹 수업이라 출석을 적는 자리)면 출석이 0 이어도 "0/8" 로 보여 준다.
 */
export function makeLessonLookup(people: LedgerPerson[], attended: { coach_id: string; name: string; count: number }[]) {
  const find = makeLedgerLookup(people)
  const done = new Map<string, number>()
  for (const a of attended) {
    const k = `${a.coach_id}|${normName(a.name)}`
    done.set(k, (done.get(k) ?? 0) + a.count)
  }
  return (coachId: string, name: string, tracked = false): LessonCount | null => {
    const withCount = find(coachId, name).filter(h => h.lessons != null)
    if (withCount.length === 0) return null
    const total = withCount.reduce((a, h) => a + (h.lessons ?? 0), 0)
    const n = done.get(`${coachId}|${normName(name)}`) ?? 0
    if (n === 0 && !tracked) return { total, done: null, text: `${total}회`, level: 'ok' }
    // 남은 횟수가 1회 이하면 재등록 안내할 때, 넘겼으면 초과
    return { total, done: n, text: `${n}/${total}`, level: n > total ? 'over' : total - n <= 1 ? 'last' : 'ok' }
  }
}

/** 한 칸(여러 명 가능)의 상태: 한 명이라도 미결제면 미결제, 모두 결제면 결제, 장부에 없는 이름뿐이면 unknown */
export function cellState(states: PayState[]): PayState {
  if (states.includes('unpaid')) return 'unpaid'
  if (states.includes('paid')) return 'paid'
  return 'unknown'
}
