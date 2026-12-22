import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * 태블릿 출석 화면 주소에 들어가는 열쇠. 로그인 없이 이 주소로만 열리고, 출석 누르기 말고는 아무것도 못 한다.
 * 서버에만 있는 키에서 만들어 내므로 따로 저장하지 않는다. KIOSK_SALT 환경변수를 바꾸면 예전 주소는 못 쓰게 된다.
 */
export function kioskKey(): string {
  const secret = process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!secret) return ''
  return createHmac('sha256', secret).update('wta-kiosk:' + (process.env.KIOSK_SALT ?? '1')).digest('base64url').slice(0, 24)
}

export function validKioskKey(key: unknown): boolean {
  const real = kioskKey()
  if (!real || typeof key !== 'string' || key.length !== real.length) return false
  return timingSafeEqual(Buffer.from(key), Buffer.from(real))
}
