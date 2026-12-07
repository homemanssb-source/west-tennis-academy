import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import TimetableApp from '@/components/timetable/TimetableApp'

// 강사 본인 시간표 — 보기만 한다
export default async function CoachTimetablePage() {
  const session = await getSession()
  if (!session || session.role !== 'coach') redirect('/auth/coach')
  return <TimetableApp home="/coach" canEdit={false} solo />
}
