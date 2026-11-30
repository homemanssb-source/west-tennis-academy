import { SessionUser } from './types'

/**
 * 로그인 세션 토큰: base64url(JSON) + '.' + HMAC-SHA256 서명.
 * 서명이 없거나 맞지 않는 쿠키는 인정하지 않으므로, 쿠키 내용을 직접 만들어 넣어도 로그인되지 않는다.
 * 미들웨어(Edge)와 서버 양쪽에서 쓰기 위해 Web Crypto 만 사용한다.
 */

export const SESSION_MAX_AGE = 60 * 60 * 24 * 7   // 7일(초)

const enc = new TextEncoder()
const dec = new TextDecoder()

function secret(): string {
  // SESSION_SECRET 이 배포 환경에 없더라도 서버에만 있는 키로 서명한다
  return process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
}

function toB64url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromB64url(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(bin.length))
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function hmacKey(): Promise<CryptoKey | null> {
  const s = secret()
  if (!s) return null
  return crypto.subtle.importKey('raw', enc.encode(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

export async function signSession(user: SessionUser): Promise<string> {
  const key = await hmacKey()
  if (!key) throw new Error('세션 서명 키가 설정되지 않았습니다')
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE
  const payload = toB64url(enc.encode(JSON.stringify({ ...user, exp })))
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(payload)))
  return payload + '.' + toB64url(sig)
}

export async function verifySession(token: string | undefined | null): Promise<SessionUser | null> {
  if (!token) return null
  const dot = token.indexOf('.')
  if (dot <= 0) return null   // 서명 없는 예전 쿠키 → 다시 로그인
  try {
    const key = await hmacKey()
    if (!key) return null
    const payload = token.slice(0, dot)
    const valid = await crypto.subtle.verify('HMAC', key, fromB64url(token.slice(dot + 1)), enc.encode(payload))
    if (!valid) return null
    const data = JSON.parse(dec.decode(fromB64url(payload)))
    if (typeof data.exp !== 'number' || data.exp < Date.now() / 1000) return null
    if (typeof data.id !== 'string' || typeof data.role !== 'string') return null
    return { id: data.id, name: data.name, role: data.role, is_owner: !!data.is_owner }
  } catch {
    return null
  }
}
