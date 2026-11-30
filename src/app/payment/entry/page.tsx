import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import EntryApp from '@/components/fees/EntryApp'

// 결제 입력 — 강사·회원을 검색해 금액과 영수증을 넣는다. 합계나 다른 회원 금액은 보이지 않는다.
export default async function EntryPage() {
  const session = await getSession()
  if (!session || !['owner', 'payment'].includes(session.role)) redirect('/auth/payment')
  return <EntryApp home={session.role === 'owner' ? '/owner' : '/payment'} />
}
