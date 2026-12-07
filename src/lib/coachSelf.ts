import 'server-only'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from './supabase-admin'
import { requireRole } from './authz'
import { SessionUser } from './types'

/**
 * 강사 본인 화면용: 로그인한 강사 계정에 연결된 장부 강사를 찾는다.
 * 어느 강사의 자료를 볼지는 요청 값이 아니라 항상 계정의 연결에서만 정한다.
 */
export async function requireCoach(): Promise<{ session: SessionUser; coachId: string } | NextResponse> {
  const g = await requireRole('coach')
  if (g instanceof NextResponse) return g
  const { data } = await supabaseAdmin.from('profiles').select('fee_coach_id, is_active, role').eq('id', g.id).maybeSingle()
  if (!data || !data.is_active || data.role !== 'coach') return NextResponse.json({ error: '사용할 수 없는 계정입니다' }, { status: 403 })
  if (!data.fee_coach_id) return NextResponse.json({ error: '연결된 강사가 없습니다. 운영자에게 연결을 요청하세요.' }, { status: 409 })
  return { session: g, coachId: data.fee_coach_id }
}

export function periodOf(sp: URLSearchParams) {
  const now = new Date()
  const year = parseInt(sp.get('year') ?? '', 10) || now.getFullYear()
  const m = parseInt(sp.get('month') ?? '', 10)
  return { year, month: m >= 1 && m <= 12 ? m : now.getMonth() + 1 }
}
