'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  STEP, DAY_START, DAY_END, WEEKDAYS, SLOT_MINS, TtCoach, TtHours, TtSlot,
  slotKey, hhmm, isWorking, slotLabel, toRanges,
} from '@/lib/timetable'
import { PayState, cellState, makePayLookup } from '@/lib/feeNames'
import { cacheGet, cacheSet } from '@/lib/screenCache'

type SlotMap = Record<string, string[]>
type HoursMap = Record<string, TtHours>
interface Data { coaches: TtCoach[]; slots: SlotMap; hours: HoursMap; members: { coach_id: string; name: string; paid: boolean }[] }
/** 편집 대상: 같은 이름으로 이어진 칸 묶음(= 수업 하나) 또는 빈 칸 하나 */
interface Target { coachId: string; weekday: number; start: number; end: number; names: string[] }

const VIEWS = [
  { key: 'coach', label: '강사별 시간표' },
  { key: 'free', label: '빈 시간 찾기' },
  { key: 'hours', label: '근무시간' },
] as const
type View = typeof VIEWS[number]['key']

async function api(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error ?? '저장에 실패했습니다')
  return data
}

const same = (a?: string[], b?: string[]) => !!a && !!b && a.length === b.length && a.every((n, i) => n === b[i])
const hoursKey = (coachId: string, weekday: number) => `${coachId}|${weekday}`

const PAY_LABEL: Record<PayState, string> = { paid: '결제 완료', unpaid: '미결제', unknown: '장부에 없음' }

