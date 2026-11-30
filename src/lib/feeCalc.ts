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

export interface FeeCoach { id: string; name: string; sort_order: number; is_active: boolean }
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
}

export const DEFAULT_TERMS = { coach_pct: 50, extra_amount: 0, group_hours: 0, group_rate: 50000 }
export const MARK_LABEL: Record<Mark, string> = { stopped: '중단', none: '-', group: '그룹' }
export const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]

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
}

export const payKey = (memberId: string, month: number) => `${memberId}:${month}`
export const termKey = (coachId: string, month: number) => `${coachId}:${month}`

export function termsOf(ledger: Ledger, coachId: string, month: number) {
  return ledger.coachMonths.find(t => t.coach_id === coachId && t.month === month) ?? DEFAULT_TERMS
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
  const terms = new Map(ledger.coachMonths.map(t => [termKey(t.coach_id, t.month), t]))
  const out: Record<string, Settlement[]> = {}
  for (const c of ledger.coaches) {
    out[c.id] = MONTHS.map(m => settle(rev[c.id][m - 1], cnt[c.id][m - 1], terms.get(termKey(c.id, m)) ?? DEFAULT_TERMS))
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
