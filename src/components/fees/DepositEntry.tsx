'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

interface Coach { id: string; name: string }
interface Deposit {
  id: string; member_name: string; amount: number; paid_on: string | null; coach_name: string | null
  deducted_amount: number | null; memo: string | null; created_by_name: string | null; can_delete: boolean
}

const won = (n: number) => n.toLocaleString('ko-KR')
async function json(res: Response) {
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error ?? '요청에 실패했습니다')
  return data
}

/** 예약금 입력 (대표·결제담당). 합계는 보여주지 않고, 중복 확인을 위한 목록만 보여준다. */
export default function DepositEntry({ home }: { home: string }) {
  const now = new Date()
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  const [year, setYear] = useState(now.getFullYear())
  const [coaches, setCoaches] = useState<Coach[]>([])
  const [rows, setRows] = useState<Deposit[] | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)

  const [name, setName] = useState('')
  const [amount, setAmount] = useState('100000')
  const [paidOn, setPaidOn] = useState(today)
  const [coach, setCoach] = useState('')
  const [memo, setMemo] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [q, setQ] = useState('')

  useEffect(() => {
    fetch('/api/fees/entry').then(json).then(d => setCoaches(d.coaches)).catch(() => {})
  }, [])
  useEffect(() => {
    let alive = true
    fetch('/api/fees/deposits?year=' + year).then(json)
      .then(d => { if (alive) { setRows(d); setError('') } })
      .catch(e => { if (alive) setError((e as Error).message) })
    return () => { alive = false }
  }, [year, tick])

  const value = Number(amount.replace(/[,\s원]/g, ''))
  const amountOk = /^\d+$/.test(amount.replace(/[,\s원]/g, '')) && value > 0
  const canSave = name.trim() !== '' && amountOk && !saving
  const dup = name.trim() ? (rows ?? []).filter(r => r.member_name.replace(/\s/g, '') === name.replace(/\s/g, '')) : []

  const save = async () => {
    if (!canSave) return
    setSaving(true); setNotice('')
    try {
      await fetch('/api/fees/deposits', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year, member_name: name.trim(), amount: value, paid_on: paidOn || null, coach_name: coach || null, memo }),
      }).then(json)
      setNotice(`${name.trim()} 예약금 ${won(value)}원 입력 완료`)
      setName(''); setMemo('')
      setTick(t => t + 1)
    } catch (e) { alert((e as Error).message) }
    setSaving(false)
  }

  const remove = async (d: Deposit) => {
    if (!confirm(`"${d.member_name}" 예약금 ${won(d.amount)}원 입력을 삭제할까요?`)) return
    try {
      await fetch('/api/fees/deposits?id=' + d.id, { method: 'DELETE' }).then(json)
      setTick(t => t + 1)
    } catch (e) { alert((e as Error).message) }
  }

  const key = q.replace(/\s/g, '')
  const shown = (rows ?? []).filter(r => !key || r.member_name.replace(/\s/g, '').includes(key)).slice().reverse()

  return (
    <div className="dp-wrap">
      <style>{CSS}</style>
      <div className="dp-top">
        <Link href={home} className="dp-back">‹</Link>
        <h1>예약금 입력</h1>
        <div className="dp-year">
          <button onClick={() => { setRows(null); setYear(y => y - 1) }}>‹</button>
          <span>{year}년</span>
          <button onClick={() => { setRows(null); setYear(y => y + 1) }}>›</button>
        </div>
      </div>

      <div className="dp-body">
        {error && <div className="dp-error">{error}</div>}

        <section className="dp-card">
          <h2>예약금 넣기</h2>
          <label className="dp-label">회원명</label>
          <input className="dp-input" placeholder="회원 이름" value={name} onChange={e => { setName(e.target.value); setNotice('') }} />
          {dup.length > 0 && (
            <div className="dp-warn">이 이름으로 이미 {dup.length}건 입력돼 있습니다 ({dup.map(d => `${d.paid_on ?? '날짜 없음'} ${won(d.amount)}원`).join(', ')})</div>
          )}

          <div className="dp-two">
            <div>
              <label className="dp-label">예약금액</label>
              <input className="dp-input" inputMode="numeric" style={{ textAlign: 'right', fontWeight: 700 }} value={amount} onChange={e => setAmount(e.target.value)} />
            </div>
            <div>
              <label className="dp-label">납부일</label>
              <input className="dp-input" type="date" value={paidOn} onChange={e => setPaidOn(e.target.value)} />
            </div>
          </div>

          <label className="dp-label">희망 강사 <span className="dp-muted">(선택)</span></label>
          <select className="dp-input" value={coach} onChange={e => setCoach(e.target.value)}>
            <option value="">정하지 않음</option>
            {coaches.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
          </select>

          <label className="dp-label">메모 <span className="dp-muted">(선택)</span></label>
          <textarea className="dp-input" rows={2} maxLength={200} placeholder="예: 겨울방학 주 2회 희망, 입금자명"
            value={memo} onChange={e => setMemo(e.target.value)} style={{ resize: 'vertical', fontFamily: 'inherit' }} />

          <button className="dp-save" disabled={!canSave} onClick={save}>
            {saving ? '저장 중...' : !name.trim() ? '회원명을 입력하세요' : !amountOk ? '금액을 입력하세요' : '예약금 입력하기'}
          </button>
          {notice && <div className="dp-notice">✓ {notice}</div>}
        </section>

        <section className="dp-card">
          <h2>{year}년 예약금 목록 <span className="dp-muted">{rows ? `${rows.length}건` : ''}</span></h2>
          <input className="dp-input" placeholder="이름으로 찾기" value={q} onChange={e => setQ(e.target.value)} />
          {!rows && !error && <div className="dp-muted" style={{ padding: '1rem 0' }}>불러오는 중...</div>}
          {rows && shown.length === 0 && <div className="dp-muted" style={{ padding: '1rem 0' }}>{key ? '찾는 이름이 없습니다' : '입력된 예약금이 없습니다'}</div>}
          {shown.map(d => (
            <div key={d.id} className="dp-row">
              <div className="dp-main">
                <b>{d.member_name}</b>
                <span>{won(d.amount)}원</span>
                <span className={'dp-tag' + (d.deducted_amount !== null ? ' done' : '')}>{d.deducted_amount !== null ? '차감됨' : '대기'}</span>
                {d.can_delete && d.deducted_amount === null && <button className="dp-x" onClick={() => remove(d)}>삭제</button>}
              </div>
              <div className="dp-sub">
                {[d.paid_on, d.coach_name && d.coach_name + ' 강사', d.created_by_name && '입력: ' + d.created_by_name].filter(Boolean).join(' · ')}
              </div>
              {d.memo && <div className="dp-memo">{d.memo}</div>}
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}

const CSS = `
.dp-wrap { background: #f9fafb; min-height: 100vh; color: #111827; }
.dp-top { background: white; border-bottom: 1.5px solid #f3f4f6; padding: 0.875rem 1.25rem; display: flex; align-items: center; gap: 0.875rem; position: sticky; top: 0; z-index: 20; }
.dp-top h1 { font-size: 1.15rem; font-weight: 700; margin: 0; }
.dp-back { color: #9ca3af; text-decoration: none; font-size: 1.4rem; line-height: 1; }
.dp-year { margin-left: auto; display: flex; align-items: center; gap: 0.5rem; font-weight: 700; font-size: 0.9rem; }
.dp-year button { padding: 0.3rem 0.7rem; border: 1.5px solid #e5e7eb; border-radius: 0.625rem; background: white; cursor: pointer; }
.dp-body { max-width: 560px; margin: 0 auto; padding: 1rem 1rem 4rem; display: flex; flex-direction: column; gap: 0.75rem; }
.dp-card { background: white; border: 1.5px solid #f3f4f6; border-radius: 1rem; padding: 1rem; }
.dp-card h2 { font-size: 0.95rem; font-weight: 700; margin: 0 0 0.625rem; }
.dp-muted { color: #9ca3af; font-size: 0.8rem; font-weight: 400; }
.dp-label { display: block; font-size: 0.78rem; font-weight: 700; color: #6b7280; margin: 0.75rem 0 0.375rem; }
.dp-input { width: 100%; box-sizing: border-box; padding: 0.625rem 0.75rem; border: 1.5px solid #e5e7eb; border-radius: 0.75rem; font-size: 0.95rem; background: white; color: #111827; }
.dp-two { display: grid; grid-template-columns: 1fr 1fr; gap: 0.625rem; }
.dp-warn { margin-top: 0.375rem; background: #fffbeb; border: 1.5px solid #fde68a; color: #92400e; border-radius: 0.625rem; padding: 0.5rem 0.75rem; font-size: 0.8rem; }
.dp-save { width: 100%; margin-top: 1rem; padding: 0.875rem; border: 0; border-radius: 0.75rem; background: #16A34A; color: white; font-size: 1rem; font-weight: 700; cursor: pointer; }
.dp-save:disabled { background: #d1d5db; cursor: default; }
.dp-notice { margin-top: 0.625rem; color: #166534; font-size: 0.875rem; font-weight: 700; }
.dp-error { background: #fef2f2; border: 1.5px solid #fecaca; color: #b91c1c; border-radius: 0.75rem; padding: 0.75rem 1rem; font-size: 0.85rem; font-weight: 700; }
.dp-row { padding: 0.625rem 0; border-bottom: 1px solid #f3f4f6; }
.dp-row:last-child { border-bottom: 0; }
.dp-main { display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; }
.dp-tag { font-size: 0.7rem; font-weight: 700; padding: 1px 8px; border-radius: 9999px; background: #fef3c7; color: #92400e; }
.dp-tag.done { background: #dcfce7; color: #166534; }
.dp-x { margin-left: auto; border: 1px solid #fecaca; background: white; color: #b91c1c; border-radius: 0.5rem; font-size: 0.75rem; padding: 2px 8px; cursor: pointer; }
.dp-sub { color: #9ca3af; font-size: 0.78rem; margin-top: 2px; }
.dp-memo { color: #4b5563; font-size: 0.82rem; margin-top: 3px; white-space: pre-wrap; }
`
