import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { dateStr, daysIn } from './attendance'

/** 결제 입력에 적는 수업 횟수: 빈 값은 null, 1~99 정수만. 틀리면 undefined */
export function parseLessons(v: unknown): number | null | undefined {
  const s = String(v ?? '').trim()
  if (!s) return null
  const n = Number(s)
  return Number.isInteger(n) && n >= 1 && n <= 99 ? n : undefined
}

export const LESSONS_MISSING = '수업 횟수를 쓰려면 Supabase 에서 db/migration_entry_lessons.sql 을 먼저 실행해야 합니다'
/** 횟수 칸을 아직 만들지 않았을 때의 오류인지 */
export const lessonsMissing = (e: { code?: string; message: string } | null | undefined) =>
  !!e && (e.code === '42703' || e.code === 'PGRST204') && /lessons/.test(e.message)

type Page<T> = PromiseLike<{ data: T[] | null; error: unknown }>
/** 1000 줄씩 끝까지 읽는다. 오류(칸·테이블이 아직 없음)면 빈 목록 */
async function readAll<T>(page: (from: number) => Page<T>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from)
    if (error) return []
    out.push(...(data ?? []))
    if ((data?.length ?? 0) < 1000) return out
  }
}

/**
 * 그 달의 회원별 수업 횟수(결제 입력에 적은 횟수의 합)와 이름별 출석 횟수.
 * 출석은 출석부에 '출석'으로 적힌 날 수이고, 다른 수업에 가서 메운 보강은 원래 수업의 강사 쪽으로 센다.
 * coachId 를 주면 그 강사 것만. 횟수 칸·출석부가 아직 없으면 빈 값을 준다.
 */
export async function loadLessonCounts(year: number, month: number, coachId?: string) {
  const [entries, att] = await Promise.all([
    readAll<{ member_id: string; lessons: number }>(from => {
      const q = coachId
        ? supabaseAdmin.from('fee_entries').select('member_id, lessons, member:fee_members!inner(coach_id)').eq('member.coach_id', coachId)
        : supabaseAdmin.from('fee_entries').select('member_id, lessons')
      return q.eq('year', year).eq('month', month).not('lessons', 'is', null).order('id').range(from, from + 999)
    }),
    readAll<{ coach_id: string; name: string; makeup_coach_id: string | null }>(from => {
      const q = supabaseAdmin.from('tt_attendance').select('coach_id, name, makeup_coach_id').eq('status', 'present')
        .gte('date', dateStr(year, month, 1)).lte('date', dateStr(year, month, daysIn(year, month)))
      return (coachId ? q.or(`coach_id.eq.${coachId},makeup_coach_id.eq.${coachId}`) : q).order('id').range(from, from + 999)
    }),
  ])

  const lessons = new Map<string, number>()
  for (const e of entries) lessons.set(e.member_id, (lessons.get(e.member_id) ?? 0) + e.lessons)

  const counts = new Map<string, { coach_id: string; name: string; count: number }>()
  for (const a of att) {
    const coach = a.makeup_coach_id ?? a.coach_id
    if (coachId && coach !== coachId) continue
    const k = `${coach}|${a.name}`
    const c = counts.get(k)
    if (c) c.count++
    else counts.set(k, { coach_id: coach, name: a.name, count: 1 })
  }
  return { lessons, attended: Array.from(counts.values()) }
}
