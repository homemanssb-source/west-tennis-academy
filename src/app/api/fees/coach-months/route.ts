import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'

// 강사 × 월 정산 조건(분배율·추가금액·그룹레슨 시간) 저장. 대표만 변경 가능.
export async function PUT(req: NextRequest) {
  const g = await requireRole('owner')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  const year = Number(b?.year), month = Number(b?.month)
  const pct = Number(b?.coach_pct), extra = Number(b?.extra_amount), hours = Number(b?.group_hours)
  if (!b?.coach_id || !Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return fail('잘못된 요청입니다')
  }
  if (!Number.isInteger(pct) || pct < 0 || pct > 100) return fail('분배율은 0~100 사이여야 합니다')
  if (!Number.isInteger(extra) || extra < 0 || !Number.isFinite(hours) || hours < 0) return fail('값이 올바르지 않습니다')

  const { error } = await supabaseAdmin.from('fee_coach_months').upsert(
    { coach_id: b.coach_id, year, month, coach_pct: pct, extra_amount: extra, group_hours: hours },
    { onConflict: 'coach_id,year,month' },
  )
  if (error) return fail(error.message, 500)
  return ok({ ok: true })
}
