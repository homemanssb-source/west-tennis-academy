import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'
import { STEP } from '@/lib/timetable'

// 시간표 칸 저장. cells: [{ start_min, names }] — names 가 비면 그 칸을 비운다.
export async function PUT(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g

  const b = await req.json().catch(() => null)
  const weekday = Number(b?.weekday)
  if (!b?.coach_id || !Number.isInteger(weekday) || weekday < 0 || weekday > 6 || !Array.isArray(b.cells) || b.cells.length > 72) {
    return fail('잘못된 요청입니다')
  }

  const upserts: { coach_id: string; weekday: number; start_min: number; names: string[]; updated_at: string }[] = []
  const clears: number[] = []
  for (const c of b.cells) {
    const min = Number(c?.start_min)
    if (!Number.isInteger(min) || min < 0 || min > 1420 || min % STEP !== 0) return fail('시간이 올바르지 않습니다')
    const names: string[] = Array.isArray(c.names)
      ? Array.from(new Set(c.names.map((n: unknown) => String(n).trim()).filter(Boolean)))
      : []
    if (names.length > 30 || names.some(n => n.length > 40)) return fail('이름이 너무 많거나 깁니다')
    if (names.length === 0) clears.push(min)
    else upserts.push({ coach_id: b.coach_id, weekday, start_min: min, names, updated_at: new Date().toISOString() })
  }

  if (clears.length) {
    const { error } = await supabaseAdmin.from('tt_slots').delete()
      .eq('coach_id', b.coach_id).eq('weekday', weekday).in('start_min', clears)
    if (error) return fail(error.message, 500)
  }
  if (upserts.length) {
    const { error } = await supabaseAdmin.from('tt_slots').upsert(upserts, { onConflict: 'coach_id,weekday,start_min' })
    if (error) return fail(error.message, 500)
  }
  return ok({ ok: true })
}
