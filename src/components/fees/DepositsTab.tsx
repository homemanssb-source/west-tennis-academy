'use client'

import { useEffect, useState } from 'react'
import { FeeCoach, FeeDeposit, MONTHS, won } from '@/lib/feeCalc'
import { api } from './FeeApp'

const status = (d: FeeDeposit) => {
  if (d.deducted_amount === null) return { label: '⏳ 대기', color: '#92400e' }
  const left = d.amount - d.deducted_amount
  if (left <= 0) return { label: '✓ 완료', color: '#15803d' }
  return left < d.amount ? { label: '🔄 진행중', color: '#1d4ed8' } : { label: '⏳ 대기', color: '#92400e' }
}

export default function DepositsTab({ year, coaches }: { year: number; coaches: FeeCoach[] }) {
  const [rows, setRows] = useState<FeeDeposit[] | null>(null)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('100000')
  const [coach, setCoach] = useState('')
  const today = new Date().toISOString().slice(0, 10)

  useEffect(() => {
    api('/api/fees/deposits?year=' + year, 'GET').then(setRows).catch(e => setError(e.message))
  }, [year])

  if (error) return <div className="fee-error">{error}</div>
  if (!rows) return <div className="fee-empty">불러오는 중...</div>

  const patch = async (id: string, change: Partial<FeeDeposit>) => {
    setRows(prev => prev && prev.map(r => (r.id === id ? { ...r, ...change } : r)))
    try {
      const saved = await api('/api/fees/deposits', 'PATCH', { id, ...change })
      setRows(prev => prev && prev.map(r => (r.id === id ? saved : r)))
    } catch (e) { alert((e as Error).message) }
  }

  const add = async () => {
    if (!name.trim()) return
    try {
      const saved = await api('/api/fees/deposits', 'POST', {
        year, member_name: name, amount: Number(amount.replace(/,/g, '')) || 0, paid_on: today, coach_name: coach || null,
      })
      setRows(prev => [...(prev ?? []), saved])
      setName('')
    } catch (e) { alert((e as Error).message) }
  }

  const remove = async (d: FeeDeposit) => {
    if (!confirm(`"${d.member_name}" 예약금 기록을 삭제할까요? 되돌릴 수 없습니다.`)) return
    try {
      await api('/api/fees/deposits?id=' + d.id, 'DELETE')
      setRows(prev => prev && prev.filter(r => r.id !== d.id))
    } catch (e) { alert((e as Error).message) }
  }

  const total = rows.reduce((a, r) => a + r.amount, 0)
  const used = rows.reduce((a, r) => a + (r.deducted_amount ?? 0), 0)
  const coachNames = Array.from(new Set([...coaches.filter(c => c.is_active).map(c => c.name), ...rows.map(r => r.coach_name).filter(Boolean) as string[]]))
  const cell = { width: '100%', border: 0, background: 'transparent', font: 'inherit', textAlign: 'inherit' as const, padding: 0 }

  return (
    <div>
      <div className="fee-stats">
        <div className="fee-stat"><b>{rows.length}명</b><span>예약 인원</span></div>
        <div className="fee-stat"><b>{won(total)}</b><span>예약금 합계</span></div>
        <div className="fee-stat"><b>{won(used)}</b><span>차감 합계</span></div>
        <div className="fee-stat"><b>{won(total - used)}</b><span>잔액</span></div>
      </div>

      <div className="fee-bar no-print">
        <input className="fee-input" placeholder="회원명" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add() }} />
        <input className="fee-input" style={{ width: 110, textAlign: 'right' }} inputMode="numeric" placeholder="예약금액" value={amount} onChange={e => setAmount(e.target.value)} />
        <select className="fee-select" value={coach} onChange={e => setCoach(e.target.value)}>
          <option value="">희망강사 없음</option>
          {coachNames.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        <button className="fee-btn primary" disabled={!name.trim()} onClick={add}>+ 예약금 추가</button>
      </div>

      <div className="fee-card">
        <h2>🏖️ {year}년 방학 예약금</h2>
        <div className="fee-scroll">
          <table className="fee-table">
            <thead>
              <tr><th style={{ width: 36 }}>No.</th><th className="stick">회원명</th><th>예약금액</th><th>납부일</th><th>희망강사</th><th>차감월</th><th>차감금액</th><th>잔액</th><th>상태</th><th>메모</th><th>입력자</th><th className="no-print" style={{ width: 28 }} /></tr>
            </thead>
            <tbody>
              {rows.map((d, i) => {
                const st = status(d)
                return (
                  <tr key={d.id}>
                    <td className="c" style={{ color: '#9ca3af' }}>{i + 1}</td>
                    <td className="stick">
                      <input style={cell} defaultValue={d.member_name}
                        onBlur={e => { const v = e.target.value.trim(); if (v && v !== d.member_name) patch(d.id, { member_name: v }); else e.target.value = d.member_name }} />
                    </td>
                    <td>
                      <input style={cell} inputMode="numeric" key={d.amount} defaultValue={won(d.amount)}
                        onBlur={e => { const v = Number(e.target.value.replace(/[,\s]/g, '')); if (Number.isFinite(v) && v !== d.amount) patch(d.id, { amount: v }) }} />
                    </td>
                    <td className="c">
                      <input type="date" style={cell} value={d.paid_on ?? ''} onChange={e => patch(d.id, { paid_on: e.target.value || null })} />
                    </td>
                    <td className="c">
                      <select style={cell} value={d.coach_name ?? ''} onChange={e => patch(d.id, { coach_name: e.target.value || null })}>
                        <option value="">-</option>
                        {coachNames.map(n => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </td>
                    <td className="c">
                      <select style={cell} value={d.deduct_month ?? ''} onChange={e => patch(d.id, { deduct_month: e.target.value ? Number(e.target.value) : null })}>
                        <option value="">-</option>
                        {MONTHS.map(m => <option key={m} value={m}>{m}월</option>)}
                      </select>
                    </td>
                    <td>
                      <input style={cell} inputMode="numeric" key={String(d.deducted_amount)} placeholder="-"
                        defaultValue={d.deducted_amount === null ? '' : won(d.deducted_amount)}
                        onBlur={e => {
                          const t = e.target.value.replace(/[,\s]/g, '')
                          const v = t === '' ? null : Number(t)
                          if (v !== null && !Number.isFinite(v)) return
                          if (v !== d.deducted_amount) patch(d.id, { deducted_amount: v })
                        }} />
                    </td>
                    <td>{won(d.amount - (d.deducted_amount ?? 0))}</td>
                    <td className="c" style={{ color: st.color, fontWeight: 700 }}>{st.label}</td>
                    <td className="l" style={{ whiteSpace: 'normal', minWidth: '8rem', maxWidth: '16rem' }}>{d.memo ?? ''}</td>
                    <td className="c">{d.created_by_name ?? ''}</td>
                    <td className="no-print c"><button className="fee-del" title="삭제" onClick={() => remove(d)}>×</button></td>
                  </tr>
                )
              })}
              {rows.length === 0 && <tr><td colSpan={12} className="c" style={{ padding: '2rem', color: '#9ca3af' }}>예약금 기록이 없습니다.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="fee-card" style={{ maxWidth: 760 }}>
        <h2>📊 강사별 예약금 종합</h2>
        <div className="fee-scroll">
          <table className="fee-table">
            <thead><tr><th className="stick">강사명</th><th>예약 인원</th><th>예약금 합계</th><th>차감 인원</th><th>차감금 합계</th><th>잔액</th></tr></thead>
            <tbody>
              {[...coachNames, ''].map(n => {
                const mine = rows.filter(r => (r.coach_name ?? '') === n)
                if (n === '' && mine.length === 0) return null
                const a = mine.reduce((s, r) => s + r.amount, 0), u = mine.reduce((s, r) => s + (r.deducted_amount ?? 0), 0)
                return (
                  <tr key={n || '-'}>
                    <td className="stick">{n || '미지정'}</td>
                    <td>{mine.length}명</td><td>{won(a)}</td>
                    <td>{mine.filter(r => (r.deducted_amount ?? 0) > 0).length}명</td>
                    <td>{won(u)}</td><td>{won(a - u)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
