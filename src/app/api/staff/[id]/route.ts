import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSession } from '@/lib/session'
import bcrypt from 'bcryptjs'

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession()
  if (!session || session.role !== 'owner') {
    return NextResponse.json({ error: '권한 없음' }, { status: 403 })
  }
  const { id } = await params
  const body = await req.json()

  if (body.action === 'reset_pin') {
    // ✅ FIX #1: 하드코딩 '123456' → 6자리 난수
    const tempPin = Math.floor(100000 + Math.random() * 900000).toString()
    const pin_hash = await bcrypt.hash(tempPin, 10)
    const { error } = await supabaseAdmin.from('profiles').update({ pin_hash, pin_must_change: true }).eq('id', id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true, temp_pin: tempPin }, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        'Pragma': 'no-cache',
      },
    })
  }

  if (body.action === 'toggle_active') {
    const { data: cur } = await supabaseAdmin.from('profiles').select('is_active').eq('id', id).single()
    const { error } = await supabaseAdmin.from('profiles').update({ is_active: !cur?.is_active }).eq('id', id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  const { name, phone, fee_coach_id } = body
  const patch: Record<string, unknown> = { name, phone: phone?.replace(/-/g,'') }
  // 강사 계정이면 연결된 장부 강사도 바꿀 수 있다
  if (fee_coach_id) patch.fee_coach_id = fee_coach_id
  let q = supabaseAdmin.from('profiles').update(patch).eq('id', id)
  if (fee_coach_id) q = q.eq('role', 'coach')
  const { error } = await q
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}