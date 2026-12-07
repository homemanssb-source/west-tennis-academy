import { NextRequest, NextResponse } from 'next/server'
import { verifySession } from '@/lib/sessionToken'

const COOKIE = 'wta-session'

// 역할별 허용 경로 (대표, 결제담당, 강사)
const ROLE_PATHS: Record<string, string[]> = {
  owner:   ['/owner', '/payment'],
  payment: ['/payment'],
  coach:   ['/coach'],
}

// 역할별 로그인 후 기본 이동 경로
const ROLE_HOME: Record<string, string> = {
  owner:   '/owner',
  payment: '/payment',
  coach:   '/coach',
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  // ── /setup 보호: 쿠키 있으면 차단 ──
  if (pathname === '/setup') {
    const user = await verifySession(req.cookies.get(COOKIE)?.value)
    if (user) return NextResponse.redirect(new URL(ROLE_HOME[user.role] ?? '/', req.url))
    return NextResponse.next()
  }

  // ── /auth/* 는 통과 ──
  if (pathname.startsWith('/auth') || pathname.startsWith('/api')) {
    return NextResponse.next()
  }

  // ── 보호 경로 체크 ──
  const isProtected = Object.values(ROLE_PATHS).flat()
    .some(p => pathname.startsWith(p))

  if (!isProtected) return NextResponse.next()

  // ── 세션 확인 ──
  // ── 세션 확인: 서명이 맞는 쿠키만 인정한다 (위조·만료·예전 형식은 다시 로그인) ──
  const user = await verifySession(req.cookies.get(COOKIE)?.value)
  if (!user) {
    const role = pathname.split('/')[1]
    const res = NextResponse.redirect(new URL(`/auth/${role}`, req.url))
    res.cookies.delete(COOKIE)
    return res
  }

  // 로그인 대상이 아닌 역할은 세션을 지우고 첫 화면으로
  const allowed = ROLE_PATHS[user.role]
  if (!allowed) {
    const res = NextResponse.redirect(new URL('/', req.url))
    res.cookies.delete(COOKIE)
    return res
  }

  // 해당 역할이 접근 가능한 경로인지 확인
  if (!allowed.some(p => pathname.startsWith(p))) {
    return NextResponse.redirect(new URL(ROLE_HOME[user.role] ?? '/', req.url))
  }
  return NextResponse.next()
}

export const config = {
  matcher: [
    '/setup',
    '/owner/:path*',
    '/payment/:path*',
    '/coach/:path*',
  ],
}
