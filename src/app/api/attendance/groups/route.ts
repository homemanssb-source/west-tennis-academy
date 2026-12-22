import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'
import { GROUPS_MISSING } from '@/lib/attendanceServer'

const dbFail = (e: { message: string; code?: string }) => fail(e.code === '42P01' || e.code === 'PGRST205' ? GROUPS_MISSING : e.message, 500)

// 그룹 수업 만들기·고치기: 담당 강사, 요일, 시작~끝 시각. 같은 강사·같은 시작 시각이 있으면 그것을 고친다.
export async function POST(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  const start = Number(b?.start_min), end = Number(b?.end_min)
  const weekdays = Array.isArray(b?.weekdays) ? Array.from(new Set<number>(b.weekdays.map(Number))).sort((x, y) => x - y) : []
  if (typeof b?.coach_id !== 'string' || !b.coach_id) return fail('담당 강사를 고르세요')
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 1440 || end <= start || start % 5 || end % 5) return fail('시각이 올바르지 않습니다 (5분 단위, 끝이 시작보다 뒤)')
  if (weekdays.length === 0 || weekdays.some(d => !Number.isInteger(d) || d < 0 || d > 6)) return fail('요일을 하나 이상 고르세요')

  const { data, error } = await supabaseAdmin.from('tt_group_times')
    .upsert({ coach_id: b.coach_id, start_min: start, end_min: end, weekdays }, { onConflict: 'coach_id,start_min' })
    .select('id, coach_id, weekdays, start_min, end_min').single()
  if (error) return dbFail(error)
  return ok(data)
}

// 그룹 수업 지우기 (넣어 둔 학생 등록과 출석 기록은 남는다)
export async function DELETE(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return fail('잘못된 요청입니다')
  const { error } = await supabaseAdmin.from('tt_group_times').delete().eq('id', id)
  if (error) return dbFail(error)
  return ok({ ok: true })
}
