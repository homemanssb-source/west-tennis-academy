'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { normName } from '@/lib/feeNames'
import { METHOD_LABEL, PayMethod } from '@/lib/feeCalc'
import { cacheGet, cacheSet } from '@/lib/screenCache'
import ReceiptViewer from './ReceiptViewer'
import EntryEditor, { EditableEntry, LESSON_PRESETS, lessonsOf, shrink } from './EntryEditor'

interface Coach { id: string; name: string }
interface Member { id: string; coach_id: string; name: string }
interface Entry { id: string; amount: number; method: PayMethod; has_receipt: boolean; receipt_count: number; memo: string | null; lessons: number | null; created_by_name: string | null; created_at: string; can_delete: boolean }
interface Mine { id: string; amount: number; method: PayMethod; memo: string | null; lessons: number | null; created_at: string; receipt_count: number; member_name: string; coach_name: string; created_by_name: string; is_mine: boolean; can_delete: boolean }
const MAX_RECEIPTS = 5
interface MemberMonth { amount: number; mark: string | null; lessons: number | null; entries: Entry[] }

const won = (n: number) => n.toLocaleString('ko-KR')

async function json(res: Response) {
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error ?? '요청에 실패했습니다')
  return data
}

export default function EntryApp({ home }: { home: string }) {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const cached = cacheGet<{ coaches: Coach[]; members: Member[] }>('entry:list')
  const [coaches, setCoaches] = useState<Coach[]>(cached?.coaches ?? [])
  const [members, setMembers] = useState<Member[]>(cached?.members ?? [])
  const [error, setError] = useState('')
  const [coachQ, setCoachQ] = useState('')
  const [coachId, setCoachId] = useState('')
  const [memberQ, setMemberQ] = useState('')
  const [member, setMember] = useState<Member | null>(null)
  const [info, setInfo] = useState<MemberMonth | null>(null)
  const [infoTick, setInfoTick] = useState(0)

  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PayMethod>('card')
  const needReceipt = method === 'card'
  const [memo, setMemo] = useState('')
  const [lessons, setLessons] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [previews, setPreviews] = useState<string[]>([])
  const [viewing, setViewing] = useState<{ id: string; title: string } | null>(null)
  const [editing, setEditing] = useState<{ entry: EditableEntry; title: string } | null>(null)
  const [showMine, setShowMine] = useState(false)
  const [mine, setMine] = useState<Mine[] | null>(null)
  const [mineTick, setMineTick] = useState(0)
  const [mineQ, setMineQ] = useState('')
  const [cancels, setCancels] = useState<{ id: string; at: string; actor_name: string | null; member_name: string | null; coach_name: string | null; before_value: string | null; after_value: string | null }[]>([])
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    fetch('/api/fees/entry').then(json)
      .then(d => { setCoaches(d.coaches); setMembers(d.members); cacheSet('entry:list', { coaches: d.coaches, members: d.members }) })
      .catch(e => setError(e.message))
  }, [])

  const memberId = member?.id
  useEffect(() => {
    if (!memberId) return
    let alive = true
    fetch(`/api/fees/entry?member_id=${memberId}&year=${year}&month=${month}`).then(json)
      .then(d => { if (alive) setInfo(d) })
      .catch(e => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [memberId, year, month, infoTick])

  const clearFiles = () => { previews.forEach(u => URL.revokeObjectURL(u)); setFiles([]); setPreviews([]) }
  const addFiles = (list: FileList | null) => {
    const picked = Array.from(list ?? []).filter(f => f.type.startsWith('image/')).slice(0, MAX_RECEIPTS - files.length)
    if (picked.length === 0) return
    setFiles(prev => [...prev, ...picked])
    setPreviews(prev => [...prev, ...picked.map(f => URL.createObjectURL(f))])
  }
  const removeFile = (i: number) => {
    URL.revokeObjectURL(previews[i])
    setFiles(prev => prev.filter((_, k) => k !== i))
    setPreviews(prev => prev.filter((_, k) => k !== i))
  }

  // 이 달 취소 내역 (경고 표시)
  useEffect(() => {
    let alive = true
    fetch(`/api/fees/entry?cancels=1&year=${year}&month=${month}`).then(json)
      .then(d => { if (alive && Array.isArray(d)) setCancels(d) })
      .catch(() => {})
    return () => { alive = false }
  }, [year, month, mineTick])

  // 이 달에 입력된 내역 전체 — 다른 사람이 넣은 것도 메모·영수증을 확인할 수 있다
  useEffect(() => {
    if (!showMine) return
    let alive = true
    fetch(`/api/fees/entry?list=1&year=${year}&month=${month}`).then(json)
      .then(d => { if (alive) setMine(d) })
      .catch(e => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [showMine, year, month, mineTick])
  const resetForm = () => { setAmount(''); setMethod('card'); setMemo(''); setLessons(''); clearFiles() }
  const pickMember = (m: Member | null) => { setMember(m); setInfo(null); setNotice(''); resetForm() }
  const pickCoach = (id: string) => { setCoachId(id); setMemberQ(''); pickMember(null) }
  const moveMonth = (delta: number) => {
    const d = new Date(year, month - 1 + delta, 1)
    setYear(d.getFullYear()); setMonth(d.getMonth() + 1); setInfo(null); setNotice('')
  }

  const coach = coaches.find(c => c.id === coachId)
  const cq = normName(coachQ)
  const shownCoaches = cq ? coaches.filter(c => c.name.includes(cq)) : coaches
  const mq = normName(memberQ)
  const coachMembers = members.filter(m => m.coach_id === coachId)
  const shownMembers = mq ? coachMembers.filter(m => normName(m.name).includes(mq)) : coachMembers
  const exact = coachMembers.some(m => normName(m.name) === mq)

  const addMember = async () => {
    const name = memberQ.trim()
    if (!name || !coach) return
    if (!confirm(`"${name}" 을(를) ${coach.name} 강사의 새 회원으로 장부에 추가할까요?`)) return
    try {
      const m = await fetch('/api/fees/members', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coach_id: coach.id, name }),
      }).then(json)
      setMembers(prev => [...prev, m])
      setMemberQ('')
      pickMember(m)
    } catch (e) { alert((e as Error).message) }
  }

  const value = Number(amount.replace(/[,\s원]/g, ''))
  const amountOk = /^\d+$/.test(amount.replace(/[,\s원]/g, '')) && value > 0
  const count = lessonsOf(lessons)
  const canSave = !!member && amountOk && count !== undefined && (!needReceipt || files.length > 0) && !saving

  const save = async () => {
    if (!member || !canSave) return
    setSaving(true); setNotice('')
    try {
      const fd = new FormData()
      fd.set('member_id', member.id); fd.set('year', String(year)); fd.set('month', String(month))
      fd.set('amount', String(value)); fd.set('method', method)
      if (memo.trim()) fd.set('memo', memo.trim())
      if (count) fd.set('lessons', String(count))
      for (const f of files) fd.append('receipt', await shrink(f), 'receipt.jpg')
      await fetch('/api/fees/entry', { method: 'POST', body: fd }).then(json)
      setNotice(`${member.name} ${month}월 ${won(value)}원 입력 완료 (${METHOD_LABEL[method]}${count ? ` · ${count}회` : ''})`)
      resetForm()
      setInfoTick(t => t + 1)
      setMineTick(t => t + 1)
    } catch (e) { alert((e as Error).message) }
    setSaving(false)
  }

  const cancel = async (e: { id: string; amount: number }) => {
    if (!confirm(`${won(e.amount)}원 입력을 취소할까요? 장부 금액에서 빠지고 영수증도 삭제됩니다.`)) return
    try {
      await fetch('/api/fees/entry?id=' + e.id, { method: 'DELETE' }).then(json)
      setNotice('입력을 취소했습니다')
      setInfoTick(t => t + 1)
      setMineTick(t => t + 1)
    } catch (err) { alert((err as Error).message) }
  }

  // 입력 내역 검색: 회원·강사·메모·입력자 이름으로 찾는다
  const mineKey = normName(mineQ)
  const shownMine = (mine ?? []).filter(r => !mineKey
    || [r.member_name, r.coach_name, r.memo ?? '', r.created_by_name].some(t => normName(t).includes(mineKey)))

  return (
    <div className="en-wrap">
      <style>{CSS}</style>
      <div className="en-top">
        <Link href={home} className="en-back">‹</Link>
        <h1>결제 입력</h1>
        <div className="en-month">
          <button onClick={() => moveMonth(-1)}>‹</button>
          <span>{year}년 {month}월분</span>
          <button onClick={() => moveMonth(1)}>›</button>
        </div>
      </div>

      <div className="en-body">
        {error && <div className="en-error">{error}</div>}
        {cancels.length > 0 && (
          <div className="en-error" style={{ fontWeight: 400 }}>
            <b>⚠ {month}월분 결제 입력 취소 {cancels.length}건</b>
            {cancels.map(a => (
              <div key={a.id} style={{ marginTop: 4 }}>
                {new Date(a.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                {' · '}{a.coach_name} <b>{a.member_name}</b> {(a.before_value ?? '').replace(' 입력', '')}원 취소
                {' · '}취소한 사람: <b>{a.actor_name ?? '-'}</b>
              </div>
            ))}
          </div>
        )}

        <section className="en-card">
          <h2>1. 선생님</h2>
          <input className="en-input" placeholder="선생님 이름 검색" value={coachQ} onChange={e => setCoachQ(e.target.value)} />
          <div className="en-pills">
            {shownCoaches.map(c => (
              <button key={c.id} className={'en-pill' + (c.id === coachId ? ' on' : '')} onClick={() => pickCoach(c.id)}>{c.name}</button>
            ))}
            {shownCoaches.length === 0 && <span className="en-muted">검색 결과가 없습니다</span>}
          </div>
        </section>

        {coach && (
          <section className="en-card">
            <h2>2. 회원 <span className="en-muted">({coach.name} 강사)</span></h2>
            <input className="en-input" placeholder="회원 이름 검색" value={memberQ} onChange={e => setMemberQ(e.target.value)} />
            <div className="en-list">
              {shownMembers.slice(0, 60).map(m => (
                <button key={m.id} className={'en-row' + (m.id === member?.id ? ' on' : '')} onClick={() => pickMember(m)}>{m.name}</button>
              ))}
              {shownMembers.length === 0 && <span className="en-muted">장부에 없는 이름입니다</span>}
            </div>
            {memberQ.trim() && !exact && (
              <button className="en-link" onClick={addMember}>+ &ldquo;{memberQ.trim()}&rdquo; 새 회원으로 추가</button>
            )}
          </section>
        )}

        {member && (
          <section className="en-card">
            <h2>3. 금액 입력 <span className="en-muted">({member.name} · {month}월분)</span></h2>

            {info && (info.amount > 0 || info.entries.length > 0) && (
              <div className="en-current">
                <div>이미 입력된 금액 <b>{won(info.amount)}원</b>{info.lessons != null && <> · 수업 <b>{info.lessons}회</b></>}</div>
                {info.entries.map(e => (
                  <div key={e.id} className="en-entry">
                    <span>{new Date(e.created_at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}</span>
                    <b>{won(e.amount)}원</b>
                    <span className={'en-tag ' + e.method}>{METHOD_LABEL[e.method] ?? e.method}</span>
                    {e.lessons != null && <span className="en-tag cnt">{e.lessons}회</span>}
                    {e.receipt_count > 0 && (
                      <button className="en-view" onClick={() => setViewing({ id: e.id, title: `${member.name} · ${won(e.amount)}원` })}>영수증 {e.receipt_count}장 보기</button>
                    )}
                    {e.memo && <span className="en-memo">📝 {e.memo}</span>}
                    {e.can_delete && <button className="en-edit" onClick={() => setEditing({ entry: e, title: `${member.name} · ${month}월분` })}>수정</button>}
                    {e.can_delete && <button className="en-x" style={{ marginLeft: 0 }} onClick={() => cancel(e)}>취소</button>}
                  </div>
                ))}
                <div className="en-muted" style={{ marginTop: 4 }}>아래에 입력하는 금액{info.lessons != null ? '과 횟수' : ''}는 여기에 더해집니다.</div>
              </div>
            )}

            <label className="en-label">결제 금액</label>
            <input className="en-input big" inputMode="numeric" placeholder="예: 320000" value={amount}
              onChange={e => setAmount(e.target.value)} />
            {amountOk && <div className="en-muted" style={{ marginTop: 4 }}>{won(value)}원</div>}

            <label className="en-label">이달 수업 횟수 <span className="en-muted">(선택 · 선생님 시간표에 표시됩니다)</span></label>
            <div className="en-count">
              {LESSON_PRESETS.map(n => (
                <button key={n} type="button" className={count === n ? 'on' : ''} onClick={() => setLessons(count === n ? '' : String(n))}>{n}회</button>
              ))}
              <input className="en-input" inputMode="numeric" placeholder="직접" aria-label="수업 횟수 직접 입력"
                value={lessons} onChange={e => setLessons(e.target.value)} />
              <span className="en-muted">회</span>
            </div>
            {count === undefined && <div className="en-muted" style={{ marginTop: 4, color: '#b91c1c' }}>횟수는 1~99 사이 숫자로 입력하세요</div>}

            <label className="en-label">결제 방식</label>
            <div className="en-methods">
              {(['card', 'cash', 'transfer'] as PayMethod[]).map(m => (
                <button key={m} type="button" className={method === m ? 'on' : ''} onClick={() => setMethod(m)}>{METHOD_LABEL[m]}</button>
              ))}
            </div>

            <label className="en-label">
              {method === 'transfer' ? '사진' : '영수증 사진'}{' '}
              {needReceipt ? <span style={{ color: '#b91c1c' }}>필수</span> : <span className="en-muted">(없어도 됨)</span>}{' '}
              <span className="en-muted">(최대 {MAX_RECEIPTS}장)</span>
            </label>
            {previews.length > 0 && (
              <div className="en-thumbs">
                {previews.map((u, i) => (
                  <div key={u} className="en-thumb">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={u} alt={`영수증 ${i + 1}`} />
                    <button onClick={() => removeFile(i)} aria-label={`영수증 ${i + 1} 빼기`}>×</button>
                  </div>
                ))}
              </div>
            )}
            {files.length < MAX_RECEIPTS && (
              <label className="en-file">
                <input type="file" accept="image/*" multiple style={{ display: 'none' }}
                  onChange={e => { addFiles(e.target.files); e.target.value = '' }} />
                {files.length === 0 ? '📷 사진 첨부' : `+ 사진 더 붙이기 (${files.length}장 첨부됨)`}
              </label>
            )}

            <label className="en-label">메모 <span className="en-muted">(선택)</span></label>
            <textarea className="en-input" rows={2} maxLength={200} placeholder="예: 12월분 일부, 형제 할인, 계좌이체 입금자명"
              value={memo} onChange={e => setMemo(e.target.value)} style={{ resize: 'vertical', fontFamily: 'inherit' }} />

            <button className="en-save" disabled={!canSave} onClick={save}>
              {saving ? '저장 중...' : !amountOk ? '금액을 입력하세요' : count === undefined ? '횟수를 확인하세요' : needReceipt && files.length === 0 ? '카드는 영수증을 첨부하세요' : '입력하기'}
            </button>
          </section>
        )}

        {notice && <div className="en-notice">✓ {notice}</div>}

        <section className="en-card">
          <h2>입력 내역 <span className="en-muted">({month}월분 · 전체{mine ? ` ${mine.length}건` : ''})</span></h2>
          {!showMine ? (
            <button className="en-link" style={{ padding: 0 }} onClick={() => setShowMine(true)}>메모·영수증 확인하기</button>
          ) : !mine ? (
            <div className="en-muted">불러오는 중...</div>
          ) : mine.length === 0 ? (
            <div className="en-muted">이 달에 입력된 내역이 없습니다.</div>
          ) : (<>
            <input className="en-input" style={{ marginBottom: '0.375rem' }} placeholder="회원·강사·메모·입력자 검색" value={mineQ} onChange={e => setMineQ(e.target.value)} />
            {shownMine.length === 0 && <div className="en-muted" style={{ padding: '0.5rem 0' }}>검색 결과가 없습니다.</div>}
            {shownMine.map(r => (
            <div key={r.id} className="en-mine">
              <div className="en-entry" style={{ paddingTop: 0 }}>
                <b>{r.member_name}</b>
                <span className="en-muted">{r.coach_name}</span>
                <b>{won(r.amount)}원</b>
                <span className={'en-tag ' + r.method}>{METHOD_LABEL[r.method] ?? r.method}</span>
                {r.lessons != null && <span className="en-tag cnt">{r.lessons}회</span>}
                {r.receipt_count > 0 && (
                  <button className="en-view" onClick={() => setViewing({ id: r.id, title: `${r.member_name} · ${won(r.amount)}원` })}>영수증 {r.receipt_count}장 보기</button>
                )}
                {r.can_delete && <button className="en-edit" onClick={() => setEditing({ entry: r, title: `${r.member_name} · ${month}월분` })}>수정</button>}
                {r.can_delete && <button className="en-x" style={{ marginLeft: 0 }} onClick={() => cancel(r)}>취소</button>}
              </div>
              <div className="en-muted">{new Date(r.created_at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · 입력: {r.created_by_name || '-'}{r.is_mine ? ' (나)' : ''}</div>
              {r.memo && <div className="en-memo">📝 {r.memo}</div>}
            </div>
          ))}
          </>)}
        </section>

        {editing && (
          <EntryEditor entry={editing.entry} title={editing.title} onClose={() => setEditing(null)}
            onSaved={msg => { setEditing(null); setNotice(msg); setInfoTick(t => t + 1); setMineTick(t => t + 1) }} />
        )}
        {viewing && <ReceiptViewer entryId={viewing.id} title={viewing.title} onClose={() => setViewing(null)} />}
      </div>
    </div>
  )
}

const CSS = `
.en-wrap { background: #f9fafb; min-height: 100vh; color: #111827; }
.en-top { background: white; border-bottom: 1.5px solid #f3f4f6; padding: 0.875rem 1.25rem; display: flex; align-items: center; gap: 0.875rem; position: sticky; top: 0; z-index: 20; }
.en-top h1 { font-size: 1.15rem; font-weight: 700; margin: 0; }
.en-back { color: #9ca3af; text-decoration: none; font-size: 1.4rem; line-height: 1; }
.en-month { margin-left: auto; display: flex; align-items: center; gap: 0.5rem; font-weight: 700; font-size: 0.9rem; }
.en-month button { padding: 0.3rem 0.7rem; border: 1.5px solid #e5e7eb; border-radius: 0.625rem; background: white; cursor: pointer; }
.en-body { max-width: 560px; margin: 0 auto; padding: 1rem 1rem 4rem; display: flex; flex-direction: column; gap: 0.75rem; }
.en-card { background: white; border: 1.5px solid #f3f4f6; border-radius: 1rem; padding: 1rem; }
.en-card h2 { font-size: 0.95rem; font-weight: 700; margin: 0 0 0.625rem; }
.en-muted { color: #9ca3af; font-size: 0.8rem; font-weight: 400; }
.en-input { width: 100%; box-sizing: border-box; padding: 0.625rem 0.75rem; border: 1.5px solid #e5e7eb; border-radius: 0.75rem; font-size: 0.95rem; background: white; color: #111827; }
.en-input.big { font-size: 1.25rem; font-weight: 700; text-align: right; }
.en-pills { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.625rem; }
.en-pill { padding: 0.5rem 1rem; border-radius: 9999px; border: 1.5px solid #e5e7eb; background: white; font-size: 0.9rem; font-weight: 600; color: #4b5563; cursor: pointer; }
.en-pill.on { background: #16A34A; border-color: #16A34A; color: white; }
.en-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 0.375rem; margin-top: 0.625rem; max-height: 260px; overflow-y: auto; }
.en-row { padding: 0.55rem 0.5rem; border: 1.5px solid #f3f4f6; border-radius: 0.625rem; background: #f9fafb; font-size: 0.875rem; font-weight: 600; color: #374151; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.en-row.on { background: #dcfce7; border-color: #16A34A; color: #166534; }
.en-link { border: 0; background: none; color: #15803d; font-weight: 700; font-size: 0.85rem; cursor: pointer; padding: 0.625rem 0 0; }
.en-current { background: #fffbeb; border: 1.5px solid #fde68a; border-radius: 0.75rem; padding: 0.625rem 0.75rem; font-size: 0.875rem; margin-bottom: 0.75rem; }
.en-entry { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; padding-top: 6px; font-size: 0.82rem; }
.en-tag { font-size: 0.7rem; font-weight: 700; padding: 1px 8px; border-radius: 9999px; background: #dbeafe; color: #1e40af; }
.en-tag.cash { background: #fef3c7; color: #92400e; }
.en-tag.transfer { background: #ede9fe; color: #5b21b6; }
.en-tag.cnt { background: #dcfce7; color: #166534; }
.en-count { display: flex; align-items: center; gap: 0.5rem; }
.en-count button { padding: 0.6rem 0.9rem; border: 1.5px solid #e5e7eb; border-radius: 0.75rem; background: white; font-size: 0.95rem; font-weight: 700; color: #4b5563; cursor: pointer; font-family: inherit; white-space: nowrap; }
.en-count button.on { background: #16A34A; border-color: #16A34A; color: white; }
.en-count .en-input { width: 5.5rem; text-align: right; }
.en-methods { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.5rem; }
.en-methods button { padding: 0.7rem 0; border: 1.5px solid #e5e7eb; border-radius: 0.75rem; background: white; font-size: 0.95rem; font-weight: 700; color: #4b5563; cursor: pointer; font-family: inherit; }
.en-methods button.on { background: #16A34A; border-color: #16A34A; color: white; }
.en-memo { color: #4b5563; font-size: 0.8rem; white-space: pre-wrap; word-break: break-word; flex-basis: 100%; }
.en-view { border: 1px solid #bfdbfe; background: #eff6ff; color: #1e40af; border-radius: 0.5rem; font-size: 0.75rem; font-weight: 700; padding: 2px 8px; cursor: pointer; }
.en-mine { padding: 0.625rem 0; border-bottom: 1px solid #f3f4f6; }
.en-mine:last-child { border-bottom: 0; }
.en-thumbs { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.5rem; }
.en-thumb { position: relative; width: 88px; height: 88px; border-radius: 0.625rem; overflow: hidden; border: 1px solid #e5e7eb; }
.en-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.en-thumb button { position: absolute; top: 2px; right: 2px; width: 22px; height: 22px; border: 0; border-radius: 50%; background: rgba(0,0,0,.6); color: white; font-size: 0.9rem; line-height: 1; cursor: pointer; }
.en-edit { margin-left: auto; border: 1px solid #bbf7d0; background: white; color: #15803d; border-radius: 0.5rem; font-size: 0.75rem; font-weight: 700; padding: 2px 8px; cursor: pointer; }
.en-x { margin-left: auto; border: 1px solid #fecaca; background: white; color: #b91c1c; border-radius: 0.5rem; font-size: 0.75rem; padding: 2px 8px; cursor: pointer; }
.en-label { display: block; font-size: 0.78rem; font-weight: 700; color: #6b7280; margin: 0.875rem 0 0.375rem; }
.en-check { display: flex; align-items: center; gap: 0.5rem; margin-top: 0.875rem; font-size: 0.9rem; font-weight: 600; cursor: pointer; }
.en-check input { width: 1.1rem; height: 1.1rem; }
.en-file { display: block; text-align: center; padding: 0.75rem; border: 1.5px dashed #9ca3af; border-radius: 0.75rem; font-size: 0.9rem; font-weight: 600; color: #374151; cursor: pointer; background: #f9fafb; }
.en-preview { display: block; max-width: 100%; max-height: 260px; margin: 0.625rem auto 0; border-radius: 0.625rem; border: 1px solid #e5e7eb; }
.en-save { width: 100%; margin-top: 1rem; padding: 0.875rem; border: 0; border-radius: 0.75rem; background: #16A34A; color: white; font-size: 1rem; font-weight: 700; cursor: pointer; }
.en-save:disabled { background: #d1d5db; cursor: default; }
.en-notice { background: #f0fdf4; border: 1.5px solid #86efac; color: #166534; border-radius: 0.75rem; padding: 0.75rem 1rem; font-size: 0.9rem; font-weight: 700; }
.en-error { background: #fef2f2; border: 1.5px solid #fecaca; color: #b91c1c; border-radius: 0.75rem; padding: 0.75rem 1rem; font-size: 0.85rem; font-weight: 700; }
`
