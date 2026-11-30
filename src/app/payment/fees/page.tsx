import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import FeeApp from '@/components/fees/FeeApp'

// 강사료 장부 — 금액·합계·정산이 모두 보이므로 대표(owner)만 접근. 결제담당은 /payment/entry 를 쓴다.
export default async function FeesPage() {
  const session = await getSession()
  if (!session) redirect('/auth/owner')
  if (session.role !== 'owner') redirect('/payment')
  return <FeeApp home="/owner" isOwner />
}
