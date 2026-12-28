'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  STEP, DAY_START, DAY_END, WEEKDAYS, SLOT_MINS, TtCoach, TtHours, TtSlot, TtLeave,
  slotKey, hhmm, isWorking, slotLabel, toRanges, toYm, ymLabel, ymParts, returnLabel,
} from '@/lib/timetable'
import { LessonCount, PayState, cellState, makeLessonLookup, makePayLookup } from '@/lib/feeNames'
import { cacheGet, cacheSet } from '@/lib/screenCache'

type SlotMap = Record<string, string[]>
type HoursMap = Record<string, TtHours>
interface Data { coaches: TtCoach[]; slots: SlotMap; hours: HoursMap; members: { coach_id: string; name: string; paid: boolean; lessons?: number | null }[]; leaves?: TtLeave[]
  /** 출석부의 이름별 그 달 출석 수 */
  attended?: { coach_id: string; name: string; count: number }[]
}
/** 편집 대상: 같은 이름으로 이어진 칸 묶음(= 수업 하나) 또는 빈 칸 하나. names 는 시간표에 원래 적힌 이름(쉬는 회원 포함) */
interface Target { coachId: string; weekday: number; start: number; end: number; names: string[]; leaves: TtLeave[]
  /** 실제로 누른 칸의 시각 (쉬는 자리 안에서 그 시각부터 새 수업을 넣을 때 쓴다) */
  at?: number
}
type AwayMap = Record<string, TtLeave[]>
/**
 * 그 달에 실제로 보이는 한 칸.
 *   base: 시간표에 원래 적힌 이름, show: 그 달에 실제로 나오는 사람(쉬는 회원 빼고 임시 회원 더함),
 *   temps: 임시 회원, leaves: 이 칸에 걸린 휴원, sig: 이어진 칸인지 견줄 때 쓰는 값
 */
interface Cell { base: string[]; show: string[]; temps: string[]; leaves: TtLeave[]; sig: string }
type CellEdit = { start_min: number; names: string[] }
/** ym 달부터 cells 로 되돌린다 */
type Revert = { ym: number; cells: CellEdit[] }
type LeaveOps = {
  create: (name: string, returnYm: number | null) => void
  patch: (id: string, change: { return_ym?: number | null; sub_names?: string[]; add_sub?: string }) => void
  remove: (id: string) => void
}

const NO_LEAVES: TtLeave[] = []
function cellAt(slots: SlotMap, away: AwayMap, coachId: string, weekday: number, min: number): Cell | undefined {
  const k = slotKey(coachId, weekday, min)
  const base = slots[k], leaves = away[k]
  if (!base && !leaves) return undefined
  if (!leaves) return { base, show: base, temps: [], leaves: NO_LEAVES, sig: base.join('|') }
  const gone = leaves.map(l => l.name)
  const temps = Array.from(new Set(leaves.flatMap(l => l.sub_names)))
  const show = Array.from(new Set([...(base ?? []).filter(n => !gone.includes(n)), ...temps]))
  return { base: base ?? [], show, temps, leaves, sig: (base ?? []).join('|') + '#' + leaves.map(l => l.id + ':' + l.sub_names.join('|')).join(',') }
}
/** 시간표에서 이어 그릴지 견주는 값: 실제로 나오는 사람이 같으면 한 수업으로 잇는다 (쉬는 자리 위로 걸친 수업 포함) */
const visOf = (c: Cell | undefined) => c && (c.show.length ? 's:' + c.show.join('|') : c.sig)
const awayNames = (c: { leaves: TtLeave[] }) => Array.from(new Set(c.leaves.map(l => l.name))).join('·')
/** 칸에 마우스를 올렸을 때 보이는 설명 */
const cellTitle = (c: Cell) => c.leaves.length === 0 ? undefined
  : c.leaves.map(l => `${l.name} 휴원(${returnLabel(l)})${l.sub_names.length ? ' · 임시 ' + l.sub_names.join(', ') : ''}`).join(' / ')

