'use client'

import { useEffect, useState } from 'react'
import { METHOD_LABEL, MONTHS, PayMethod, won } from '@/lib/feeCalc'
import { api } from './FeeApp'
import ReceiptViewer from './ReceiptViewer'
import EntryEditor from './EntryEditor'

interface Row {
  id: string; amount: number; method: PayMethod; has_receipt: boolean; receipt_count: number; memo: string | null; lessons: number | null
  created_by_name: string | null; created_at: string; member_name: string; coach_name: string
}

interface Audit {
  id: string; at: string; actor_name: string | null; action: string; member_name: string | null; coach_name: string | null
  year: number | null; month: number | null; before_value: string | null; after_value: string | null
}
const ACTION: Record<string, string> = { cell: '장부 칸 수정', entry_cancel: '입력 취소', entry_edit: '입력 수정', member_delete: '회원 삭제', member_rename: '이름 변경' }

/** 대표용: 결제담당이 입력한 결제 기록과 영수증 확인 */
export default function EntriesTab({ year, defaultMonth, reload }: { year: number; defaultMonth: number; reload: () => void }) {
  const [month, setMonth] = useState(defaultMonth)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [audit, setAudit] = useState<Audit[]>([])

  useEffect(() => {
    let alive = true
    api(`/api/fees/entries?year=${year}&month=${month}`, 'GET')
      .then(d => { if (alive) { setRows(d); setError('') } })
      .then(() => api(`/api/fees/entries?audit=1&year=${year}&month=${month}`, 'GET'))
      .then(d => { if (alive && Array.isArray(d)) setAudit(d) })
      .catch(e => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [year, month, tick])

  const [viewing, setViewing] = useState<Row | null>(null)
  const [editing, setEditing] = useState<Row | null>(null)
  const [q, setQ] = useState('')

  const cancel = async (r: Row) => {
    if (!confirm(`${r.member_name} ${won(r.amount)}원 입력을 취소할까요?\n장부 금액에서 빠지고 영수증도 삭제됩니다.`)) return
    try {
      await api('/api/fees/entry?id=' + r.id, 'DELETE')
      setTick(t => t + 1)
      reload()
    } catch (e) { alert((e as Error).message) }
  }

  const key = q.replace(/\s+/g, '')
  const shown = (rows ?? []).filter(r => !key
    || [r.member_name, r.coach_name, r.memo ?? '', r.created_by_name ?? ''].some(t => t.replace(/\s+/g, '').includes(key)))
  const total = (rows ?? []).reduce((a, r) => a + r.amount, 0)
  const byMethod = (m: PayMethod) => { const l = (rows ?? []).filter(r => r.method === m); return `${l.length}건 · ${won(l.reduce((a, r) => a + r.amount, 0))}` }

  return (
    <div>
      {viewing && <ReceiptViewer entryId={viewing.id} title={`${viewing.member_name} · ${won(viewing.amount)}원`} onClose={() => setViewing(null)} />}
      {editing && (
        <EntryEditor entry={editing} title={`${editing.member_name} · ${month}월분`} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); setTick(t => t + 1); reload() }} />
      )}
      <div className="fee-bar">
        <select className="fee-select" value={month} onChange={e => { setRows(null); setMonth(Number(e.target.value)) }}>
          {MONTHS.map(m => <option key={m} value={m}>{m}월분</option>)}
        </select>
        <input className="fee-input" style={{ width: 220 }} placeholder="회원·강사·메모·입력자 검색" value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {error && <div className="fee-error">{error}</div>}
      {!rows && !error && <div className="fee-empty">불러오는 중...</div>}
      {rows && (
        <>
          {audit.some(a => a.action === 'entry_cancel') && (
            <div className="fee-error" style={{ fontWeight: 400 }}>
              <b>⚠ {month}월분 결제 입력 취소 {audit.filter(a => a.action === 'entry_cancel').length}건</b>
              {audit.filter(a => a.action === 'entry_cancel').map(a => (
                <div key={a.id} style={{ marginTop: 4 }}>
                  {new Date(a.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  {' · '}{a.coach_name} <b>{a.member_name}</b> {(a.before_value ?? '').replace(' 입력', '')}원 → {a.after_value}
                  {' · '}취소한 사람: <b>{a.actor_name ?? '-'}</b>
                </div>
              ))}
            </div>
          )}
          <div className="fee-stats">
            <div className="fee-stat"><b>{rows.length}건</b><span>입력 건수</span></div>
            <div className="fee-stat"><b>{won(total)}</b><span>입력 합계</span></div>
            <div className="fee-stat"><b>{byMethod('card')}</b><span>카드</span></div>
            <div className="fee-stat"><b>{byMethod('cash')}</b><span>현금</span></div>
            <div className="fee-stat"><b>{byMethod('transfer')}</b><span>계좌</span></div>
          </div>
          <div className="fee-card">
            <h2>🧾 {year}년 {month}월분 결제 입력 내역</h2>
            <div className="fee-scroll">
              <table className="fee-table">
                <thead><tr><th>입력일시</th><th>강사</th><th className="stick">회원</th><th>금액</th><th>횟수</th><th>방법</th><th>영수증</th><th>메모</th><th>입력자</th><th className="no-print" /></tr></thead>
                <tbody>
                  {shown.map(r => (
                    <tr key={r.id}>
                      <td className="c">{new Date(r.created_at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                      <td className="c">{r.coach_name}</td>
                      <td className="stick">{r.member_name}</td>
                      <td style={{ fontWeight: 700 }}>{won(r.amount)}</td>
                      <td className="c">{r.lessons != null ? `${r.lessons}회` : ''}</td>
                      <td className="c" style={{ color: r.method === 'cash' ? '#92400e' : r.method === 'transfer' ? '#5b21b6' : '#1e40af', fontWeight: 700 }}>{METHOD_LABEL[r.method] ?? r.method}</td>
                      <td className="c">{r.has_receipt ? <button className="fee-btn" onClick={() => setViewing(r)}>{r.receipt_count > 1 ? `보기 (${r.receipt_count}장)` : '보기'}</button> : <span className="fee-zero">없음</span>}</td>
                      <td className="l" style={{ whiteSpace: 'normal', minWidth: '8rem', maxWidth: '18rem' }}>{r.memo ?? ''}</td>
                      <td className="c">{r.created_by_name ?? ''}</td>
                      <td className="no-print c" style={{ whiteSpace: 'nowrap' }}><button className="fee-btn" style={{ marginRight: 6 }} onClick={() => setEditing(r)}>수정</button><button className="fee-del" title="입력 취소" onClick={() => cancel(r)}>×</button></td>
                    </tr>
                  ))}
                  {rows.length > 0 && shown.length === 0 && <tr><td colSpan={10} className="c" style={{ padding: '2rem', color: '#9ca3af' }}>검색 결과가 없습니다.</td></tr>}
                  {rows.length === 0 && <tr><td colSpan={10} className="c" style={{ padding: '2rem', color: '#9ca3af' }}>이 달에 입력된 결제가 없습니다.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
          <div className="fee-card">
            <h2>📝 {month}월 장부 변경 기록</h2>
            <div className="fee-scroll">
              <table className="fee-table">
                <thead><tr><th>일시</th><th>한 사람</th><th>내용</th><th>강사</th><th className="stick">회원</th><th>이전</th><th>이후</th></tr></thead>
                <tbody>
                  {audit.map(a => (
                    <tr key={a.id}>
                      <td className="c">{new Date(a.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                      <td className="c">{a.actor_name ?? ''}</td>
                      <td className="c">{ACTION[a.action] ?? a.action}</td>
                      <td className="c">{a.coach_name ?? ''}</td>
                      <td className="stick">{a.member_name ?? ''}</td>
                      <td>{a.before_value ?? ''}</td>
                      <td style={{ fontWeight: 700 }}>{a.after_value ?? ''}</td>
                    </tr>
                  ))}
                  {audit.length === 0 && <tr><td colSpan={7} className="c" style={{ padding: '1.5rem', color: '#9ca3af' }}>변경 기록이 없습니다.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
          <p className="fee-hint">위 표는 결제 입력 화면에서 넣은 기록이고, 아래 표는 장부 표·간단 입력으로 칸을 고치거나 입력을 수정·취소한 기록입니다. 기록은 이 기능이 생긴 뒤의 변경부터 남습니다.</p>
        </>
      )}
    </div>
  )
}
