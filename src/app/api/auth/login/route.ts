import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { makeSessionCookie, SESSION_COOKIE } from '@/lib/session'
import { Role } from '@/lib/types'
import { RL, checkRate } from '@/lib/ratelimit'

// 로그인 가능한 역할. 강사는 운영자가 설정에서 장부의 강사와 연결해 준 계정만 있다.
const ROLE_HOME: Partial<Record<Role, string>> = {
  owner:   '/owner',
  payment: '/payment',
  coach:   '/coach',
}

export async function POST(req: NextRequest) {
  try {
    const blocked = await checkRate(RL.login, req)
    if (blocked) return blocked

    const { phone, pin, role } = await req.json()
    const cleanPhone = phone.replace(/-/g, '')
    if (!(role in ROLE_HOME)) {
      return NextResponse.json({ error: '로그인할 수 없는 계정 유형입니다' }, { status: 403 })
    }

    const { data: user, error } = await supabaseAdmin
      .from('profiles')
      .select('id, name, role, pin_hash, pin_must_change, is_owner, is_active')
      .eq('phone', cleanPhone)
      .eq('role', role)
      .single()

    if (error || !user) {
      return NextResponse.json({ error: '전화번호 또는 PIN이 올바르지 않습니다' }, { status: 401 })
    }

    if (!user.is_active) {
      return NextResponse.json({ error: '비활성화된 계정입니다' }, { status: 403 })
    }

    const ok = await bcrypt.compare(pin, user.pin_hash)

    if (!ok) {
      return NextResponse.json({ error: '전화번호 또는 PIN이 올바르지 않습니다' }, { status: 401 })
    }

    const sessionValue = await makeSessionCookie({
      id:       user.id,
      name:     user.name,
      role:     user.role as Role,
      is_owner: user.is_owner,
    })

    const redirectTo = user.pin_must_change
      ? `/${role}/pin-change`
      : ROLE_HOME[user.role as Role]

    const res = NextResponse.json({ ok: true, pin_must_change: user.pin_must_change, redirect: redirectTo })
    res.cookies.set(SESSION_COOKIE, sessionValue, {
      httpOnly: true,
      secure:   process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path:     '/',
      maxAge:   60 * 60 * 24 * 7,
    })
    return res
  } catch (e) {
    return NextResponse.json({ error: '서버 오류' }, { status: 500 })
  }
}