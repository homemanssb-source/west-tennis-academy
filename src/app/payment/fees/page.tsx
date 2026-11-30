import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import FeeApp from '@/components/fees/FeeApp'

// 강사료 장부 — 대표(owner)와 결제 담당자(payment)만 접근
export default async function FeesPage() {
  const session = await getSession()
  if (!session || !['owner', 'payment'].includes(session.role)) redirect('/auth/payment')
  const isOwner = session.role === 'owner'
  return <FeeApp home={isOwner ? '/owner' : '/payment'} isOwner={isOwner} />
}
