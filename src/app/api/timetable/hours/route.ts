import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'
import { STEP } from '@/lib/timetable'

// 강사 요일별 근무시간 저장
export async function PUT(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g

  const b = await req.json().catch(() => null)
  const weekday = Number(b?.weekday), start = Number(b?.start_min), end = Number(b?.end_min)
  if (!b?.coach_id || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) return fail('잘못된 요청입니다')
  const isOff = b.is_off === true
  if (!isOff) {
    const valid = (m: number) => Number.isInteger(m) && m >= 0 && m <= 1440 && m % STEP === 0
    if (!valid(start) || !valid(end) || start >= end) return fail('근무 시작·종료 시간이 올바르지 않습니다')
  }

  const { error } = await supabaseAdmin.from('tt_coach_hours').upsert(
    { coach_id: b.coach_id, weekday, is_off: isOff, start_min: isOff ? 360 : start, end_min: isOff ? 1320 : end },
    { onConflict: 'coach_id,weekday' },
  )
  if (error) return fail(error.message, 500)
  return ok({ ok: true })
}
