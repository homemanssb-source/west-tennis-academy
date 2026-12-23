import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import Link from 'next/link'
import LogoutButton from '@/components/LogoutButton'
import { recentCancelCount } from '@/lib/feeAudit'

export default async function PaymentHomePage() {
  const session = await getSession()
  if (!session || !['owner','payment'].includes(session.role)) redirect('/auth/payment')

  const cancels = await recentCancelCount()

  const menus = [
    { emoji: '🗓️', label: '주간 시간표', sub: '수업 시간표 · 결제 여부 확인 · 빈 시간 찾기', href: '/payment/timetable' },
    { emoji: '✅', label: '수업 기록', sub: '개인·그룹 수업 체크 · 보강 · 월별 기록', href: '/payment/attendance' },
    { emoji: '🧾', label: '결제 입력', sub: '금액 입력 · 영수증 첨부 · 입력 내역 확인', href: '/payment/entry' },
    { emoji: '🏖️', label: '예약금 입력', sub: '방학 예약금 넣기 · 목록 확인', href: '/payment/deposits' },
    { emoji: '🔑', label: 'PIN 변경', sub: '내 로그인 PIN 바꾸기', href: '/payment/pin-change' },
  ]

  return (
    <div style={{ background: '#f9fafb', minHeight: '100vh' }}>
      <div style={{ background: '#92400e', padding: '2rem 1.5rem 1.5rem' }}>
        <div style={{ maxWidth: '900px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontFamily: 'Oswald, sans-serif', fontSize: '1.75rem', fontWeight: 700, color: 'white' }}>WTA</div>
            <div style={{ color: 'rgba(255,255,255,.7)', fontSize: '0.8rem' }}>결제담당 대시보드</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div style={{ textAlign: 'right' }}>
              <div style={{ color: 'white', fontWeight: 700, fontSize: '0.9rem' }}>💳 {session.name}</div>
            </div>
          </div>
        </div>
      </div>

      <div style={{ maxWidth: '900px', margin: '0 auto', padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {menus.map(m => (
          <Link key={m.href} href={m.href} style={{ textDecoration: 'none' }}>
            <div style={{ background: 'white', border: '1.5px solid #f3f4f6', borderRadius: '1rem', padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.875rem', boxShadow: '0 1px 3px rgba(0,0,0,.05)' }}>
              <div style={{ fontSize: '1.75rem' }}>{m.emoji}</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#111827' }}>
                  {m.label}
                  {m.href === '/payment/entry' && cancels > 0 && (
                    <span style={{ marginLeft: 8, background: '#dc2626', color: 'white', borderRadius: 9999, padding: '1px 8px', fontSize: '0.7rem', fontWeight: 700 }}>⚠ 취소 {cancels}건</span>
                  )}
                </div>
                <div style={{ fontSize: '0.75rem', color: '#9ca3af', marginTop: '2px' }}>{m.sub}</div>
              </div>
              <div style={{ color: '#d1d5db' }}>›</div>
            </div>
          </Link>
        ))}

        <div style={{ marginTop: '1rem', textAlign: 'center' }}><LogoutButton role="payment" /></div>
      </div>
    </div>
  )
}

