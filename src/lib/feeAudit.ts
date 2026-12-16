import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { SessionUser } from './types'

/** 장부 변경 기록 한 줄. 기록 실패가 본 작업을 막지 않도록 오류는 삼킨다. */
export async function logAudit(who: SessionUser, e: {
  action: 'cell' | 'entry_cancel' | 'entry_edit' | 'member_delete' | 'member_rename'
  member_id?: string | null
  member_name?: string | null
  coach_name?: string | null
  year?: number | null
  month?: number | null
  before?: string | null
  after?: string | null
}) {
  try {
    await supabaseAdmin.from('fee_audit').insert({
      actor_id: who.id, actor_name: who.name, action: e.action,
      member_id: e.member_id ?? null, member_name: e.member_name ?? null, coach_name: e.coach_name ?? null,
      year: e.year ?? null, month: e.month ?? null, before_value: e.before ?? null, after_value: e.after ?? null,
    })
  } catch { /* 기록 실패는 무시 */ }
}

const MARK: Record<string, string> = { stopped: '중단', none: '-', group: '그룹' }

/** 장부 칸 값을 사람이 읽는 글자로 */
export function cellText(v: { amount: number; mark: string | null } | null | undefined): string {
  if (!v) return '빈칸'
  return v.mark ? MARK[v.mark] ?? v.mark : v.amount.toLocaleString('ko-KR')
}

/** 회원명과 담당 강사명 */
export async function memberLabel(memberId: string): Promise<{ member_name: string | null; coach_name: string | null }> {
  const { data } = await supabaseAdmin.from('fee_members').select('name, coach:fee_coaches(name)').eq('id', memberId).maybeSingle()
  const coach = data?.coach as { name: string } | { name: string }[] | null | undefined
  return { member_name: data?.name ?? null, coach_name: (Array.isArray(coach) ? coach[0]?.name : coach?.name) ?? null }
}

/** 경고등용: 최근 7일 동안 취소된 결제 입력 건수 */
export async function recentCancelCount(): Promise<number> {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()
  const { count } = await supabaseAdmin.from('fee_audit').select('id', { count: 'exact', head: true })
    .eq('action', 'entry_cancel').gte('at', since)
  return count ?? 0
}
