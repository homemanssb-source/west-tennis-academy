import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import CoachPayers from '@/components/fees/CoachPayers'

export default async function CoachPayersPage() {
  const session = await getSession()
  if (!session || session.role !== 'coach') redirect('/auth/coach')
  return <CoachPayers />
}
