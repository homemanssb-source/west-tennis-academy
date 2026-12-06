import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import DepositEntry from '@/components/fees/DepositEntry'

// 예약금 입력 — 대표와 결제담당. 차감 처리와 합계는 대표의 강사료 장부(방학예약금 탭)에서 한다.
export default async function DepositsPage() {
  const session = await getSession()
  if (!session || !['owner', 'payment'].includes(session.role)) redirect('/auth/payment')
  return <DepositEntry home={session.role === 'owner' ? '/owner' : '/payment'} />
}
