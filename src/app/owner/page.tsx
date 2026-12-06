import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import Link from 'next/link'
import LogoutButton from '@/components/LogoutButton'
import { supabaseAdmin } from '@/lib/supabase-admin'

const MENUS = [
  { emoji: '🗓️', label: '주간 시간표', sub: '수업 넣고 빼기 · 결제 여부 · 빈 시간 찾기', href: '/payment/timetable' },
  { emoji: '🧾', label: '결제 입력', sub: '선생님·회원 검색 → 금액 입력 · 영수증 첨부', href: '/payment/entry' },
  { emoji: '🏖️', label: '예약금 입력', sub: '방학 예약금 넣기 · 목록 확인', href: '/payment/deposits' },
  { emoji: '💰', label: '강사료 장부', sub: '회원결제 표 · 입력내역 · 송금액 · 학원수익', href: '/payment/fees' },
  { emoji: '🔑', label: 'PIN 변경', sub: '내 로그인 PIN 바꾸기', href: '/owner/pin-change' },
  { emoji: '⚙️', label: '설정', sub: '결제담당 계정 · PIN 초기화', href: '/owner/settings' },
]

async function recentCancels(): Promise<number> {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()
  const { count } = await supabaseAdmin.from('fee_audit').select('id', { count: 'exact', head: true })
    .eq('action', 'entry_cancel').gte('at', since)
  return count ?? 0
}

export default async function OwnerHome() {
  const session = await getSession()
  if (!session || session.role !== 'owner') redirect('/auth/owner')

  // 경고등: 최근 7일 동안 취소된 결제 입력 건수
  const cancels = await recentCancels()

  return (
    <div style={{ background: '#f9fafb', minHeight: '100vh' }}>
      <div style={{ background: '#16A34A', padding: '1.5rem' }}>
        <div style={{ maxWidth: '720px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontFamily: 'Oswald, sans-serif', fontSize: '1.75rem', fontWeight: 700, color: 'white', letterSpacing: '2px' }}>WTA</div>
            <div style={{ color: 'rgba(255,255,255,.75)', fontSize: '0.8rem', marginTop: '2px' }}>서부 테니스 아카데미</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ color: 'white', fontWeight: 700, fontSize: '0.95rem' }}>👑 {session.name}</div>
            <div style={{ color: 'rgba(255,255,255,.7)', fontSize: '0.75rem', marginTop: '2px' }}>운영자</div>
          </div>
        </div>
      </div>

      <div style={{ maxWidth: '720px', margin: '0 auto', padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {MENUS.map(m => (
          <Link key={m.href} href={m.href} style={{ textDecoration: 'none' }}>
            <div style={{ background: 'white', border: '1.5px solid #f3f4f6', borderRadius: '1rem', padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.875rem', boxShadow: '0 1px 3px rgba(0,0,0,.05)' }}>
              <div style={{ fontSize: '1.75rem' }}>{m.emoji}</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#111827' }}>
                  {m.label}
                  {m.href === '/payment/fees' && cancels > 0 && (
                    <span style={{ marginLeft: 8, background: '#dc2626', color: 'white', borderRadius: 9999, padding: '1px 8px', fontSize: '0.7rem', fontWeight: 700 }}>⚠ 취소 {cancels}건</span>
                  )}
                </div>
                <div style={{ fontSize: '0.75rem', color: '#9ca3af', marginTop: '2px' }}>{m.sub}</div>
              </div>
              <div style={{ color: '#d1d5db' }}>›</div>
            </div>
          </Link>
        ))}

        <div style={{ marginTop: '1rem', textAlign: 'center' }}><LogoutButton role="owner" /></div>
      </div>
    </div>
  )
}
