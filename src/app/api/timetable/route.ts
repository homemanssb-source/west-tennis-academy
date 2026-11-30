import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'

// 주간 시간표 전체: 강사, 채워진 칸, 근무시간, 자동완성용 회원명
export async function GET() {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g

  const [coaches, slots, hours, members] = await Promise.all([
    supabaseAdmin.from('fee_coaches').select('id, name').eq('is_active', true).order('sort_order'),
    supabaseAdmin.from('tt_slots').select('coach_id, weekday, start_min, names').limit(10000),
    supabaseAdmin.from('tt_coach_hours').select('coach_id, weekday, is_off, start_min, end_min'),
    supabaseAdmin.from('fee_members').select('coach_id, name').order('name').limit(5000),
  ])
  const err = coaches.error ?? slots.error ?? hours.error ?? members.error
  if (err) return fail(err.message, 500)

  return ok({ coaches: coaches.data, slots: slots.data, hours: hours.data, members: members.data }, { sensitive: true })
}
