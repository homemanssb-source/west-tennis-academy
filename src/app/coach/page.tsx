import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import Link from 'next/link'
import LogoutButton from '@/components/LogoutButton'

export default async function CoachHomePage() {
  const session = await getSession()
  if (!session || session.role !== 'coach') redirect('/auth/coach')

  const menus = [
    { emoji: '🗓️', label: '내 주간 시간표', sub: '내 수업 시간표 · 회원 결제 여부', href: '/coach/timetable' },
    { emoji: '✅', label: '수업 기록', sub: '개인·그룹 수업 체크 · 보강 · 월별 기록', href: '/coach/attendance' },
    { emoji: '📋', label: '결제자 목록', sub: '이번 달 결제한 내 회원과 금액', href: '/coach/payers' },
    { emoji: '🔑', label: 'PIN 변경', sub: '내 로그인 PIN 바꾸기', href: '/coach/pin-change' },
  ]

  return (
    <div style={{ background: '#f9fafb', minHeight: '100vh' }}>
      <div style={{ background: '#166534', padding: '2rem 1.5rem 1.5rem' }}>
        <div style={{ maxWidth: '900px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontFamily: 'Oswald, sans-serif', fontSize: '1.75rem', fontWeight: 700, color: 'white' }}>WTA</div>
            <div style={{ color: 'rgba(255,255,255,.7)', fontSize: '0.8rem' }}>강사 화면</div>
          </div>
          <div style={{ color: 'white', fontWeight: 700, fontSize: '0.9rem' }}>🎾 {session.name}</div>
        </div>
      </div>

      <div style={{ maxWidth: '900px', margin: '0 auto', padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {menus.map(m => (
          <Link key={m.href} href={m.href} style={{ textDecoration: 'none' }}>
            <div style={{ background: 'white', border: '1.5px solid #f3f4f6', borderRadius: '1rem', padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.875rem', boxShadow: '0 1px 3px rgba(0,0,0,.05)' }}>
              <div style={{ fontSize: '1.75rem' }}>{m.emoji}</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#111827' }}>{m.label}</div>
                <div style={{ fontSize: '0.75rem', color: '#9ca3af', marginTop: '2px' }}>{m.sub}</div>
              </div>
              <div style={{ color: '#d1d5db' }}>›</div>
            </div>
          </Link>
        ))}
        <div style={{ marginTop: '1rem', textAlign: 'center' }}><LogoutButton role="coach" /></div>
      </div>
    </div>
  )
}
