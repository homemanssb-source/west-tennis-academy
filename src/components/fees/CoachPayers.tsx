'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

interface Data { year: number; month: number; coach_name: string; payers: { name: string; amount: number }[] }
const won = (n: number) => n.toLocaleString('ko-KR')

/** 강사 본인의 월별 결제자 목록 (보기 전용) */
export default function CoachPayers() {
  const now = new Date()
  const [ym, setYm] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 })
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    fetch(`/api/coach/payers?year=${ym.year}&month=${ym.month}`)
      .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d?.error ?? '불러오지 못했습니다'); return d as Data })
      .then(d => { if (alive) { setError(''); setData(d) } })
      .catch(e => { if (alive) { setData(null); setError((e as Error).message) } })
    return () => { alive = false }
  }, [ym])

  const move = (delta: number) => {
    const d = new Date(ym.year, ym.month - 1 + delta, 1)
    setData(null)
    setYm({ year: d.getFullYear(), month: d.getMonth() + 1 })
  }
  const shown = data && data.year === ym.year && data.month === ym.month ? data : null
  const total = (shown?.payers ?? []).reduce((a, p) => a + p.amount, 0)
  const btn = { border: '1.5px solid #e5e7eb', background: 'white', borderRadius: '0.625rem', padding: '0.3rem 0.75rem', fontSize: '1rem', cursor: 'pointer' } as const

  return (
    <div style={{ background: '#f9fafb', minHeight: '100vh', color: '#111827' }}>
      <div style={{ background: 'white', borderBottom: '1.5px solid #f3f4f6', padding: '0.875rem 1.25rem', display: 'flex', alignItems: 'center', gap: '0.875rem' }}>
        <Link href="/coach" style={{ color: '#9ca3af', textDecoration: 'none', fontSize: '1.4rem', lineHeight: 1 }}>‹</Link>
        <h1 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0 }}>결제자 목록</h1>
      </div>
      <div style={{ maxWidth: 560, margin: '0 auto', padding: '1rem 1.25rem 3rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.75rem', marginBottom: '0.75rem' }}>
          <button style={btn} onClick={() => move(-1)}>‹</button>
          <b>{ym.year}년 {ym.month}월</b>
          <button style={btn} onClick={() => move(1)}>›</button>
        </div>
        {error && <div style={{ background: '#fef2f2', border: '1.5px solid #fecaca', color: '#b91c1c', borderRadius: '0.75rem', padding: '0.875rem 1rem', fontSize: '0.85rem', fontWeight: 700 }}>{error}</div>}
        {!shown && !error && <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#9ca3af', fontSize: '0.9rem' }}>불러오는 중...</div>}
        {shown && (
          <div style={{ background: 'white', border: '1.5px solid #f3f4f6', borderRadius: '1rem', overflow: 'hidden' }}>
            <div style={{ padding: '0.875rem 1rem', fontWeight: 700, borderBottom: '1.5px solid #f3f4f6' }}>{shown.coach_name} 강사 - {ym.month}월 결제 내역</div>
            <div style={{ display: 'flex', gap: '1.5rem', padding: '0.75rem 1rem', fontSize: '0.9rem', borderBottom: '1.5px solid #f3f4f6' }}>
              <span>회원수 <b>{shown.payers.length}명</b></span>
              <span>합계 <b>{won(total)}원</b></span>
            </div>
            {shown.payers.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: '#9ca3af', fontSize: '0.9rem' }}>이 달 결제 내역이 없습니다.</div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
                <tbody>
                  {shown.payers.map((p, i) => (
                    <tr key={i} style={{ borderBottom: '1px solid #f3f4f6' }}>
                      <td style={{ padding: '0.55rem 0.5rem 0.55rem 1rem', color: '#9ca3af', width: 36 }}>{i + 1}</td>
                      <td style={{ padding: '0.55rem 0.5rem', fontWeight: 600 }}>{p.name}</td>
                      <td style={{ padding: '0.55rem 1rem 0.55rem 0.5rem', textAlign: 'right' }}>{won(p.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
        <p style={{ fontSize: '0.78rem', color: '#9ca3af', marginTop: '0.75rem' }}>보기 전용입니다. 금액이 다르면 운영자에게 알려 주세요.</p>
      </div>
    </div>
  )
}