const VIEWS = [
  { key: 'coach', label: '강사별 시간표' },
  { key: 'free', label: '빈 시간 찾기' },
  { key: 'leaves', label: '휴원·임시' },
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

const hoursKey = (coachId: string, weekday: number) => `${coachId}|${weekday}`

const PAY_LABEL: Record<PayState, string> = { paid: '결제 완료', unpaid: '미결제', unknown: '장부에 없음' }
const COUNT_TITLE = (c: LessonCount) => c.done === null ? `이달 ${c.total}회 결제`
  : `수업 ${c.done}회 / 결제 ${c.total}회` + (c.level === 'over' ? ' · 횟수 초과' : c.level === 'last' ? (c.done === c.total ? ' · 횟수를 다 썼습니다' : ' · 1회 남음') : '')
/** 이름 옆에 붙는 횟수 표시 */
const CountBadge = ({ c }: { c: LessonCount | null }) => c && <span className={'tt-cnt ' + c.level} title={COUNT_TITLE(c)}>{c.text}</span>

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
        setData({ coaches: d.coaches, slots, hours, members: d.members, leaves: d.leaves ?? [], attended: d.attended ?? [] })
      })
      .catch(e => { if (alive) { setData(null); setError((e as Error).message) } })
    return () => { alive = false }
  }, [tick, ym, src])

  useEffect(() => { if (data) cacheSet(`${ck}${ym.year}-${ym.month}`, data) }, [data, ym, ck])

  const lookup = useMemo(() => makePayLookup(data?.members ?? []), [data])
  const lessonOf = useMemo(() => makeLessonLookup(data?.members ?? [], data?.attended ?? []), [data])
  const viewYm = toYm(ym.year, ym.month)
  // 칸마다 그 달에 걸려 있는 휴원
  const away = useMemo(() => {
    const map: AwayMap = {}
    for (const l of data?.leaves ?? []) {
      for (let m = l.start_min; m < l.end_min; m += STEP) {
        const k = slotKey(l.coach_id, l.weekday, m)
        if (map[k]) map[k].push(l)
        else map[k] = [l]
      }
    }
    return map
  }, [data])
  const moveMonth = (delta: number) => {
    const d = new Date(ym.year, ym.month - 1 + delta, 1)
    const next = { year: d.getFullYear(), month: d.getMonth() + 1 }
    // 달마다 시간표가 다르므로 다른 달의 표를 잠깐이라도 보여주지 않는다
    setData(cacheGet<Data>(`${ck}${next.year}-${next.month}`) ?? null)
    setYm(next)
  }

  const failed = (e: unknown) => { alert((e as Error).message); setTick(t => t + 1) }

  /** 여러 칸을 한 번에 저장 (names 가 비면 칸을 비움). 보고 있는 달부터 적용되고 이전 달 시간표는 그대로다. */
  const saveCells = (cId: string, weekday: number, cells: { start_min: number; names: string[] }[], revert?: Revert) => {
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
    // revert: 쉬는 회원이 돌아오는 달부터는 원래대로 되돌린다 (그 전까지만 넣는 수업)
    api('/api/timetable/slots', 'PUT', { coach_id: cId, weekday, year: ym.year, month: ym.month, cells })
      .then(() => revert && api('/api/timetable/slots', 'PUT', { coach_id: cId, weekday, ...ymParts(revert.ym), cells: revert.cells }))
      .catch(failed)
  }

  const saveHours = (h: TtHours) => {
    edits.current++
    setData(prev => prev && { ...prev, hours: { ...prev.hours, [hoursKey(h.coach_id, h.weekday)]: h } })
    api('/api/timetable/hours', 'PUT', h).catch(failed)
  }

  /** 누른 칸이 속한 수업(같은 이름으로 이어진 칸 묶음)을 찾아 편집창을 연다 */
  const openCell = (cId: string, weekday: number, min: number) => {
    if (!data) return
    const c = cellAt(data.slots, away, cId, weekday, min)
    if (!c && !canEdit) return
    if (!c) return setTarget({ coachId: cId, weekday, start: min, end: min + STEP, names: [], leaves: NO_LEAVES })
    let start = min, end = min + STEP
    while (cellAt(data.slots, away, cId, weekday, start - STEP)?.sig === c.sig) start -= STEP
    while (cellAt(data.slots, away, cId, weekday, end)?.sig === c.sig) end += STEP
    setTarget({ coachId: cId, weekday, start, end, names: c.base, leaves: c.leaves, at: min })
  }

  /** 휴원 넣기·고치기·취소. 끝나면 창을 닫고 시간표를 다시 불러온다. */
  const leaveCall = (url: string, method: string, body?: unknown) => {
    edits.current++
    setTarget(null)
    api(url, method, body).catch(e => alert((e as Error).message)).finally(() => setTick(t => t + 1))
  }
  const leaveOps = (t: Target): LeaveOps => ({
    create: (name, returnYm) => leaveCall('/api/timetable/leaves', 'POST', {
      coach_id: t.coachId, weekday: t.weekday, start_min: t.start, end_min: t.end, name, from_ym: viewYm, return_ym: returnYm,
    }),
    patch: (id, change) => leaveCall('/api/timetable/leaves', 'PATCH', { id, ...change }),
    remove: id => leaveCall('/api/timetable/leaves?id=' + id, 'DELETE'),
  })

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
  const cell = (cId: string, weekday: number, min: number) => cellAt(data.slots, away, cId, weekday, min)
  // 선택한 강사의 미결제 회원 (이름 중복 제거). 쉬는 회원은 빼고 임시 회원은 넣는다.
  const unpaid = Array.from(new Set(
    WEEKDAYS.flatMap((_, wd) => SLOT_MINS.flatMap(m => cell(coach.id, wd, m)?.show ?? []))
      .filter(n => lookup(coach.id, n) === 'unpaid'),
  ))
  // 선택한 강사 회원 중 횟수가 1회 이하로 남았거나 넘긴 사람 (수업 기록을 적은 회원만 알 수 있다)
  const ending = new Map<string, LessonCount>()
  for (let wd = 0; wd < WEEKDAYS.length; wd++) for (const m of SLOT_MINS) {
    const c = cell(coach.id, wd, m)
    for (const n of c?.show ?? []) {
      const k = lessonOf(coach.id, n)
      if (k && k.level !== 'ok') ending.set(n, k)
    }
  }
  // 선택한 강사 자리 중 다음 달에 원래 회원이 돌아오는 곳
  const returning = (data.leaves ?? []).filter(l => l.coach_id === coach.id && l.return_ym === viewYm + 1)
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
      <span><i className="dot away" />휴원 자리</span>
      <span><span className="tt-cnt ok" style={{ marginLeft: 0, marginRight: 5, background: '#e5e7eb' }}>3/8</span>수업/결제 횟수</span>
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
                      const c = cell(coach.id, wd, min)
                      if (!c) {
                        const on = working(coach.id, wd, min)
                        return <td key={wd} className={on ? 'empty' : 'off'} onClick={() => openCell(coach.id, wd, min)} />
                      }
                      const vis = visOf(c)
                      const cont = visOf(cell(coach.id, wd, min - STEP)) === vis
                      // 휴원이 걸린 수업은 첫 칸에 지금 나오는 사람, 둘째 칸에 돌아올 사람을 적는다
                      const second = cont && visOf(cell(coach.id, wd, min - 2 * STEP)) !== vis
                      const single = !cont && visOf(cell(coach.id, wd, min + STEP)) !== vis
                      const main = c.show.length ? slotLabel(c.show) + (c.temps.length ? ' (임시)' : '') : `${awayNames(c)} 휴원`
                      const note = c.leaves.length === 0 ? '' : c.show.length ? `↩ ${awayNames(c)} ${returnLabel(c.leaves[0])}` : returnLabel(c.leaves[0])
                      const text = cont ? (second ? note : '') : single && note && c.show.length ? `${main} ${note}` : main
                      // 혼자 듣는 칸은 이름 옆에 횟수를 붙인다 (여러 명인 칸은 눌러서 본다)
                      const count = !cont && c.show.length === 1 ? lessonOf(coach.id, c.show[0]) : null
                      return (
                        <td key={wd} title={cellTitle(c)} onClick={() => openCell(coach.id, wd, min)}
                          className={'on ' + (c.show.length ? stateOf(coach.id, c.show) : 'away') + (c.leaves.length ? ' lv' : '') + (cont ? ' cont' : '') + (second ? ' note' : '')}>
                          {text}<CountBadge c={count} />
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {returning.length > 0 && (
            <div className="tt-return">
              <b>↩ 다음 달({ymLabel(viewYm + 1)}) 복귀 {returning.length}건</b>
              <span>
                {returning.map(l => `${l.name} (${WEEKDAYS[l.weekday]} ${hhmm(l.start_min)}${l.sub_names.length ? `, 임시 ${l.sub_names.join('·')} 종료` : ''})`).join(', ')}
              </span>
            </div>
          )}
          {ending.size > 0 && (
            <div className="tt-return">
              <b>🔔 재등록 안내 {ending.size}명 <span style={{ fontWeight: 400 }}>(결제한 횟수가 1회 이하로 남았거나 넘김)</span></b>
              <span>{Array.from(ending, ([n, k]) => `${n} ${k.text}`).join(', ')}</span>
            </div>
          )}
          <div className="tt-unpaid">
            <b>{coach.name} 강사 {ym.month}월 미결제 {unpaid.length}명</b>
            {unpaid.length > 0 && <span>{unpaid.join(', ')}</span>}
          </div>
          <p className="tt-hint">
            칸 색으로 그 달 결제 여부를 보여 줍니다(금액은 표시하지 않습니다). 칸을 누르면 이름과 결제 여부를 볼 수 있고, 여러 명이 든 칸은 한 명이라도 미결제면 빨갛게 보입니다.
            {' '}이름 옆 숫자는 결제할 때 적은 이달 수업 횟수이고, 수업 기록을 적은 회원은 &quot;수업한 횟수/결제 횟수&quot;로 보입니다(1회 이하로 남으면 주황, 넘기면 빨강). 여러 명인 칸은 눌러서 한 명씩 볼 수 있습니다.
            {' '}노란 줄이 있는 칸은 원래 회원이 쉬는 자리이고, 돌아오는 달이 되면 원래 회원이 다시 나타나고 임시 회원은 빠집니다.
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
          <FreeSummary data={data} day={day} minFree={minFree} working={working} cell={cell} />
          <div className="tt-scroll">
            <table className="tt-table">
              <thead><tr><th className="time">시간</th>{data.coaches.map(c => <th key={c.id}>{c.name}</th>)}</tr></thead>
              <tbody>
                {SLOT_MINS.map(min => (
                  <tr key={min} className={min % 60 === 0 ? 'hour' : ''}>
                    <th className="time">{hhmm(min)}</th>
                    {data.coaches.map(c => {
                      const x = cell(c.id, day, min)
                      if (x) {
                        const cont = cell(c.id, day, min - STEP)?.sig === x.sig
                        // 원래 회원이 쉬고 임시 회원도 없는 자리: 방학 동안만 쓸 수 있다
                        if (x.show.length === 0) {
                          return <td key={c.id} title={cellTitle(x)} className={'on away lv' + (cont ? ' cont' : '')} onClick={() => openCell(c.id, day, min)}>{cont ? '' : `${awayNames(x)} 휴원`}</td>
                        }
                        return (
                          <td key={c.id} title={cellTitle(x)} className={'on dim' + (x.leaves.length ? ' lv' : '') + (cont ? ' cont' : '')} onClick={() => openCell(c.id, day, min)}>
                            {cont ? '' : slotLabel(x.show) + (x.temps.length ? ' (임시)' : '')}
                          </td>
                        )
                      }
                      if (!working(c.id, day, min)) return <td key={c.id} className="off" />
                      return <td key={c.id} className="free" onClick={() => openCell(c.id, day, min)} />
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tt-hint">초록 칸이 비어 있는 시간입니다.{canEdit ? ' 초록 칸을 누르면 그 강사·시간에 바로 수업을 넣을 수 있습니다.' : ''} 노란 칸은 원래 회원이 쉬는 동안만 비는 자리로, 누르면 임시 회원을 넣을 수 있습니다.</p>
        </>
      )}

      {view === 'leaves' && (
        <LeavesList coaches={data.coaches} canEdit={canEdit} tick={tick} onChanged={() => { edits.current++; setTick(t => t + 1) }} />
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
          key={`${target.coachId}|${target.weekday}|${target.start}|${target.names.length ? 'edit' : 'new'}`}
          target={target}
          coachName={data.coaches.find(c => c.id === target.coachId)?.name ?? ''}
          suggestions={data.members.filter(m => m.coach_id === target.coachId).map(m => m.name)}
          cellOf={m => cellAt(data.slots, away, target.coachId, target.weekday, m)}
          readOnly={!canEdit}
          viewYm={viewYm}
          leaveOps={leaveOps(target)}
          stateOf={n => lookup(target.coachId, n)}
          countOf={n => lessonOf(target.coachId, n)}
          onClose={() => setTarget(null)}
          onNewAt={min => setTarget({ coachId: target.coachId, weekday: target.weekday, start: min, end: min + STEP, names: [], leaves: NO_LEAVES })}
          onSave={(cells, revert) => { saveCells(target.coachId, target.weekday, cells, revert); setTarget(null) }}
        />
      )}
    </Shell>
  )
}

function FreeSummary({ data, day, minFree, working, cell }: {
  data: Data; day: number; minFree: number; working: (c: string, wd: number, m: number) => boolean
  cell: (c: string, wd: number, m: number) => Cell | undefined
}) {
  return (
    <div className="tt-card" style={{ padding: '0.75rem 1rem', marginBottom: '0.75rem' }}>
      <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 6 }}>{WEEKDAYS[day]}요일 빈 시간</div>
      {data.coaches.map(c => {
        const free = SLOT_MINS.filter(m => working(c.id, day, m) && !cell(c.id, day, m))
        const ranges = toRanges(free).filter(([s, e]) => e - s >= minFree)
        // 원래 회원이 쉬는 동안만 비는 자리 (임시 회원도 아직 없는 곳)
        const held = toRanges(SLOT_MINS.filter(m => { const x = cell(c.id, day, m); return !!x && x.show.length === 0 }))
          .filter(([s, e]) => e - s >= minFree)
        const off = !SLOT_MINS.some(m => working(c.id, day, m))
        return (
          <div key={c.id} className="tt-free-row">
            <b>{c.name}</b>
            {off && held.length === 0 ? <span className="muted">쉬는 날</span>
              : ranges.length === 0 && held.length === 0 ? <span className="muted">빈 시간 없음</span>
              : ranges.map(([s, e]) => <span key={s} className="tt-chip free">{hhmm(s)}–{hhmm(e)}</span>)}
            {held.map(([s, e]) => <span key={'h' + s} className="tt-chip held" title="원래 회원이 쉬는 동안만 비는 자리">{hhmm(s)}–{hhmm(e)} 방학만</span>)}
          </div>
        )
      })}
    </div>
  )
}

/** 휴원·임시 목록: 지금 쉬고 있거나 앞으로 쉴 회원, 돌아오는 달, 그 자리에 임시로 들어온 회원 */
function LeavesList({ coaches, canEdit, tick, onChanged }: { coaches: TtCoach[]; canEdit: boolean; tick: number; onChanged: () => void }) {
  const [rows, setRows] = useState<TtLeave[] | null>(null)
  const [error, setError] = useState('')
  const now = new Date()
  const nowYm = toYm(now.getFullYear(), now.getMonth() + 1)

  useEffect(() => {
    let alive = true
    api('/api/timetable/leaves', 'GET')
      .then(d => { if (alive) { setRows(d); setError('') } })
      .catch(e => { if (alive) setError((e as Error).message) })
    return () => { alive = false }
  }, [tick])

  const act = (url: string, method: string, body?: unknown) => {
    api(url, method, body).catch(e => alert((e as Error).message)).finally(onChanged)
  }
  const comeBack = (l: TtLeave) => {
    if (!confirm(`${l.name} 님을 ${ymLabel(nowYm)}부터 복귀 처리할까요?${l.sub_names.length ? ` 임시 ${l.sub_names.join(', ')} 님은 ${ymLabel(nowYm)}부터 시간표에서 빠집니다.` : ''}`)) return
    if (nowYm <= l.from_ym) act('/api/timetable/leaves?id=' + l.id, 'DELETE')
    else act('/api/timetable/leaves', 'PATCH', { id: l.id, return_ym: nowYm })
  }
  const cancel = (l: TtLeave) => {
    if (!confirm(`${l.name} 님 휴원 기록을 지울까요? 쉬지 않은 것으로 돌아가고, 임시 회원도 함께 빠집니다.`)) return
    act('/api/timetable/leaves?id=' + l.id, 'DELETE')
  }

  if (error) return <div className="tt-error">{error}</div>
  if (!rows) return <div className="tt-empty">불러오는 중...</div>
  const coachName = (id: string) => coaches.find(c => c.id === id)?.name ?? '-'
  const badge = (l: TtLeave) => {
    if (l.return_ym === null) return <span className="tt-badge">복귀 미정</span>
    if (l.return_ym <= nowYm) return <span className="tt-badge done">이번 달 복귀</span>
    if (l.return_ym === nowYm + 1) return <span className="tt-badge soon">다음 달 복귀</span>
    return <span className="tt-badge">{ymLabel(l.return_ym)} 복귀</span>
  }

  return (
    <>
      <div className="tt-card" style={{ overflowX: 'auto' }}>
        <table className="tt-table plain list">
          <thead>
            <tr><th>쉬는 회원</th><th>강사</th><th>수업 시간</th><th>쉬는 기간</th><th>임시 회원</th><th>메모</th>{canEdit && <th style={{ width: 150 }} />}</tr>
          </thead>
          <tbody>
            {rows.map(l => (
              <tr key={l.id}>
                <td className="who" style={{ fontWeight: 700 }}>{l.name}</td>
                <td data-label="강사">{coachName(l.coach_id)}</td>
                <td data-label="수업">{WEEKDAYS[l.weekday]} {hhmm(l.start_min)}–{hhmm(l.end_min)}</td>
                <td data-label="쉬는 기간" className="wide">{ymLabel(l.from_ym)}부터 {badge(l)}</td>
                <td data-label="임시" className="wide">{l.sub_names.length ? l.sub_names.join(', ') : <span className="muted">없음</span>}</td>
                {l.memo ? <td data-label="메모" className="wide" style={{ whiteSpace: 'normal' }}>{l.memo}</td> : <td className="blank" />}
                {canEdit && (
                  <td className="wide act">
                    {(l.return_ym === null || l.return_ym > nowYm) && <button className="tt-btn sm" onClick={() => comeBack(l)}>복귀 처리</button>}{' '}
                    <button className="tt-btn sm danger" onClick={() => cancel(l)}>기록 삭제</button>
                  </td>
                )}
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={canEdit ? 7 : 6} className="muted" style={{ padding: '2rem' }}>쉬고 있는 회원이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="tt-hint">
        돌아오는 달이 되면 따로 손대지 않아도 원래 회원이 시간표에 다시 나타나고 임시 회원은 빠집니다.
        {canEdit ? ' 휴원은 시간표에서 수업을 누른 뒤 이름 옆의 "휴원"으로 넣고, 예약금 입력 화면에서도 함께 넣을 수 있습니다.' : ''}
      </p>
    </>
  )
}

/** 수업 넣기 / 이름 고치기 / 빼기 창 */
function Editor({ target, coachName, suggestions, cellOf, readOnly, viewYm, leaveOps, stateOf, countOf, onClose, onNewAt, onSave }: {
  target: Target; coachName: string; suggestions: string[]; cellOf: (min: number) => Cell | undefined
  readOnly: boolean; viewYm: number; leaveOps: LeaveOps; stateOf: (name: string) => PayState
  countOf: (name: string) => LessonCount | null
  onClose: () => void; onNewAt: (min: number) => void; onSave: (cells: CellEdit[], revert?: Revert) => void
}) {
  const isNew = target.names.length === 0
  const [names, setNames] = useState<string[]>(target.names)
  const [text, setText] = useState('')
  const [length, setLength] = useState(isNew ? STEP : target.end - target.start)
  const [leaveFor, setLeaveFor] = useState<string | null>(null)   // 휴원 처리하려는 이름
  const [returnYm, setReturnYm] = useState<number | null>(null)
  const [subText, setSubText] = useState<Record<string, string>>({})
  const [onlyTillReturn, setOnlyTillReturn] = useState(true)   // 쉬는 자리에 걸친 새 수업을 복귀 전까지만 넣을지
  const onLeave = (n: string) => target.leaves.some(l => l.name === n)
  // 누른 칸이 아무도 나오지 않는 쉬는 자리면, 그 시각부터 따로 새 수업을 넣을 수 있다
  const freeAt = !isNew && target.at !== undefined && cellOf(target.at)?.show.length === 0 ? target.at : null
  // 이 쉬는 자리 안에서 새 수업을 시작할 수 있는 시각들
  const freeStarts: number[] = []
  if (freeAt !== null) for (let m = target.start; m < target.end; m += STEP) if (cellOf(m)?.show.length === 0) freeStarts.push(m)
  // 새 수업의 시작 시각 (창에서 바꿀 수 있다)
  const [newStart, setNewStart] = useState(target.start)
  const start = isNew ? newStart : target.start
  const startOptions = isNew ? SLOT_MINS.filter(m => m === start || !cellOf(m)?.show.length) : []
  const monthOptions = (from: number, count: number, keep?: number | null) => {
    const list: number[] = []
    for (let i = 0; i < count; i++) list.push(from + i)
    if (keep && !list.includes(keep)) list.push(keep)
    return list.sort((a, b) => a - b).map(v => <option key={v} value={v}>{ymLabel(v)}</option>)
  }
  /** 쉬고 있는 회원을 시간표에서 빼려는 것이면 한 번 더 묻는다 (빼면 복귀해도 나타나지 않는다) */
  const okToDrop = (next: string[]) => {
    const lost = target.leaves.filter(l => target.names.includes(l.name) && !next.includes(l.name))
    if (lost.length === 0) return true
    return confirm(`${lost.map(l => `${l.name}(${returnLabel(l)})`).join(', ')} 님이 돌아올 자리입니다.\n시간표에서 빼면 복귀하는 달에도 나타나지 않습니다. 그래도 뺄까요?`)
  }

  // 새 수업이 뒤 칸의 다른 수업과 겹치지 않는 최대 길이. 원래 회원이 쉬고 아무도 안 나오는 칸은 빈 칸처럼 쓸 수 있다.
  let room = 0
  if (isNew) {
    for (let m = start; m < DAY_END && !cellOf(m)?.show.length; m += STEP) room += STEP
  }
  const useLength = isNew ? Math.min(length, room) : target.end - target.start
  // 새 수업이 걸치는 쉬는 자리
  const heldMins: number[] = []
  if (isNew) for (let m = start; m < start + useLength; m += STEP) if (cellOf(m)) heldMins.push(m)
  const heldLeaves = Array.from(new Set(heldMins.flatMap(m => cellOf(m)?.leaves ?? [])))
  // 걸친 휴원 중 가장 먼저 돌아오는 달 (하나라도 복귀 미정이면 정할 수 없다)
  const backYm = heldLeaves.length > 0 && heldLeaves.every(l => l.return_ym !== null) ? Math.min(...heldLeaves.map(l => l.return_ym as number)) : null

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
    if (pending.length === 0 || !okToDrop(pending)) return
    if (heldMins.length === 0) return onSave(cellsFor(start, start + useLength, pending))
    // 쉬는 자리에 걸친 칸은 원래 이름을 남기고 그 위에 얹는다 (원래 회원이 돌아올 자리를 지운다)
    const cells: CellEdit[] = [], back: CellEdit[] = []
    for (let m = start; m < start + useLength; m += STEP) {
      const base = cellOf(m)?.base ?? []
      cells.push({ start_min: m, names: Array.from(new Set([...base, ...pending])) })
      back.push({ start_min: m, names: base })
    }
    onSave(cells, backYm !== null && backYm > viewYm && onlyTillReturn ? { ym: backYm, cells: back } : undefined)
  }
  const addSub = (l: TtLeave) => {
    const v = (subText[l.id] ?? '').trim()
    if (v) leaveOps.patch(l.id, { add_sub: v })
  }
  const comeBack = (l: TtLeave) => {
    if (!confirm(`${l.name} 님을 ${ymLabel(viewYm)}부터 복귀 처리할까요?${l.sub_names.length ? ` 임시 ${l.sub_names.join(', ')} 님은 ${ymLabel(viewYm)}부터 빠집니다.` : ''}`)) return
    if (viewYm <= l.from_ym) leaveOps.remove(l.id)
    else leaveOps.patch(l.id, { return_ym: viewYm })
  }

  return (
    <div className="tt-overlay" onClick={onClose}>
      <div className="tt-modal" onClick={e => e.stopPropagation()}>
        <div className="tt-modal-head">
          <div>
            <div style={{ fontWeight: 700 }}>{coachName} · {WEEKDAYS[target.weekday]}요일</div>
            <div className="muted" style={{ fontSize: '0.8rem' }}>
              {hhmm(start)}–{hhmm(start + useLength)} ({useLength}분){pending.length > 1 ? ` · 그룹 ${pending.length}명` : ''}
            </div>
          </div>
          <button className="tt-x" onClick={onClose} aria-label="닫기">×</button>
        </div>

        <div className="tt-names">
          {names.length === 0 && <span className="muted" style={{ fontSize: '0.85rem' }}>아래에 회원명을 입력하세요</span>}
          {names.map(n => onLeave(n) ? (
            <span key={n} className="tt-chip away" title="쉬는 중">
              {n}
              <small>휴원</small>
              {!readOnly && <button onClick={() => setNames(prev => prev.filter(x => x !== n))} aria-label={`${n} 빼기`}>×</button>}
            </span>
          ) : (
            <span key={n} className={'tt-chip ' + stateOf(n)} title={PAY_LABEL[stateOf(n)]}>
              {n}
              <small>{PAY_LABEL[stateOf(n)]}</small>
              <CountBadge c={countOf(n)} />
              {!readOnly && target.names.includes(n) && (
                <button className="word" onClick={() => { setLeaveFor(n); setReturnYm(null) }}>휴원</button>
              )}
              {!readOnly && <button onClick={() => setNames(prev => prev.filter(x => x !== n))} aria-label={`${n} 빼기`}>×</button>}
            </span>
          ))}
        </div>

        {freeAt !== null && !readOnly && (
          <div className="tt-leave" style={{ background: '#f0fdf4', borderColor: '#bbf7d0', color: '#14532d' }}>
            <div><b>이 자리에 다른 수업 넣기</b> · 시작할 시각을 고르세요 <span className="muted">(다음 창에서도 바꿀 수 있습니다)</span></div>
            <div className="tt-leave-row">
              {freeStarts.map(m => (
                <button key={m} className={'tt-btn' + (m === freeAt ? ' primary' : '')} onClick={() => onNewAt(m)}>{hhmm(m)}부터</button>
              ))}
            </div>
          </div>
        )}

        {leaveFor && !readOnly && (
          <div className="tt-leave">
            <div><b>{leaveFor}</b> 님을 {ymLabel(viewYm)}부터 휴원 처리합니다. 자리는 그대로 맡아 둡니다.</div>
            <div className="tt-leave-row">
              <span className="muted">돌아오는 달</span>
              <select className="tt-select" value={returnYm ?? ''} onChange={e => setReturnYm(e.target.value ? Number(e.target.value) : null)}>
                <option value="">미정</option>
                {monthOptions(viewYm + 1, 12)}
              </select>
              <button className="tt-btn" style={{ marginLeft: 'auto' }} onClick={() => setLeaveFor(null)}>취소</button>
              <button className="tt-btn primary" onClick={() => leaveOps.create(leaveFor, returnYm)}>휴원 처리</button>
            </div>
          </div>
        )}

        {target.leaves.map(l => (
          <div key={l.id} className="tt-leave">
            <div><b>🏖 {l.name}</b> 휴원 · {ymLabel(l.from_ym)}부터 · <b>{returnLabel(l)}</b></div>
            {l.memo && <div className="muted" style={{ fontSize: '0.78rem' }}>{l.memo}</div>}
            <div className="tt-leave-row">
              <span className="muted">임시</span>
              {l.sub_names.length === 0 && <span className="muted">아직 없음</span>}
              {l.sub_names.map(n => (
                <span key={n} className={'tt-chip ' + stateOf(n)} title={PAY_LABEL[stateOf(n)]}>
                  {n}
                  <small>{PAY_LABEL[stateOf(n)]}</small>
                  <CountBadge c={countOf(n)} />
                  {!readOnly && <button onClick={() => leaveOps.patch(l.id, { sub_names: l.sub_names.filter(x => x !== n) })} aria-label={`임시 ${n} 빼기`}>×</button>}
                </span>
              ))}
            </div>
            {!readOnly && (<>
              <div className="tt-leave-row">
                <input className="tt-input" list="tt-members" placeholder={`${l.name} 님이 쉬는 동안만 들어올 회원명`} value={subText[l.id] ?? ''}
                  onChange={e => setSubText(prev => ({ ...prev, [l.id]: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addSub(l) } }} />
                <button className="tt-btn" disabled={!(subText[l.id] ?? '').trim()} onClick={() => addSub(l)}>임시로 넣기</button>
              </div>
              <div className="tt-leave-row">
                <span className="muted">돌아오는 달</span>
                <select className="tt-select" value={l.return_ym ?? ''} onChange={e => leaveOps.patch(l.id, { return_ym: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">미정</option>
                  {monthOptions(Math.max(l.from_ym, viewYm) + 1, 12, l.return_ym)}
                </select>
                <button className="tt-btn" style={{ marginLeft: 'auto' }} onClick={() => comeBack(l)}>{ymLabel(viewYm)}부터 복귀</button>
                <button className="tt-btn danger" onClick={() => { if (confirm(`${l.name} 님 휴원 기록을 지울까요? 쉬지 않은 것으로 돌아가고 임시 회원도 함께 빠집니다.`)) leaveOps.remove(l.id) }}>휴원 취소</button>
              </div>
            </>)}
          </div>
        ))}

        {!readOnly && (<>
        <div style={{ display: 'flex', gap: 6 }}>
          <input className="tt-input" autoFocus list="tt-members" placeholder="회원명 (여러 명은 쉼표로)" value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (text.trim()) addName(); else save() } }} />
          <datalist id="tt-members">{suggestions.map(s => <option key={s} value={s} />)}</datalist>
          <button className="tt-btn" disabled={!text.trim()} onClick={addName}>+ 추가</button>
        </div>
        {target.leaves.length > 0 && (
          <div className="tt-hint">여기에 넣는 이름은 정규 회원이라 {awayNames(target)} 님이 돌아온 뒤에도 같은 칸에 남습니다. 방학 동안만이면 위의 &quot;임시로 넣기&quot;를 쓰세요.</div>
        )}

        {heldLeaves.length > 0 && (
          <div className="tt-leave" style={{ marginTop: 10, marginBottom: 0 }}>
            <div>
              이 수업은 <b>{toRanges(heldMins).map(([s, e]) => `${hhmm(s)}–${hhmm(e)}`).join(', ')}</b>에
              {' '}{heldLeaves.map(l => `${l.name}(${returnLabel(l)})`).filter((v, i, a) => a.indexOf(v) === i).join(', ')} 님이 쉬는 자리와 겹칩니다.
            </div>
            {backYm !== null && backYm > viewYm ? (
              <label className="tt-leave-row" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={onlyTillReturn} onChange={e => setOnlyTillReturn(e.target.checked)} />
                <span>{ymLabel(backYm)} 복귀 전까지만 넣기 <span className="muted">(끄면 복귀한 뒤에도 같은 시간에 함께 남습니다)</span></span>
              </label>
            ) : (
              <div className="muted" style={{ fontSize: '0.78rem' }}>복귀하는 달이 정해지지 않아 따로 뺄 때까지 계속 남습니다.</div>
            )}
          </div>
        )}

        {isNew && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
            <span className="muted" style={{ fontSize: '0.8rem' }}>시작 시각</span>
            <select className="tt-select" value={start} onChange={e => setNewStart(Number(e.target.value))}>
              {startOptions.map(m => <option key={m} value={m}>{hhmm(m)}{cellOf(m) ? ' (휴원 자리)' : ''}</option>)}
            </select>
          </div>
        )}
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
          {!isNew && <button className="tt-btn danger" onClick={() => { if (okToDrop([])) onSave(cellsFor(target.start, target.end, [])) }}>수업 빼기</button>}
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
.tt-cnt { display: inline-block; margin-left: 4px; padding: 0 5px; border-radius: 9999px; background: rgba(255,255,255,.75); color: #1f2937; font-size: 0.86em; font-weight: 700; line-height: 1.5; font-variant-numeric: tabular-nums; }
.tt-cnt.last { background: #fdba74; color: #7c2d12; }
.tt-cnt.over { background: #dc2626; color: white; }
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
.tt-btn.sm { padding: 0.25rem 0.6rem; font-size: 0.78rem; }
.tt-table td.on.away { background: repeating-linear-gradient(45deg, #fef9c3, #fef9c3 6px, #fefce8 6px, #fefce8 12px); color: #854d0e; border-bottom-color: #fef9c3; font-weight: 600; }
.tt-table td.on.lv { box-shadow: inset 3px 0 0 #eab308; }
.tt-table td.on.note { font-weight: 500; font-size: 0.92em; }
.tt-table.list td, .tt-table.list th { padding: 0 8px; }
.dot.away { background: #fde047; }
.tt-chip.away { background: #fef9c3; color: #854d0e; }
.tt-chip.held { background: #fef9c3; color: #854d0e; font-variant-numeric: tabular-nums; }
.tt-chip button.word { font-size: 0.7rem; font-weight: 700; opacity: 1; border: 1px solid currentColor; border-radius: 9999px; padding: 0 6px; line-height: 1.5; }
.tt-leave { background: #fefce8; border: 1.5px solid #fde68a; border-radius: 0.75rem; padding: 0.625rem 0.75rem; margin-bottom: 0.75rem; font-size: 0.85rem; color: #713f12; display: flex; flex-direction: column; gap: 6px; }
.tt-leave-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 0.8rem; }
.tt-return { margin-top: 0.625rem; background: #fefce8; border: 1.5px solid #fde68a; border-radius: 0.75rem; padding: 0.625rem 0.875rem; font-size: 0.85rem; color: #713f12; display: flex; flex-direction: column; gap: 4px; }
.tt-badge { display: inline-block; margin-left: 4px; font-size: 0.72rem; font-weight: 700; padding: 1px 8px; border-radius: 9999px; background: #f3f4f6; color: #4b5563; }
.tt-badge.soon { background: #fef3c7; color: #92400e; }
.tt-badge.done { background: #dcfce7; color: #166534; }
@media (max-width: 640px) { .tt-body { padding: 0.75rem 0.5rem 3rem; } .tt-table { font-size: 0.7rem; } .tt-table th.time { width: 2.9rem; } }
/* 좁은 화면에서는 휴원·임시 목록을 표 대신 한 사람씩 묶어 보여 준다 */
@media (max-width: 640px) {
  .tt-table.list, .tt-table.list tbody { display: block; }
  .tt-table.list thead { display: none; }
  .tt-table.list tr { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 0.75rem 0.875rem; border-bottom: 1px solid #f3f4f6; }
  .tt-table.list tr:last-child { border-bottom: 0; }
  .tt-table.list td { display: block; height: auto; border: 0; padding: 0; text-align: left; white-space: normal; overflow: visible; font-size: 0.85rem; }
  .tt-table.list td.who { font-size: 0.95rem; }
  .tt-table.list td.wide { flex-basis: 100%; }
  .tt-table.list td.blank { display: none; }
  .tt-table.list td.act { margin-top: 4px; }
  .tt-table.list td[data-label]::before { content: attr(data-label); color: #9ca3af; font-weight: 500; margin-right: 6px; }
  .tt-table.list td[colspan] { flex-basis: 100%; text-align: center; }
}
`
