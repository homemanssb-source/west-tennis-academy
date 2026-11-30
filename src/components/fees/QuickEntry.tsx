'use client'

import { useState } from 'react'
import { Ledger, MONTHS, MARK_LABEL, won } from '@/lib/feeCalc'
import { normName } from '@/lib/feeNames'

/**
 * 장부 간단 입력: 이름을 검색해 고르고, 월과 금액만 넣으면 그 칸에 들어간다.
 * 강사 탭을 찾아가 칸을 누르지 않아도 되도록 모든 강사의 회원을 한 번에 검색한다.
 */
export default function QuickEntry({ ledger, defaultMonth, onSave, onShow }: {
  ledger: Ledger
  defaultMonth: number
  onSave: (memberId: string, month: number, text: string) => boolean
  onShow: (coachId: string) => void
}) {
  const [q, setQ] = useState('')
  const [memberId, setMemberId] = useState('')
  const [month, setMonth] = useState(defaultMonth)
  const [amount, setAmount] = useState('')
  const [done, setDone] = useState('')

  const coachName = (id: string) => {
    const c = ledger.coaches.find(x => x.id === id)
    return c ? c.name + (c.is_active ? '' : ' (그만둠)') : ''
  }
  const key = normName(q)
  const hits = key && !memberId
    ? ledger.members.filter(m => normName(m.name).includes(key)).slice(0, 12)
    : []
  const member = ledger.members.find(m => m.id === memberId)
  const cell = member ? ledger.payments.find(p => p.member_id === member.id && p.month === month) : undefined
  const current = !cell ? '빈칸' : cell.mark ? MARK_LABEL[cell.mark] : won(cell.amount) + '원'

  const pick = (id: string) => {
    const m = ledger.members.find(x => x.id === id)
    if (!m) return
    setMemberId(id); setQ(m.name); setDone(''); onShow(m.coach_id)
  }
  const clear = () => { setMemberId(''); setQ(''); setAmount('') }
  const save = () => {
    if (!member || amount.trim() === '') return
    if (!onSave(member.id, month, amount)) return
    setDone(`${member.name} ${month}월 → ${amount.trim()} 입력`)
    clear()
  }

  return (
    <div className="fee-quick no-print">
      <b>간단 입력</b>
      <div className="fee-quick-search">
        <input className="fee-input" placeholder="회원 이름 검색" value={q}
          onChange={e => { setQ(e.target.value); setMemberId(''); setDone('') }}
          onKeyDown={e => { if (e.key === 'Enter' && hits.length > 0) pick(hits[0].id) }} />
        {hits.length > 0 && (
          <div className="fee-quick-list">
            {hits.map(m => (
              <button key={m.id} onClick={() => pick(m.id)}>
                {m.name} <span>{coachName(m.coach_id)}</span>
              </button>
            ))}
          </div>
        )}
        {key && !memberId && hits.length === 0 && <div className="fee-quick-list"><span className="none">장부에 없는 이름입니다</span></div>}
      </div>
      {member && (
        <>
          <span className="fee-quick-who">{coachName(member.coach_id)} 강사</span>
          <select className="fee-select" value={month} onChange={e => setMonth(Number(e.target.value))}>
            {MONTHS.map(m => <option key={m} value={m}>{m}월</option>)}
          </select>
          <input className="fee-input" style={{ width: 130, textAlign: 'right' }} autoFocus inputMode="numeric" placeholder="금액" value={amount}
            onChange={e => setAmount(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') save() }} />
          <button className="fee-btn primary" disabled={amount.trim() === ''} onClick={save}>입력</button>
          <button className="fee-btn" onClick={clear}>취소</button>
          <span className="fee-quick-cur">현재 {month}월: <b>{current}</b> (입력하면 이 값으로 바뀝니다)</span>
        </>
      )}
      {done && <span className="fee-quick-done">✓ {done}</span>}
    </div>
  )
}
