import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'

// 회원 행 추가 (해당 강사 목록의 맨 아래). 결제담당도 신규 회원은 추가할 수 있다.
export async function POST(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  const name = String(b?.name ?? '').trim()
  if (!b?.coach_id || !name) return fail('강사와 회원명을 입력하세요')

  const { data: last } = await supabaseAdmin.from('fee_members').select('sort_order')
    .eq('coach_id', b.coach_id).order('sort_order', { ascending: false }).limit(1)
  const { data, error } = await supabaseAdmin.from('fee_members')
    .insert({ coach_id: b.coach_id, name, sort_order: (last?.[0]?.sort_order ?? 0) + 1 })
    .select('id, coach_id, name, sort_order').single()
  if (error) return fail(error.message, 500)
  return ok(data)
}

// 이름 변경 / 담당 강사 이동
export async function PATCH(req: NextRequest) {
  const g = await requireRole('owner')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  if (!b?.id) return fail('잘못된 요청입니다')
  const patch: Record<string, unknown> = {}
  if (typeof b.name === 'string') {
    if (!b.name.trim()) return fail('회원명을 입력하세요')
    patch.name = b.name.trim()
  }
  if (typeof b.coach_id === 'string') patch.coach_id = b.coach_id
  if (Object.keys(patch).length === 0) return fail('변경할 내용이 없습니다')
  const { error } = await supabaseAdmin.from('fee_members').update(patch).eq('id', b.id)
  if (error) return fail(error.message, 500)
  return ok({ ok: true })
}

// 회원 행 삭제 (모든 연도의 결제 기록도 함께 삭제됨)
export async function DELETE(req: NextRequest) {
  const g = await requireRole('owner')
  if (g instanceof NextResponse) return g
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return fail('잘못된 요청입니다')
  const { error } = await supabaseAdmin.from('fee_members').delete().eq('id', id)
  if (error) return fail(error.message, 500)
  return ok({ ok: true })
}
