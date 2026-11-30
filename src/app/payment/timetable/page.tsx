import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import TimetableApp from '@/components/timetable/TimetableApp'

// 고정 주간 시간표 — 대표(owner)와 결제 담당자(payment)만 접근
export default async function TimetablePage() {
  const session = await getSession()
  if (!session || !['owner', 'payment'].includes(session.role)) redirect('/auth/payment')
  return <TimetableApp home={session.role === 'owner' ? '/owner' : '/payment'} />
}
