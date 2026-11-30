import { cookies } from 'next/headers'
import { SessionUser } from './types'
import { signSession, verifySession } from './sessionToken'

const COOKIE_NAME = 'wta-session'

/** 서명이 확인된 세션만 돌려준다. 위조되었거나 만료된 쿠키는 null. */
export async function getSession(): Promise<SessionUser | null> {
  const cookieStore = await cookies()
  return verifySession(cookieStore.get(COOKIE_NAME)?.value)
}

export async function makeSessionCookie(user: SessionUser): Promise<string> {
  return signSession(user)
}

export const SESSION_COOKIE = COOKIE_NAME
