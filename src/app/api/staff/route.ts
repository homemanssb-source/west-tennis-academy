import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSession } from '@/lib/session'
import bcrypt from 'bcryptjs'

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session || session.role !== 'owner') {
    return NextResponse.json({ error: '권한 없음' }, { status: 403 })
  }
  // 강사 계정을 연결할 때 고를 장부의 강사 목록
  if (req.nextUrl.searchParams.get('coaches')) {
    const { data, error } = await supabaseAdmin.from('fee_coaches').select('id, name, is_active').order('sort_order')
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json(data)
  }
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('id, name, phone, role, is_active, created_at, fee_coach_id')
    .in('role', ['payment', 'coach'])
    .order('role')
    .order('created_at')

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session || session.role !== 'owner') {
    return NextResponse.json({ error: '권한 없음' }, { status: 403 })
  }
  try {
    const { name, phone, role, fee_coach_id } = await req.json()
    if (!name || !phone || !role) return NextResponse.json({ error: '필수 항목 누락' }, { status: 400 })
    if (role !== 'payment' && role !== 'coach') return NextResponse.json({ error: '잘못된 역할' }, { status: 400 })
    if (role === 'coach') {
      if (!fee_coach_id) return NextResponse.json({ error: '연결할 강사를 선택하세요' }, { status: 400 })
      const { data: c } = await supabaseAdmin.from('fee_coaches').select('id').eq('id', fee_coach_id).maybeSingle()
      if (!c) return NextResponse.json({ error: '강사를 찾을 수 없습니다' }, { status: 400 })
    }

    // ✅ FIX #1: 하드코딩 '123456' → 6자리 난수
    const tempPin = Math.floor(100000 + Math.random() * 900000).toString()
    const pin_hash = await bcrypt.hash(tempPin, 10)

    const { data, error } = await supabaseAdmin
      .from('profiles')
      .insert({ name, phone: phone.replace(/-/g,''), role, pin_hash, pin_must_change: true, is_active: true, fee_coach_id: role === 'coach' ? fee_coach_id : null })
      .select('id, name, phone, role, is_active, created_at, fee_coach_id')
      .single()

    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: '이미 등록된 전화번호입니다. 한 전화번호로는 계정을 하나만 만들 수 있습니다.' }, { status: 409 })
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    return NextResponse.json({ ...data, temp_pin: tempPin }, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        'Pragma': 'no-cache',
      },
    })
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 })
  }
}