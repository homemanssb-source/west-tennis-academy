import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import { kstToday } from '@/lib/attendance'
import AttendanceApp from '@/components/attendance/AttendanceApp'

// 강사 본인 수업 기록(개인 레슨·그룹 수업) — 자기 수업만 체크한다
export default async function CoachAttendancePage() {
  const session = await getSession()
  if (!session || session.role !== 'coach') redirect('/auth/coach')
  return <AttendanceApp home="/coach" today={kstToday()} />
}
