/**
 * 강사료 정산 계산 (기존 스프레드시트 수식과 동일).
 *
 *   매출 → 카드수수료 1% 차감 → 부가세 10% 차감 → 강사 분배율(%) / 학원 나머지
 *   지급액 = 매출 × 0.99 × 0.9 × 분배율 + 추가금액 + 그룹레슨 강사료
 *   소득세 = 지급액 × 3% (10원 미만 절사), 지방소득세 = 지급액 × 0.3% (10원 미만 절사)
 *   송금액 = 지급액 − 소득세 − 지방소득세
 *
 * 부동소수 오차로 절사 결과가 달라지지 않도록 지급액은 1/100000원 단위 정수로 계산한다.
 */

export type Mark = 'stopped' | 'none' | 'group'

export interface FeeCoach { id: string; name: string; sort_order: number; is_active: boolean; ended_on?: string | null }
export interface FeeMember { id: string; coach_id: string; name: string; sort_order: number }
export interface FeePayment { member_id: string; year: number; month: number; amount: number; mark: Mark | null }
export interface FeeCoachMonth {
  coach_id: string; year: number; month: number
  coach_pct: number; extra_amount: number; group_hours: number; group_rate: number
}
export interface FeeDeposit {
  id: string; year: number; member_name: string; amount: number
  paid_on: string | null; coach_name: string | null
  deduct_month: number | null; deducted_amount: number | null
  memo?: string | null; created_by_name?: string | null
}

export const DEFAULT_TERMS = { coach_pct: 50, extra_amount: 0, group_hours: 0, group_rate: 50000 }
export const MARK_LABEL: Record<Mark, string> = { stopped: '중단', none: '-', group: '그룹' }
export const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]

/** 결제 입력 방식. 카드만 영수증 사진이 필수다. */
export type PayMethod = 'card' | 'cash' | 'transfer'
export const METHOD_LABEL: Record<string, string> = { card: '카드', cash: '현금', transfer: '계좌' }

const DEN = 100000

export interface Settlement {
  revenue: number      // 매출 (회원 결제 합계)
  payers: number       // 결제 회원수 (금액 > 0)
  coachPct: number
  extra: number        // 추가금액 (실제 반영분)
  groupFee: number     // 그룹레슨 강사료
  pay: number          // 지급액
  incomeTax: number    // 소득세
  localTax: number     // 지방소득세
  remit: number        // 송금액
  academy: number      // 학원 분배금
}

export function settle(
  revenue: number,
  payers: number,
  terms: { coach_pct: number; extra_amount: number; group_hours: number; group_rate: number },
): Settlement {
  const groupFee = Math.round(Number(terms.group_hours) * terms.group_rate)
  const coachPct = terms.coach_pct
  if (revenue === 0 && groupFee === 0) {
    return { revenue: 0, payers, coachPct, extra: 0, groupFee: 0, pay: 0, incomeTax: 0, localTax: 0, remit: 0, academy: 0 }
  }
  // 매출이 있을 때만 추가금액 지급 (시트 규칙)
  const extra = revenue > 0 ? terms.extra_amount : 0
  // 0.99 × 0.9 × pct/100 = 891 × pct / 100000
  const payNum = revenue * 891 * coachPct + (extra + groupFee) * DEN
  const incomeTax = Math.floor((payNum * 3) / (100 * DEN * 10)) * 10
  const localTax = Math.floor((payNum * 3) / (1000 * DEN * 10)) * 10
  const pay = payNum / DEN
  const academy = (revenue * 891 * (100 - coachPct)) / DEN - extra - groupFee
  return { revenue, payers, coachPct, extra, groupFee, pay, incomeTax, localTax, remit: pay - incomeTax - localTax, academy }
}

export interface Ledger {
  coaches: FeeCoach[]
  members: FeeMember[]
  payments: FeePayment[]
  coachMonths: FeeCoachMonth[]
  /** 보고 있는 해 이전의 강사별 마지막 정산 조건 (이어받기용) */
  baseTerms?: FeeCoachMonth[]
  /** 보고 있는 해 이전에 '중단' 으로 끝난 회원 id */
  priorStops?: string[]
}

export const payKey = (memberId: string, month: number) => `${memberId}:${month}`
export const termKey = (coachId: string, month: number) => `${coachId}:${month}`

export type Terms = { coach_pct: number; extra_amount: number; group_hours: number; group_rate: number }

/**
 * 강사의 그 달 정산 조건.
 * 그 달에 따로 정한 값이 없으면 가장 가까운 이전 달(없으면 이전 해 마지막 값)의
 * 분배율·추가금액·시간당 그룹 강사료를 이어받는다. 그룹레슨 시간은 달마다 다르므로 이어받지 않는다.
 */
