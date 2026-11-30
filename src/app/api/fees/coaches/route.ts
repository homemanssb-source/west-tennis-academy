import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'

// 강사 추가. 대표만.
export async function POST(req: NextRequest) {
  const g = await requireRole('owner')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  const name = String(b?.name ?? '').trim()
  if (!name) return fail('강사명을 입력하세요')
  const { data: last } = await supabaseAdmin.from('fee_coaches').select('sort_order')
    .order('sort_order', { ascending: false }).limit(1)
  const { data, error } = await supabaseAdmin.from('fee_coaches')
    .insert({ name, sort_order: (last?.[0]?.sort_order ?? 0) + 1 })
    .select('id, name, sort_order, is_active').single()
  if (error) {
    const dup = error.code === '23505'
    return fail(dup ? '이미 있는 강사명입니다' : error.message, dup ? 400 : 500)
  }
  return ok(data)
}

// 강사명 변경 / 숨김(퇴사). 대표만.
export async function PATCH(req: NextRequest) {
  const g = await requireRole('owner')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  if (!b?.id) return fail('잘못된 요청입니다')
  const patch: Record<string, unknown> = {}
  if (typeof b.name === 'string' && b.name.trim()) patch.name = b.name.trim()
  if (typeof b.is_active === 'boolean') patch.is_active = b.is_active
  if (Object.keys(patch).length === 0) return fail('변경할 내용이 없습니다')
  const { error } = await supabaseAdmin.from('fee_coaches').update(patch).eq('id', b.id)
  if (error) return fail(error.message, 500)
  return ok({ ok: true })
}
