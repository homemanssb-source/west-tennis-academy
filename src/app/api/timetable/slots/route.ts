import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'
import { STEP } from '@/lib/timetable'

interface Row { id: string; start_min: number; names: string[]; from_ym: number; until_ym: number | null }

const sameNames = (a: string[], b: string[]) => a.length === b.length && a.every((n, i) => n === b[i])

/**
 * 시간표 칸 저장. 변경은 보고 있는 달(year, month)부터 적용되고 이전 달 시간표는 그대로 남는다.
 *   cells: [{ start_min, names }] — names 가 비면 그 달부터 그 칸을 비운다.
 * 각 칸은 [from_ym, until_ym) 기간을 가진 행으로 저장한다 (ym = 연×12 + 월).
 */
export async function PUT(req: NextRequest) {
  const g = await requireRole('owner')
  if (g instanceof NextResponse) return g

  const b = await req.json().catch(() => null)
  const weekday = Number(b?.weekday), year = Number(b?.year), month = Number(b?.month)
  if (!b?.coach_id || !Number.isInteger(weekday) || weekday < 0 || weekday > 6 || !Array.isArray(b.cells) || b.cells.length > 72) {
    return fail('잘못된 요청입니다')
  }
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return fail('적용할 달이 올바르지 않습니다')
  const ym = year * 12 + month

  const cells: { start_min: number; names: string[] }[] = []
  for (const c of b.cells) {
    const min = Number(c?.start_min)
    if (!Number.isInteger(min) || min < 0 || min > 1420 || min % STEP !== 0) return fail('시간이 올바르지 않습니다')
    const names: string[] = Array.isArray(c.names)
      ? Array.from(new Set<string>(c.names.map((n: unknown) => String(n).trim()).filter(Boolean)))
      : []
    if (names.length > 30 || names.some(n => n.length > 40)) return fail('이름이 너무 많거나 깁니다')
    cells.push({ start_min: min, names })
  }

  const { data: existing, error } = await supabaseAdmin.from('tt_slots')
    .select('id, start_min, names, from_ym, until_ym')
    .eq('coach_id', b.coach_id).eq('weekday', weekday).in('start_min', cells.map(c => c.start_min))
  if (error) return fail(error.message, 500)

  const now = new Date().toISOString()
  for (const cell of cells) {
    const rows = ((existing ?? []) as Row[]).filter(r => r.start_min === cell.start_min)
    const active = rows.find(r => r.from_ym <= ym && (r.until_ym === null || r.until_ym > ym))
    // 이 달보다 나중에 시작하는 수업이 이미 있으면, 새로 넣는 수업은 그 전까지만 유효
    const nextStart = rows.filter(r => r.from_ym > ym).reduce<number | null>((m, r) => (m === null || r.from_ym < m ? r.from_ym : m), null)
    const base = { coach_id: b.coach_id, weekday, start_min: cell.start_min }
    let res: { error: { message: string } | null } = { error: null }

    if (cell.names.length === 0) {
      if (!active) continue
      res = active.from_ym >= ym
        ? await supabaseAdmin.from('tt_slots').delete().eq('id', active.id)                        // 이 달에 넣은 것 → 그냥 삭제
        : await supabaseAdmin.from('tt_slots').update({ until_ym: ym, updated_at: now }).eq('id', active.id)   // 지난달까지만 유지
    } else if (!active) {
      res = await supabaseAdmin.from('tt_slots').insert({ ...base, names: cell.names, from_ym: ym, until_ym: nextStart })
    } else if (sameNames(active.names, cell.names)) {
      continue
    } else if (active.from_ym >= ym) {
      res = await supabaseAdmin.from('tt_slots').update({ names: cell.names, updated_at: now }).eq('id', active.id)
    } else {
      // 지난달까지는 예전 이름, 이 달부터 새 이름
      res = await supabaseAdmin.from('tt_slots').update({ until_ym: ym, updated_at: now }).eq('id', active.id)
      if (!res.error) res = await supabaseAdmin.from('tt_slots').insert({ ...base, names: cell.names, from_ym: ym, until_ym: active.until_ym })
    }
    if (res.error) return fail(res.error.message, 500)
  }
  return ok({ ok: true })
}