/** solo: 강사 본인 화면. 자기 시간표만 내려받고, 보기만 한다. */
export default function TimetableApp({ home, canEdit, solo = false }: { home: string; canEdit: boolean; solo?: boolean }) {
  const ck = solo ? 'ttc:' : 'tt:'
  const src = solo ? '/api/coach/timetable' : '/api/timetable'
  const now = new Date()
  const [ym, setYm] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 })
  const [data, setData] = useState<Data | null>(() => cacheGet<Data>(`${solo ? 'ttc:' : 'tt:'}${now.getFullYear()}-${now.getMonth() + 1}`) ?? null)
  const edits = useRef(0)   // 늦게 도착한 예전 응답이 방금 고친 내용을 덮지 않게 한다
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [view, setView] = useState<View>('coach')
  const [coachId, setCoachId] = useState('')
  const [day, setDay] = useState((new Date().getDay() + 6) % 7)
  const [minFree, setMinFree] = useState(STEP)
  const [target, setTarget] = useState<Target | null>(null)

  useEffect(() => {
    let alive = true
    const editsAtStart = edits.current
    api(`${src}?year=${ym.year}&month=${ym.month}`, 'GET')
      .then(d => {
        if (!alive || edits.current !== editsAtStart) return
        const slots: SlotMap = {}
        for (const s of d.slots as TtSlot[]) slots[slotKey(s.coach_id, s.weekday, s.start_min)] = s.names
        const hours: HoursMap = {}
        for (const h of d.hours as TtHours[]) hours[hoursKey(h.coach_id, h.weekday)] = h
        setError('')
        setData({ coaches: d.coaches, slots, hours, members: d.members })
      })
      .catch(e => { if (alive) { setData(null); setError((e as Error).message) } })
    return () => { alive = false }
  }, [tick, ym, src])

  useEffect(() => { if (data) cacheSet(`${ck}${ym.year}-${ym.month}`, data) }, [data, ym, ck])

  const lookup = useMemo(() => makePayLookup(data?.members ?? []), [data])
  const moveMonth = (delta: number) => {
    const d = new Date(ym.year, ym.month - 1 + delta, 1)
    const next = { year: d.getFullYear(), month: d.getMonth() + 1 }
    // 달마다 시간표가 다르므로 다른 달의 표를 잠깐이라도 보여주지 않는다
    setData(cacheGet<Data>(`${ck}${next.year}-${next.month}`) ?? null)
    setYm(next)
  }

  const failed = (e: unknown) => { alert((e as Error).message); setTick(t => t + 1) }

  /** 여러 칸을 한 번에 저장 (names 가 비면 칸을 비움). 보고 있는 달부터 적용되고 이전 달 시간표는 그대로다. */
  const saveCells = (cId: string, weekday: number, cells: { start_min: number; names: string[] }[]) => {
    edits.current++
    setData(prev => {
      if (!prev) return prev
      const slots = { ...prev.slots }
      for (const c of cells) {
        const k = slotKey(cId, weekday, c.start_min)
        if (c.names.length) slots[k] = c.names
        else delete slots[k]
      }
      return { ...prev, slots }
    })
    api('/api/timetable/slots', 'PUT', { coach_id: cId, weekday, year: ym.year, month: ym.month, cells }).catch(failed)
  }

  const saveHours = (h: TtHours) => {
    edits.current++
    setData(prev => prev && { ...prev, hours: { ...prev.hours, [hoursKey(h.coach_id, h.weekday)]: h } })
    api('/api/timetable/hours', 'PUT', h).catch(failed)
  }

  /** 누른 칸이 속한 수업(같은 이름으로 이어진 칸 묶음)을 찾아 편집창을 연다 */
  const openCell = (cId: string, weekday: number, min: number) => {
    if (!data) return
    const names = data.slots[slotKey(cId, weekday, min)]
    if (!names && !canEdit) return
    if (!names) return setTarget({ coachId: cId, weekday, start: min, end: min + STEP, names: [] })
    let start = min, end = min + STEP
    while (same(data.slots[slotKey(cId, weekday, start - STEP)], names)) start -= STEP
    while (same(data.slots[slotKey(cId, weekday, end)], names)) end += STEP
    setTarget({ coachId: cId, weekday, start, end, names })
  }

  if (error) {
    return (
      <Shell home={home} view={view} setView={setView} canEdit={canEdit} solo={solo}>
        <div className="tt-error">
          {error}
          {!solo && <div style={{ marginTop: 6, fontWeight: 400 }}>처음 사용이라면 Supabase 에서 db/migration_timetable.sql 을 먼저 실행해야 합니다.</div>}
        </div>
      </Shell>
    )
  }
  if (!data) return <Shell home={home} view={view} setView={setView} canEdit={canEdit} solo={solo}><div className="tt-empty">불러오는 중...</div></Shell>
  if (data.coaches.length === 0) {
    return <Shell home={home} view={view} setView={setView} canEdit={canEdit} solo={solo}><div className="tt-empty">등록된 강사가 없습니다. 강사료 장부에서 강사를 먼저 추가하세요.</div></Shell>
  }

  const coach = data.coaches.find(c => c.id === coachId) ?? data.coaches[0]
  const working = (cId: string, weekday: number, min: number) => isWorking(data.hours[hoursKey(cId, weekday)], min)
  const stateOf = (cId: string, names: string[]) => cellState(names.map(n => lookup(cId, n)))
  // 선택한 강사의 미결제 회원 (이름 중복 제거)
  const unpaid = Array.from(new Set(
    Object.entries(data.slots).filter(([k]) => k.startsWith(coach.id + '|'))
      .flatMap(([, names]) => names.filter(n => lookup(coach.id, n) === 'unpaid')),
  ))
  const legend = (
    <div className="tt-legend">
      <span className="tt-month">
        <button onClick={() => moveMonth(-1)}>‹</button>
        <b>{ym.year}년 {ym.month}월 시간표</b>
        <button onClick={() => moveMonth(1)}>›</button>
      </span>
      <span><i className="dot paid" />결제 완료</span>
      <span><i className="dot unpaid" />미결제</span>
      <span><i className="dot unknown" />장부에 없음</span>
    </div>
  )
  const coachPills = (
    <div className="tt-bar">
      {data.coaches.map(c => (
        <button key={c.id} className={'tt-pill' + (c.id === coach.id ? ' on' : '')} onClick={() => setCoachId(c.id)}>{c.name}</button>
      ))}
    </div>
  )

  return (
    <Shell home={home} view={view} setView={setView} canEdit={canEdit} solo={solo}>
      {view === 'coach' && (
        <>
          {!solo && coachPills}
          {legend}
          <div className="tt-scroll">
            <table className="tt-table">
              <thead><tr><th className="time">시간</th>{WEEKDAYS.map(d => <th key={d}>{d}</th>)}</tr></thead>
              <tbody>
                {SLOT_MINS.map(min => (
                  <tr key={min} className={min % 60 === 0 ? 'hour' : ''}>
                    <th className="time">{hhmm(min)}</th>
                    {WEEKDAYS.map((_, wd) => {
                      const names = data.slots[slotKey(coach.id, wd, min)]
                      if (!names) {
                        const on = working(coach.id, wd, min)
                        return <td key={wd} className={on ? 'empty' : 'off'} onClick={() => openCell(coach.id, wd, min)} />
                      }
                      const cont = same(data.slots[slotKey(coach.id, wd, min - STEP)], names)
                      return (
                        <td key={wd} className={'on ' + stateOf(coach.id, names) + (cont ? ' cont' : '')} onClick={() => openCell(coach.id, wd, min)}>
                          {cont ? '' : slotLabel(names)}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="tt-unpaid">
            <b>{coach.name} 강사 {ym.month}월 미결제 {unpaid.length}명</b>
            {unpaid.length > 0 && <span>{unpaid.join(', ')}</span>}
          </div>
          <p className="tt-hint">
            칸 색으로 그 달 결제 여부를 보여 줍니다(금액은 표시하지 않습니다). 칸을 누르면 이름과 결제 여부를 볼 수 있고, 여러 명이 든 칸은 한 명이라도 미결제면 빨갛게 보입니다.
            {canEdit ? ' 빈 칸을 누르면 수업을 넣을 수 있습니다. 넣거나 뺀 수업은 지금 보고 있는 달부터 적용되고, 이전 달 시간표에는 나타나지 않습니다. 한 칸은 20분이며 회색 칸은 근무시간 밖입니다.' : ''}
          </p>
        </>
      )}

      {view === 'free' && (
        <>
          <div className="tt-bar">
            {WEEKDAYS.map((d, i) => (
              <button key={d} className={'tt-pill' + (i === day ? ' on' : '')} onClick={() => setDay(i)}>{d}요일</button>
            ))}
            <select className="tt-select" style={{ marginLeft: 'auto' }} value={minFree} onChange={e => setMinFree(Number(e.target.value))}>
              {[20, 40, 60, 120].map(m => <option key={m} value={m}>{m}분 이상 비는 시간</option>)}
            </select>
          </div>
          <FreeSummary data={data} day={day} minFree={minFree} working={working} />
          <div className="tt-scroll">
            <table className="tt-table">
              <thead><tr><th className="time">시간</th>{data.coaches.map(c => <th key={c.id}>{c.name}</th>)}</tr></thead>
              <tbody>
                {SLOT_MINS.map(min => (
                  <tr key={min} className={min % 60 === 0 ? 'hour' : ''}>
                    <th className="time">{hhmm(min)}</th>
                    {data.coaches.map(c => {
                      const names = data.slots[slotKey(c.id, day, min)]
                      if (names) {
                        const cont = same(data.slots[slotKey(c.id, day, min - STEP)], names)
                        return <td key={c.id} className={'on dim' + (cont ? ' cont' : '')} onClick={() => openCell(c.id, day, min)}>{cont ? '' : slotLabel(names)}</td>
                      }
                      if (!working(c.id, day, min)) return <td key={c.id} className="off" />
                      return <td key={c.id} className="free" onClick={() => openCell(c.id, day, min)} />
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tt-hint">초록 칸이 비어 있는 시간입니다.{canEdit ? ' 초록 칸을 누르면 그 강사·시간에 바로 수업을 넣을 수 있습니다.' : ''}</p>
        </>
      )}

      {view === 'hours' && canEdit && (
        <>
          {coachPills}
          <div className="tt-card">
            <table className="tt-table plain">
              <thead><tr><th>요일</th><th>근무</th><th>시작</th><th>종료</th></tr></thead>
              <tbody>
                {WEEKDAYS.map((d, wd) => {
                  const h = data.hours[hoursKey(coach.id, wd)] ?? { coach_id: coach.id, weekday: wd, is_off: false, start_min: DAY_START, end_min: DAY_END }
                  const times = (from: number, to: number) => {
                    const out = []
                    for (let m = from; m <= to; m += STEP) out.push(<option key={m} value={m}>{hhmm(m)}</option>)
                    return out
                  }
                  return (
                    <tr key={d}>
                      <td style={{ fontWeight: 700 }}>{d}요일</td>
                      <td>
                        <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                          <input type="checkbox" checked={!h.is_off} onChange={e => saveHours({ ...h, is_off: !e.target.checked })} />
                          {h.is_off ? '쉬는 날' : '근무'}
                        </label>
                      </td>
                      <td>
                        <select className="tt-select" disabled={h.is_off} value={h.start_min}
                          onChange={e => { const s = Number(e.target.value); saveHours({ ...h, start_min: s, end_min: Math.max(h.end_min, s + STEP) }) }}>
                          {times(DAY_START, DAY_END - STEP)}
                        </select>
                      </td>
                      <td>
                        <select className="tt-select" disabled={h.is_off} value={h.end_min}
                          onChange={e => { const en = Number(e.target.value); saveHours({ ...h, end_min: en, start_min: Math.min(h.start_min, en - STEP) }) }}>
                          {times(DAY_START + STEP, DAY_END)}
                        </select>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="tt-hint">근무시간 밖은 시간표에서 회색으로 보이고, 빈 시간 찾기에서 빠집니다. 따로 정하지 않은 요일은 06:00~22:00 전체가 근무시간입니다.</p>
        </>
      )}

      {target && (
        <Editor
          key={`${target.coachId}|${target.weekday}|${target.start}`}
          target={target}
          coachName={data.coaches.find(c => c.id === target.coachId)?.name ?? ''}
          suggestions={data.members.filter(m => m.coach_id === target.coachId).map(m => m.name)}
          slots={data.slots}
          readOnly={!canEdit}
          stateOf={n => lookup(target.coachId, n)}
          onClose={() => setTarget(null)}
          onSave={(cells) => { saveCells(target.coachId, target.weekday, cells); setTarget(null) }}
        />
      )}
    </Shell>
  )
}

function FreeSummary({ data, day, minFree, working }: {
  data: Data; day: number; minFree: number; working: (c: string, wd: number, m: number) => boolean
}) {
  return (
    <div className="tt-card" style={{ padding: '0.75rem 1rem', marginBottom: '0.75rem' }}>
      <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 6 }}>{WEEKDAYS[day]}요일 빈 시간</div>
      {data.coaches.map(c => {
        const free = SLOT_MINS.filter(m => working(c.id, day, m) && !data.slots[slotKey(c.id, day, m)])
        const ranges = toRanges(free).filter(([s, e]) => e - s >= minFree)
        const off = !SLOT_MINS.some(m => working(c.id, day, m))
        return (
          <div key={c.id} className="tt-free-row">
            <b>{c.name}</b>
            {off ? <span className="muted">쉬는 날</span>
              : ranges.length === 0 ? <span className="muted">빈 시간 없음</span>
              : ranges.map(([s, e]) => <span key={s} className="tt-chip free">{hhmm(s)}–{hhmm(e)}</span>)}
          </div>
        )
      })}
    </div>
  )
}

/** 수업 넣기 / 이름 고치기 / 빼기 창 */
function Editor({ target, coachName, suggestions, slots, readOnly, stateOf, onClose, onSave }: {
  target: Target; coachName: string; suggestions: string[]; slots: SlotMap
  readOnly: boolean; stateOf: (name: string) => PayState
  onClose: () => void; onSave: (cells: { start_min: number; names: string[] }[]) => void
}) {
  const isNew = target.names.length === 0
  const [names, setNames] = useState<string[]>(target.names)
  const [text, setText] = useState('')
  const [length, setLength] = useState(isNew ? STEP : target.end - target.start)

  // 새 수업이 뒤 칸의 다른 수업과 겹치지 않는 최대 길이
  let room = 0
  if (isNew) {
    for (let m = target.start; m < DAY_END && !slots[slotKey(target.coachId, target.weekday, m)]; m += STEP) room += STEP
  }
  const useLength = isNew ? Math.min(length, room) : target.end - target.start

  const addName = () => {
    const parts = text.split(/[,\/]/).map(s => s.trim()).filter(Boolean)
    if (parts.length === 0) return
    setNames(prev => Array.from(new Set([...prev, ...parts])))
    setText('')
  }
  const pending = text.trim() ? Array.from(new Set([...names, ...text.split(/[,\/]/).map(s => s.trim()).filter(Boolean)])) : names
  const cellsFor = (start: number, end: number, value: string[]) => {
    const out = []
    for (let m = start; m < end; m += STEP) out.push({ start_min: m, names: value })
    return out
  }
  const save = () => {
    if (pending.length === 0) return
    onSave(cellsFor(target.start, target.start + useLength, pending))
  }

  return (
    <div className="tt-overlay" onClick={onClose}>
      <div className="tt-modal" onClick={e => e.stopPropagation()}>
        <div className="tt-modal-head">
          <div>
            <div style={{ fontWeight: 700 }}>{coachName} · {WEEKDAYS[target.weekday]}요일</div>
            <div className="muted" style={{ fontSize: '0.8rem' }}>
              {hhmm(target.start)}–{hhmm(target.start + useLength)} ({useLength}분){pending.length > 1 ? ` · 그룹 ${pending.length}명` : ''}
            </div>
          </div>
          <button className="tt-x" onClick={onClose} aria-label="닫기">×</button>
        </div>

        <div className="tt-names">
          {names.length === 0 && <span className="muted" style={{ fontSize: '0.85rem' }}>아래에 회원명을 입력하세요</span>}
          {names.map(n => (
            <span key={n} className={'tt-chip ' + stateOf(n)} title={PAY_LABEL[stateOf(n)]}>
              {n}
              <small>{PAY_LABEL[stateOf(n)]}</small>
              {!readOnly && <button onClick={() => setNames(prev => prev.filter(x => x !== n))} aria-label={`${n} 빼기`}>×</button>}
            </span>
          ))}
        </div>

        {!readOnly && (<>
        <div style={{ display: 'flex', gap: 6 }}>
          <input className="tt-input" autoFocus list="tt-members" placeholder="회원명 (여러 명은 쉼표로)" value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (text.trim()) addName(); else save() } }} />
          <datalist id="tt-members">{suggestions.map(s => <option key={s} value={s} />)}</datalist>
          <button className="tt-btn" disabled={!text.trim()} onClick={addName}>+ 추가</button>
        </div>

        {isNew && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
            <span className="muted" style={{ fontSize: '0.8rem' }}>수업 길이</span>
            {[20, 40, 60, 80, 100, 120].map(m => (
              <button key={m} className={'tt-pill sm' + (useLength === m ? ' on' : '')} disabled={m > room} onClick={() => setLength(m)}>{m}분</button>
            ))}
          </div>
        )}

        </>)}

        {readOnly ? (
          <div className="tt-modal-foot"><button className="tt-btn" style={{ marginLeft: 'auto' }} onClick={onClose}>닫기</button></div>
        ) : (
        <div className="tt-modal-foot">
          {!isNew && <button className="tt-btn danger" onClick={() => onSave(cellsFor(target.start, target.end, []))}>수업 빼기</button>}
          <button className="tt-btn" style={{ marginLeft: 'auto' }} onClick={onClose}>취소</button>
          <button className="tt-btn primary" disabled={pending.length === 0} onClick={save}>{isNew ? '수업 넣기' : '저장'}</button>
        </div>
        )}
      </div>
    </div>
  )
}

function Shell({ home, view, setView, canEdit, solo, children }: { home: string; view: View; setView: (v: View) => void; canEdit: boolean; solo: boolean; children: React.ReactNode }) {
  return (
    <div className="tt-wrap">
      <style>{CSS}</style>
      <div className="tt-top">
        <Link href={home} className="tt-back">‹</Link>
        <h1>{solo ? '내 주간 시간표' : '주간 시간표'}</h1>
      </div>
      {!solo && (
        <div className="tt-tabs">
          {VIEWS.filter(v => canEdit || v.key !== 'hours').map(v => <button key={v.key} className={view === v.key ? 'on' : ''} onClick={() => setView(v.key)}>{v.label}</button>)}
        </div>
      )}
      <div className="tt-body">{children}</div>
    </div>
  )
}

const CSS = `
.tt-wrap { background: #f9fafb; min-height: 100vh; color: #111827; }
.tt-top { background: white; border-bottom: 1.5px solid #f3f4f6; padding: 0.875rem 1.25rem; display: flex; align-items: center; gap: 0.875rem; }
.tt-top h1 { font-size: 1.15rem; font-weight: 700; margin: 0; }
.tt-back { color: #9ca3af; text-decoration: none; font-size: 1.4rem; line-height: 1; }
.tt-tabs { background: white; border-bottom: 1.5px solid #f3f4f6; padding: 0 1rem; display: flex; gap: 0.25rem; overflow-x: auto; position: sticky; top: 0; z-index: 30; }
.tt-tabs button { border: 0; background: none; padding: 0.75rem; font-size: 0.875rem; font-weight: 600; color: #6b7280; cursor: pointer; white-space: nowrap; border-bottom: 2.5px solid transparent; }
.tt-tabs button.on { color: #15803d; border-bottom-color: #16A34A; }
.tt-body { padding: 1rem 1.25rem 3rem; max-width: 1100px; margin: 0 auto; }
.tt-error { background: #fef2f2; border: 1.5px solid #fecaca; color: #b91c1c; border-radius: 0.75rem; padding: 0.875rem 1rem; font-size: 0.85rem; font-weight: 700; }
.tt-empty { text-align: center; padding: 4rem 1rem; color: #9ca3af; font-size: 0.9rem; }
.tt-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-bottom: 0.75rem; }
.tt-pill { padding: 0.4rem 0.875rem; border-radius: 9999px; border: 1.5px solid #e5e7eb; background: white; font-size: 0.85rem; font-weight: 600; color: #4b5563; cursor: pointer; white-space: nowrap; }
.tt-pill.sm { padding: 0.25rem 0.625rem; font-size: 0.8rem; }
.tt-pill.on { background: #16A34A; border-color: #16A34A; color: white; }
.tt-pill:disabled { opacity: .35; cursor: default; }
.tt-select, .tt-input { padding: 0.4rem 0.625rem; border: 1.5px solid #e5e7eb; border-radius: 0.625rem; font-size: 0.85rem; background: white; color: #111827; }
.tt-input { flex: 1; min-width: 0; }
.tt-card { background: white; border: 1.5px solid #f3f4f6; border-radius: 0.875rem; overflow: hidden; }
.tt-scroll { background: white; border: 1.5px solid #f3f4f6; border-radius: 0.875rem; overflow: auto; max-height: calc(100vh - 215px); }
.tt-table { border-collapse: separate; border-spacing: 0; width: 100%; table-layout: fixed; font-size: 0.78rem; }
.tt-table th, .tt-table td { border-right: 1px solid #f3f4f6; border-bottom: 1px solid #f3f4f6; height: 26px; padding: 0 4px; text-align: center; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.tt-table thead th { position: sticky; top: 0; z-index: 2; background: #f9fafb; font-weight: 700; color: #4b5563; height: 32px; }
.tt-table th.time { width: 3.4rem; position: sticky; left: 0; z-index: 1; background: #f9fafb; color: #9ca3af; font-weight: 500; font-variant-numeric: tabular-nums; }
.tt-table thead th.time { z-index: 3; }
.tt-table tr.hour th.time { color: #374151; font-weight: 700; }
.tt-table tr.hour td, .tt-table tr.hour th { border-top: 1.5px solid #e5e7eb; }
.tt-table td { cursor: pointer; }
.tt-table td.empty:hover, .tt-table td.free:hover { background: #dcfce7; }
.tt-table td.off { background: #f3f4f6; cursor: default; }
.tt-table td.empty.off, .tt-table td.off:hover { background: #e5e7eb; }
.tt-table td.on { font-weight: 700; }
.tt-table td.on.paid { background: #bbf7d0; color: #14532d; border-bottom-color: #bbf7d0; }
.tt-table td.on.unpaid { background: #fecaca; color: #7f1d1d; border-bottom-color: #fecaca; }
.tt-table td.on.unknown { background: #e5e7eb; color: #374151; border-bottom-color: #e5e7eb; }
.tt-table td.on.cont { border-top-color: transparent; }
.tt-table td.on.dim { background: #f1f5f9; color: #64748b; font-weight: 500; border-bottom-color: #f1f5f9; }
.tt-table td.free { background: #f0fdf4; }
.tt-table.plain td, .tt-table.plain th { height: 44px; cursor: default; }
.tt-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 0.875rem; font-size: 0.8rem; color: #4b5563; margin-bottom: 0.625rem; }
.tt-legend .dot { display: inline-block; width: 0.8rem; height: 0.8rem; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
.dot.paid { background: #4ade80; } .dot.unpaid { background: #f87171; } .dot.unknown { background: #9ca3af; }
.tt-month { display: inline-flex; align-items: center; gap: 6px; }
.tt-month button { border: 1.5px solid #e5e7eb; background: white; border-radius: 0.5rem; padding: 1px 9px; cursor: pointer; }
.tt-unpaid { margin-top: 0.625rem; background: #fef2f2; border: 1.5px solid #fecaca; border-radius: 0.75rem; padding: 0.625rem 0.875rem; font-size: 0.85rem; color: #7f1d1d; display: flex; flex-direction: column; gap: 4px; }
.tt-chip.paid { background: #bbf7d0; color: #14532d; } .tt-chip.unpaid { background: #fecaca; color: #7f1d1d; } .tt-chip.unknown { background: #e5e7eb; color: #374151; }
.tt-chip small { font-size: 0.68rem; font-weight: 500; opacity: .8; }
.tt-hint { font-size: 0.75rem; color: #9ca3af; margin: 0.5rem 0 0; line-height: 1.6; }
.tt-free-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 4px 0; font-size: 0.85rem; }
.tt-free-row b { min-width: 3.5rem; }
.muted { color: #9ca3af; }
.tt-chip { display: inline-flex; align-items: center; gap: 4px; background: #dbeafe; color: #1e40af; border-radius: 9999px; padding: 3px 10px; font-size: 0.82rem; font-weight: 600; }
.tt-chip.free { background: #dcfce7; color: #166534; font-variant-numeric: tabular-nums; }
.tt-chip button { border: 0; background: none; color: inherit; cursor: pointer; font-size: 1rem; line-height: 1; padding: 0; opacity: .6; }
.tt-overlay { position: fixed; inset: 0; background: rgba(0,0,0,.45); z-index: 50; display: flex; align-items: center; justify-content: center; padding: 1rem; }
.tt-modal { background: white; border-radius: 1rem; width: 100%; max-width: 420px; padding: 1.125rem; }
.tt-modal-head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 0.75rem; }
.tt-x { border: 0; background: none; font-size: 1.4rem; line-height: 1; color: #9ca3af; cursor: pointer; }
.tt-names { display: flex; flex-wrap: wrap; gap: 6px; min-height: 2rem; align-items: center; margin-bottom: 0.75rem; }
.tt-modal-foot { display: flex; gap: 6px; margin-top: 1rem; }
.tt-btn { padding: 0.45rem 0.875rem; border: 1.5px solid #e5e7eb; border-radius: 0.625rem; background: white; cursor: pointer; font-size: 0.85rem; color: #374151; font-weight: 600; white-space: nowrap; }
.tt-btn.primary { background: #16A34A; border-color: #16A34A; color: white; }
.tt-btn.danger { color: #b91c1c; border-color: #fecaca; }
.tt-btn:disabled { opacity: .45; cursor: default; }
@media (max-width: 640px) { .tt-body { padding: 0.75rem 0.5rem 3rem; } .tt-table { font-size: 0.7rem; } .tt-table th.time { width: 2.9rem; } }
`
