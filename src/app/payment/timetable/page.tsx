import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import TimetableApp from '@/components/timetable/TimetableApp'

// 고정 주간 시간표 — 대표(owner)와 결제 담당자(payment)만 접근
export default async function TimetablePage() {
  const session = await getSession()
  if (!session || !['owner', 'payment'].includes(session.role)) redirect('/auth/payment')
  const isOwner = session.role === 'owner'
  // 결제담당은 시간표와 결제 여부를 보기만 한다. 수업 넣고 빼기는 대표만.
  return <TimetableApp home={isOwner ? '/owner' : '/payment'} canEdit={isOwner} />
}
