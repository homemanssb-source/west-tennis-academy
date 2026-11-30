'use client'

import { useEffect, useState } from 'react'
import { MONTHS, won } from '@/lib/feeCalc'
import { api } from './FeeApp'

interface Row {
  id: string; amount: number; method: 'card' | 'cash'; has_receipt: boolean
  created_by_name: string | null; created_at: string; member_name: string; coach_name: string
}

/** 대표용: 결제담당이 입력한 결제 기록과 영수증 확인 */
export default function EntriesTab({ year, defaultMonth, reload }: { year: number; defaultMonth: number; reload: () => void }) {
  const [month, setMonth] = useState(defaultMonth)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    api(`/api/fees/entries?year=${year}&month=${month}`, 'GET')
      .then(d => { if (alive) { setRows(d); setError('') } })
      .catch(e => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [year, month, tick])

  const openReceipt = async (id: string) => {
    // 팝업 차단을 피하려고 창을 먼저 열고 주소를 나중에 넣는다
    const win = window.open('', '_blank')
    try {
      const d = await api('/api/fees/entries?receipt=' + id, 'GET')
      if (win) win.location.href = d.url
    } catch (e) { win?.close(); alert((e as Error).message) }
  }

  const cancel = async (r: Row) => {
    if (!confirm(`${r.member_name} ${won(r.amount)}원 입력을 취소할까요?\n장부 금액에서 빠지고 영수증도 삭제됩니다.`)) return
    try {
      await api('/api/fees/entry?id=' + r.id, 'DELETE')
      setTick(t => t + 1)
      reload()
    } catch (e) { alert((e as Error).message) }
  }

  const total = (rows ?? []).reduce((a, r) => a + r.amount, 0)
  const cash = (rows ?? []).filter(r => r.method === 'cash')

  return (
    <div>
      <div className="fee-bar">
        <select className="fee-select" value={month} onChange={e => { setRows(null); setMonth(Number(e.target.value)) }}>
          {MONTHS.map(m => <option key={m} value={m}>{m}월분</option>)}
        </select>
      </div>
      {error && <div className="fee-error">{error}</div>}
      {!rows && !error && <div className="fee-empty">불러오는 중...</div>}
      {rows && (
        <>
          <div className="fee-stats">
            <div className="fee-stat"><b>{rows.length}건</b><span>입력 건수</span></div>
            <div className="fee-stat"><b>{won(total)}</b><span>입력 합계</span></div>
            <div className="fee-stat"><b>{cash.length}건 · {won(cash.reduce((a, r) => a + r.amount, 0))}</b><span>현금 결제</span></div>
          </div>
          <div className="fee-card">
            <h2>🧾 {year}년 {month}월분 결제 입력 내역</h2>
            <div className="fee-scroll">
              <table className="fee-table">
                <thead><tr><th>입력일시</th><th>강사</th><th className="stick">회원</th><th>금액</th><th>방법</th><th>영수증</th><th>입력자</th><th className="no-print" /></tr></thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.id}>
                      <td className="c">{new Date(r.created_at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                      <td className="c">{r.coach_name}</td>
                      <td className="stick">{r.member_name}</td>
                      <td style={{ fontWeight: 700 }}>{won(r.amount)}</td>
                      <td className="c" style={{ color: r.method === 'cash' ? '#92400e' : '#1e40af', fontWeight: 700 }}>{r.method === 'cash' ? '현금' : '카드·이체'}</td>
                      <td className="c">{r.has_receipt ? <button className="fee-btn" onClick={() => openReceipt(r.id)}>보기</button> : <span className="fee-zero">없음</span>}</td>
                      <td className="c">{r.created_by_name ?? ''}</td>
                      <td className="no-print c"><button className="fee-del" title="입력 취소" onClick={() => cancel(r)}>×</button></td>
                    </tr>
                  ))}
                  {rows.length === 0 && <tr><td colSpan={8} className="c" style={{ padding: '2rem', color: '#9ca3af' }}>이 달에 입력된 결제가 없습니다.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
          <p className="fee-hint">결제 입력 화면에서 넣은 기록만 여기에 나옵니다. 회원결제 표에 직접 입력하거나 엑셀에서 가져온 금액은 기록이 없습니다.</p>
        </>
      )}
    </div>
  )
}