export function termsOf(ledger: Ledger, coachId: string, month: number): Terms {
  let exact: FeeCoachMonth | undefined, prev: FeeCoachMonth | undefined
  for (const t of ledger.coachMonths) {
    if (t.coach_id !== coachId) continue
    if (t.month === month) exact = t
    else if (t.month < month && (!prev || t.month > prev.month)) prev = t
  }
  if (exact) return exact
  const from = prev ?? ledger.baseTerms?.find(t => t.coach_id === coachId)
  if (!from) return DEFAULT_TERMS
  return { coach_pct: from.coach_pct, extra_amount: from.extra_amount, group_hours: 0, group_rate: from.group_rate }
}

/** 그 달 조건이 직접 정한 값인지(false 면 이어받은 값) */
export function hasOwnTerms(ledger: Ledger, coachId: string, month: number) {
  return ledger.coachMonths.some(t => t.coach_id === coachId && t.month === month)
}

/** 강사별 × 월별 정산표. result[coachId][month-1] */
export function settleAll(ledger: Ledger): Record<string, Settlement[]> {
  const coachOf = new Map(ledger.members.map(m => [m.id, m.coach_id]))
  const rev: Record<string, number[]> = {}
  const cnt: Record<string, number[]> = {}
  for (const c of ledger.coaches) { rev[c.id] = Array(12).fill(0); cnt[c.id] = Array(12).fill(0) }
  for (const p of ledger.payments) {
    const cid = coachOf.get(p.member_id)
    if (!cid || !rev[cid] || p.amount <= 0) continue
    rev[cid][p.month - 1] += p.amount
    cnt[cid][p.month - 1] += 1
  }
  const out: Record<string, Settlement[]> = {}
  for (const c of ledger.coaches) {
    out[c.id] = MONTHS.map(m => settle(rev[c.id][m - 1], cnt[c.id][m - 1], termsOf(ledger, c.id, m)))
  }
  return out
}

export const won = (n: number) => Math.round(n).toLocaleString('ko-KR')

/** 셀 입력 문자열 → 저장값. null 이면 빈칸(삭제). 해석 불가면 undefined. */
export function parseCell(text: string): { amount: number; mark: Mark | null } | null | undefined {
  const t = text.trim()
  if (t === '') return null
  if (t === '중단') return { amount: 0, mark: 'stopped' }
  if (t === '-') return { amount: 0, mark: 'none' }
  if (t === '그룹') return { amount: 0, mark: 'group' }
  const digits = t.replace(/[,\s원]/g, '')
  if (!/^\d+$/.test(digits)) return undefined
  return { amount: parseInt(digits, 10), mark: null }
}

/**
 * 그 해 장부에 보일 강사. 그만둔 강사는 그만둔 해까지만 보이고 다음 해부터는 숨긴다.
 * 순서는 수업 중인 강사 먼저, 그만둔 강사는 맨 뒤.
 */
export function visibleCoaches(coaches: FeeCoach[], year: number): FeeCoach[] {
  return coaches
    .filter(c => c.is_active || !c.ended_on || Number(c.ended_on.slice(0, 4)) >= year)
    .sort((a, b) => Number(!a.is_active) - Number(!b.is_active) || a.sort_order - b.sort_order)
}

/** none = 수강 중, stopped = 이 해에 중단(맨 아래로), prior = 이전 해에 중단(흐리게) */
export type StopState = 'none' | 'stopped' | 'prior'

/**
 * 회원별 중단 상태. '중단' 표시 뒤에 다시 결제가 있으면 중단이 아니다.
 * 이번 해에 중단한 회원은 중단한 달의 다음 달부터 아래로 내려간다.
 */
export function stopStates(ledger: Ledger, year: number, now = new Date()): Map<string, StopState> {
  const lastStop = new Map<string, number>(), lastPaid = new Map<string, number>()
  for (const p of ledger.payments) {
    if (p.mark === 'stopped') lastStop.set(p.member_id, Math.max(lastStop.get(p.member_id) ?? 0, p.month))
    if (p.amount > 0) lastPaid.set(p.member_id, Math.max(lastPaid.get(p.member_id) ?? 0, p.month))
  }
  const prior = new Set(ledger.priorStops ?? [])
  const nowYear = now.getFullYear(), nowMonth = now.getMonth() + 1
  const out = new Map<string, StopState>()
  for (const m of ledger.members) {
    const stop = lastStop.get(m.id) ?? 0, paid = lastPaid.get(m.id) ?? 0
    if (stop > paid) {
      const sunk = year < nowYear || (year === nowYear && nowMonth > stop)
      out.set(m.id, sunk ? 'stopped' : 'none')
    } else if (prior.has(m.id) && paid === 0) out.set(m.id, 'prior')
    else out.set(m.id, 'none')
  }
  return out
}
