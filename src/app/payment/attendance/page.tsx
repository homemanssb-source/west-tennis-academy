import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import { kstToday } from '@/lib/attendance'
import AttendanceApp from '@/components/attendance/AttendanceApp'

// 수업 기록(개인 레슨·그룹 수업 출석) — 대표(owner)와 결제 담당자(payment)는 모든 강사의 수업을 체크할 수 있다
export default async function AttendancePage() {
  const session = await getSession()
  if (!session || !['owner', 'payment'].includes(session.role)) redirect('/auth/payment')
  return <AttendanceApp home={session.role === 'owner' ? '/owner' : '/payment'} today={kstToday()} />
}
