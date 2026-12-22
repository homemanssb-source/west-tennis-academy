import { notFound } from 'next/navigation'
import { validKioskKey } from '@/lib/kiosk'
import KioskApp from '@/components/attendance/KioskApp'

// 태블릿 셀프 출석 화면 — 로그인 없이, 주소의 열쇠가 맞을 때만 열린다
export default async function KioskPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  if (!validKioskKey(key)) notFound()
  return <KioskApp accessKey={key} />
}
