'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { WEEKDAYS, TtCoach, hhmm } from '@/lib/timetable'
import {
  AttMove, AttRecord, AttStatus, Enrollment, GroupClass, GroupTime, MakeupSrc,
  addDays, classKey, dateOf, dateStr, daysIn, enrolledOn, parseDate, recKey, rosterOn, shortDate, weekdayOf,
} from '@/lib/attendance'
import { cacheGet, cacheSet } from '@/lib/screenCache'

type RecMap = Record<string, AttRecord>
interface Data { coaches: TtCoach[]; classes: GroupClass[]; enrollments: Enrollment[]; canManage: boolean; records: RecMap; moves: AttMove[]
  groupTimes: GroupTime[]; kioskPath: string | null
}
/** makeup: 다른 반에서 온 아이가 어느 날 수업 대신 온 것인지 (안 주면 서버가 같은 날 자기 수업으로 저절로 잇는다) */
type Mark = { name: string; status: AttStatus | null; makeup?: MakeupSrc | null }
/** 보강으로 대신할 수 있는 수업 하나. state: 결석으로 적힘 / 아직 체크 안 함 / 아직 오지 않은 날 */
type Source = MakeupSrc & { state: 'absent' | 'none' | 'future' }
type View = 'day' | 'month' | 'manage'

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

const timeLabel = (c: { start_min: number; end_min: number }) => `${hhmm(c.start_min)}~${hhmm(c.end_min)}`

/** 그룹 수업 출석부. 강사는 자기 수업만, 운영자·결제담당은 모든 강사의 수업이 내려온다. */
export default function AttendanceApp({ home, today }: { home: string; today: string }) {
  const [date, setDate] = useState(today)
  const [view, setView] = useState<View>('day')
  const { year, month } = parseDate(date)!
  const ymKey = `att:${home}:${year}-${month}`
  const [loaded, setLoaded] = useState<{ key: string; value: Data } | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const edits = useRef(0)   // 늦게 도착한 예전 응답이 방금 체크한 내용을 덮지 않게 한다
  const data = loaded?.key === ymKey ? loaded.value : cacheGet<Data>(ymKey) ?? null

  useEffect(() => {
    let alive = true
    const editsAtStart = edits.current
    api(`/api/attendance?year=${year}&month=${month}`, 'GET')
      .then(d => {
        if (!alive || edits.current !== editsAtStart) return
        const records: RecMap = {}
        for (const r of d.records as AttRecord[]) records[recKey(r.date, r.coach_id, r.start_min, r.name)] = r
        const value: Data = { coaches: d.coaches, classes: d.classes, enrollments: d.enrollments ?? [], canManage: !!d.can_manage, records, moves: d.moves, groupTimes: d.group_times ?? [], kioskPath: d.kiosk_path ?? null }
        setError('')
        setLoaded({ key: ymKey, value })
      })
      .catch(e => { if (alive) setError((e as Error).message) })
    return () => { alive = false }
  }, [tick, year, month, ymKey])

  useEffect(() => { if (loaded) cacheSet(loaded.key, loaded.value) }, [loaded])

  const coachName = useMemo(() => new Map((data?.coaches ?? []).map(c => [c.id, c.name])), [data])
  const manyCoaches = (data?.coaches.length ?? 0) > 1
  /**
   * 자기 반이 아닌 수업에 가서 출석한 기록. 내가 볼 수 있는 수업은 화면의 기록에서 바로 뽑고(방금 체크한 것 포함),
   * 볼 수 없는 강사의 수업은 서버가 알려 준 것을 쓴다.
   */
  const moves = useMemo(() => {
    if (!data) return []
    const own = Object.values(data.records).filter(r => r.is_guest && r.status === 'present')
      .map(r => ({
        date: r.date, name: r.name, coach_id: r.coach_id, start_min: r.start_min, coach_name: coachName.get(r.coach_id) ?? '',
        makeup_date: r.makeup_date, makeup_coach_id: r.makeup_coach_id, makeup_start_min: r.makeup_start_min,
      }))
    return [...data.moves.filter(m => !coachName.has(m.coach_id)), ...own]
  }, [data, coachName])
  const linkedTo = (m: AttMove, s: MakeupSrc) => m.makeup_date === s.date && m.makeup_coach_id === s.coach_id && m.makeup_start_min === s.start_min
  /**
   * 이 날 이 수업 대신 다른 수업에 가서 출석했는지(보강).
   * 연결된 기록을 먼저 찾고, 연결을 고르지 않은 기록은 같은 날 다른 수업에 간 경우만 이 수업을 대신한 것으로 본다.
   */
  const movedTo = (c: GroupClass, d: string, name: string) =>
    moves.find(m => m.name === name && linkedTo(m, { date: d, coach_id: c.coach_id, start_min: c.start_min }))
    ?? moves.find(m => m.name === name && m.makeup_date === null && m.date === d && !(m.coach_id === c.coach_id && m.start_min === c.start_min))
  /** "17:30 수업으로"(같은 날) 또는 "12/21 16:00 수업으로 보강"(다른 날) */
  const moveLabel = (m: AttMove, d: string) =>
    `${m.date === d ? '' : shortDate(m.date) + ' '}${hhmm(m.start_min)}${manyCoaches || !coachName.has(m.coach_id) ? ' ' + m.coach_name : ''} 수업으로${m.date === d ? '' : ' 보강'}`
  /** name 이 d 날 c 수업에 보강으로 왔을 때 대신할 수 있는 수업들: 같은 달, 자기 명단에 있고, 아직 출석하지 않았고, 다른 보강에 쓰지 않은 날 */
  const sources = (c: GroupClass, d: string, name: string): Source[] => {
    if (!data) return []
    const out: Source[] = []
    for (let n = 1; n <= daysIn(year, month); n++) {
      const sd = dateStr(year, month, n), wd = weekdayOf(year, month, n)
      for (const o of data.classes) {
        if (o.weekday !== wd || (sd === d && classKey(o) === classKey(c))) continue
        if (!rosterOn(o, sd, data.enrollments).includes(name)) continue
        const r = data.records[recKey(sd, o.coach_id, o.start_min, name)]
        if (r?.status === 'present') continue
        const src = { date: sd, coach_id: o.coach_id, start_min: o.start_min }
        if (moves.some(m => m.name === name && linkedTo(m, src) && !(m.date === d && m.coach_id === c.coach_id && m.start_min === c.start_min))) continue
        out.push({ ...src, state: r ? 'absent' : sd > today ? 'future' : 'none' })
      }
    }
    return out
  }

  const save = (c: GroupClass, d: string, marks: Mark[]) => {
    if (!marks.length) return
    edits.current++
    setLoaded(prev => {
      const base = prev?.key === ymKey ? prev.value : data
      if (!base) return prev
      const records = { ...base.records }
      for (const m of marks) {
        const k = recKey(d, c.coach_id, c.start_min, m.name)
        if (m.status === null) delete records[k]
        else {
          records[k] = {
            date: d, coach_id: c.coach_id, start_min: c.start_min, name: m.name, status: m.status, is_guest: !rosterOn(c, d, base.enrollments).includes(m.name),
            makeup_date: m.makeup?.date ?? null, makeup_coach_id: m.makeup?.coach_id ?? null, makeup_start_min: m.makeup?.start_min ?? null,
          }
        }
      }
      return { key: ymKey, value: { ...base, records } }
    })
    // 다른 반 아이를 넣거나 뺀 뒤에는 서버가 정한 보강 연결을 다시 받아 온다
    const guestChange = marks.some(m => !rosterOn(c, d, data?.enrollments ?? []).includes(m.name))
    api('/api/attendance', 'PUT', { date: d, coach_id: c.coach_id, start_min: c.start_min, marks })
      .then(() => { if (guestChange) setTick(t => t + 1) })
      .catch(e => { alert((e as Error).message); setTick(t => t + 1) })
  }

  const body = () => {
    if (!data) return error ? <div className="at-error">{error}</div> : <div className="at-empty">불러오는 중…</div>
    if (view === 'day') {
      return <DayView data={data} date={date} today={today} setDate={setDate} save={save} movedTo={movedTo} moveLabel={moveLabel} sources={sources}
        coachName={coachName} manyCoaches={manyCoaches} />
    }
    if (view === 'manage' && data.canManage) {
      return <ManageView data={data} today={today} coachName={coachName} onChanged={() => setTick(t => t + 1)} />
    }
    return <MonthView data={data} year={year} month={month} today={today} movedTo={movedTo}
      coachName={coachName} manyCoaches={manyCoaches}
      moveMonth={delta => {
        const d = new Date(year, month - 1 + delta, 1)
        const first = dateOf(d)
        setDate(first.slice(0, 7) === today.slice(0, 7) ? today : first)
      }}
      openDay={d => { setDate(d); setView('day') }} />
  }

  return (
    <div className="at-wrap">
      <style>{CSS}</style>
      <div className="at-top">
        <Link href={home} className="at-back">‹</Link>
        <h1>그룹 출석부</h1>
      </div>
      <div className="at-tabs">
        <button className={view === 'day' ? 'on' : ''} onClick={() => setView('day')}>출석 체크</button>
        <button className={view === 'month' ? 'on' : ''} onClick={() => setView('month')}>월별 출석부</button>
        {data?.canManage && <button className={view === 'manage' ? 'on' : ''} onClick={() => setView('manage')}>학생 넣기·기간</button>}
      </div>
      <div className="at-body">
        {data && error && <div className="at-error" style={{ marginBottom: '0.75rem' }}>{error}</div>}
        {body()}
      </div>
    </div>
  )
}

interface Shared {
  data: Data; today: string
  movedTo: (c: GroupClass, d: string, name: string) => AttMove | undefined
  coachName: Map<string, string>; manyCoaches: boolean
}

function DayView({ data, date, today, setDate, save, movedTo, moveLabel, sources, coachName, manyCoaches }: Shared & {
  date: string; setDate: (d: string) => void
  save: (c: GroupClass, d: string, marks: Mark[]) => void
  moveLabel: (m: AttMove, d: string) => string
  sources: (c: GroupClass, d: string, name: string) => Source[]
}) {
  const { year, month, day } = parseDate(date)!
  const wd = weekdayOf(year, month, day)
  const [adding, setAdding] = useState('')   // "다른 반 아이" 고르는 창이 열린 수업
  const [q, setQ] = useState('')
  const [picking, setPicking] = useState('')   // 대신할 날짜를 고르는 중인 아이 (수업|이름)
  const classes = data.classes.filter(c => c.weekday === wd)
  const groupDays = new Set(data.classes.map(c => c.weekday))

  /** 그룹 수업이 있는 가장 가까운 날로 옮긴다 (없으면 하루씩) */
  const step = (dir: 1 | -1) => {
    let d = date
    for (let i = 0; i < 7; i++) {
      d = addDays(d, dir)
      const p = parseDate(d)!
      if (groupDays.size === 0 || groupDays.has(weekdayOf(p.year, p.month, p.day))) break
    }
    if (d > today) d = today
    setAdding(''); setQ('')
    setDate(d)
  }

  return (
    <>
      <div className="at-bar">
        <button className="at-nav" onClick={() => step(-1)} aria-label="이전 수업일">‹</button>
        <div className="at-date">{month}월 {day}일 ({WEEKDAYS[wd]}){date === today ? ' · 오늘' : ''}</div>
        <button className="at-nav" onClick={() => step(1)} disabled={date >= today} aria-label="다음 수업일">›</button>
        <input type="date" className="at-input" value={date} max={today}
          onChange={e => { if (parseDate(e.target.value) && e.target.value <= today) { setAdding(''); setDate(e.target.value) } }} />
        {date !== today && <button className="at-pill" onClick={() => { setAdding(''); setDate(today) }}>오늘</button>}
      </div>

      {classes.length === 0 && <div className="at-empty">이 날은 그룹 수업이 없습니다.{data.canManage && <><br />“학생 넣기·기간”에서 그룹 수업을 만들 수 있습니다.</>}</div>}

      {classes.map(c => {
        const key = classKey(c)
        const names = rosterOn(c, date, data.enrollments)   // 시간표 명단 + 그 날 기간 등록된 학생
        const until = new Map(enrolledOn(c, date, data.enrollments).map(e => [e.name, e.until_date]))
        const rec = (name: string) => data.records[recKey(date, c.coach_id, c.start_min, name)]
        const guests = Object.values(data.records)
          .filter(r => r.date === date && r.coach_id === c.coach_id && r.start_min === c.start_min && !names.includes(r.name))
          .map(r => r.name).sort((a, b) => a.localeCompare(b, 'ko'))
        const present = names.filter(n => rec(n)?.status === 'present').length + guests.length
        const unchecked = names.filter(n => !rec(n) && !movedTo(c, date, n))
        const cycle = (name: string) => {
          const s = rec(name)?.status
          save(c, date, [{ name, status: !s ? 'present' : s === 'present' ? 'absent' : null }])
        }

        // 다른 반 아이 후보: 내가 볼 수 있는 그룹 수업의 아이들 중 이 반 명단·오늘 추가분에 없는 아이
        const where = new Map<string, string[]>()
        for (const o of data.classes) {
          for (const n of o.names) {
            if (names.includes(n) || guests.includes(n)) continue
            const label = `${WEEKDAYS[o.weekday]} ${hhmm(o.start_min)}`
            const list = where.get(n)
            if (list) { if (!list.includes(label)) list.push(label) }
            else where.set(n, [label])
          }
        }
        for (const e of data.enrollments) {
          if (names.includes(e.name) || guests.includes(e.name)) continue
          const labels = e.weekdays.map(w => `${WEEKDAYS[w]} ${hhmm(e.start_min)}`)
          const list = where.get(e.name) ?? []
          where.set(e.name, Array.from(new Set([...list, ...labels])))
        }
        const sameDay = (n: string) => data.classes.some(o => o.weekday === wd && rosterOn(o, date, data.enrollments).includes(n)) ? 0 : 1
        const term = q.trim()
        const candidates = Array.from(where.keys())
          .filter(n => !term || n.includes(term))
          .sort((a, b) => sameDay(a) - sameDay(b) || a.localeCompare(b, 'ko'))
        const typed = term && term.length <= 40 && !names.includes(term) && !guests.includes(term) && !where.has(term) ? term : ''
        // 오늘 자기 수업이 있으면 그 수업 대신(시간만 옮겨 옴). 없으면 넣은 뒤 어느 날 수업 대신인지 고르게 한다.
        const addGuest = (name: string) => {
          const today1 = sources(c, date, name).find(x => x.date === date)
          save(c, date, [today1 ? { name, status: 'present', makeup: { date: today1.date, coach_id: today1.coach_id, start_min: today1.start_min } } : { name, status: 'present' }])
          setQ(''); setAdding('')
          setPicking(today1 ? '' : `${key}|${name}`)
        }
        const pickName = picking.startsWith(key + '|') && guests.includes(picking.slice(key.length + 1)) ? picking.slice(key.length + 1) : ''
        const pickRec = pickName ? rec(pickName) : undefined
        const srcLabel = (x: MakeupSrc) => {
          const p = parseDate(x.date)!
          return `${x.date === date ? '오늘' : `${shortDate(x.date)}(${WEEKDAYS[weekdayOf(p.year, p.month, p.day)]})`} ${hhmm(x.start_min)}${manyCoaches ? ' ' + (coachName.get(x.coach_id) ?? '') : ''}`
        }

        return (
          <div key={key} className="at-card">
            <div className="at-card-head">
              <div>
                <b>{timeLabel(c)}</b>
                {manyCoaches && <span className="at-coach">{coachName.get(c.coach_id)} 강사</span>}
              </div>
              <div className="at-count">출석 <b>{present}</b> / {names.length + guests.length}명</div>
            </div>
            <div className="at-chips">
              {names.map(n => {
                const s = rec(n)?.status
                // 결석으로 적혔어도 다른 날 보강으로 메웠으면 보강으로 보여 준다
                const mv = s === 'present' ? undefined : movedTo(c, date, n)
                return (
                  <button key={n} className={'at-chip ' + (mv ? 'moved' : s ?? 'none')} onClick={() => cycle(n)}>
                    <span className="mark">{mv ? (mv.date === date ? '→' : '보') : s === 'present' ? '○' : s === 'absent' ? '×' : ''}</span>
                    <span className="nm">{n}</span>
                    {mv && <span className="sub">{moveLabel(mv, date)}</span>}
                    {!mv && until.get(n) && <span className="sub">{shortDate(until.get(n)!)}까지</span>}
                  </button>
                )
              })}
              {guests.map(n => (
                <button key={'g' + n} className={'at-chip guest' + (rec(n)?.makeup_date ? '' : ' warn')}
                  onClick={() => { setAdding(''); setPicking(picking === `${key}|${n}` ? '' : `${key}|${n}`) }}>
                  <span className="mark">○</span>
                  <span className="nm">{n}</span>
                  <span className="sub">{rec(n)?.makeup_date
                    ? `${srcLabel({ date: rec(n)!.makeup_date!, coach_id: rec(n)!.makeup_coach_id ?? '', start_min: rec(n)!.makeup_start_min ?? 0 })} 수업 대신`
                    : '⚠ 대신할 날짜 고르기'}</span>
                </button>
              ))}
            </div>
            {pickName && (
              <div className="at-add">
                <b className="at-pick-title">{pickName} — 어느 날 수업 대신 온 건가요?</b>
                <div className="at-cands">
                  {sources(c, date, pickName).map(x => {
                    const on = pickRec?.makeup_date === x.date && pickRec.makeup_coach_id === x.coach_id && pickRec.makeup_start_min === x.start_min
                    return (
                      <button key={x.date + classKey(x)} className={'at-cand' + (on ? ' on' : '')}
                        onClick={() => { save(c, date, [{ name: pickName, status: 'present', makeup: { date: x.date, coach_id: x.coach_id, start_min: x.start_min } }]); setPicking('') }}>
                        {srcLabel(x)}<small>{on ? '선택됨' : x.state === 'absent' ? '결석' : x.state === 'future' ? '아직 안 온 날' : '체크 안 함'}</small>
                      </button>
                    )
                  })}
                  {sources(c, date, pickName).length === 0 && <span className="at-none">이 달에 대신할 수 있는 수업이 없습니다. (이 학생의 정해진 수업이 없거나 모두 출석·보강했습니다)</span>}
                </div>
                <div className="at-actions">
                  {pickRec?.makeup_date && <button className="at-pill" onClick={() => { save(c, date, [{ name: pickName, status: 'present', makeup: null }]); setPicking('') }}>연결 풀기</button>}
                  <button className="at-del" style={{ marginLeft: 0 }} onClick={() => { if (confirm(`${pickName} — 이 수업에서 뺄까요?`)) { save(c, date, [{ name: pickName, status: null }]); setPicking('') } }}>이 수업에서 빼기</button>
                  <button className="at-pill" onClick={() => setPicking('')}>닫기</button>
                </div>
              </div>
            )}
            <div className="at-actions">
              {unchecked.length > 0 && (
                <button className="at-pill on" onClick={() => save(c, date, unchecked.map(name => ({ name, status: 'present' as const })))}>
                  {unchecked.length === names.length ? '전원 출석' : `남은 ${unchecked.length}명 출석`}
                </button>
              )}
              <button className="at-pill" onClick={() => { setAdding(adding === key ? '' : key); setQ(''); setPicking('') }}>
                {adding === key ? '닫기' : '＋ 다른 반 아이'}
              </button>
            </div>
            {adding === key && (
              <div className="at-add">
                <input className="at-input" style={{ width: '100%' }} placeholder="이름 검색 또는 직접 입력" value={q} onChange={e => setQ(e.target.value)} autoFocus />
                <div className="at-cands">
                  {candidates.slice(0, 60).map(n => (
                    <button key={n} className="at-cand" onClick={() => addGuest(n)}>
                      {n}<small>{where.get(n)!.join(' · ')}</small>
                    </button>
                  ))}
                  {typed && <button className="at-cand new" onClick={() => addGuest(typed)}>“{typed}” 직접 추가</button>}
                  {candidates.length === 0 && !typed && <span className="at-none">{term ? '찾는 이름이 없습니다' : '추가할 수 있는 아이가 없습니다. 이름을 직접 입력하세요.'}</span>}
                </div>
              </div>
            )}
          </div>
        )
      })}

      {classes.length > 0 && (
        <p className="at-hint">
          이름을 누를 때마다 출석(○) → 결석(×) → 체크 안 함 순으로 바뀌고, 누르는 즉시 저장됩니다.
          다른 시간·다른 날에서 온 아이는 “＋ 다른 반 아이”로 넣고, 어느 날 수업 대신인지 고르세요(같은 달 안에서). 그 날 수업은 결석이 아니라 보강으로 표시됩니다.
          태블릿에서 직접 누른 아이는 파란 칸을 눌러 날짜를 골라 주세요.
          반을 아예 옮긴 아이는 시간표에서 이름을 옮기면 명단이 바뀝니다.
        </p>
      )}
    </>
  )
}

function MonthView({ data, year, month, today, movedTo, coachName, manyCoaches, moveMonth, openDay }: Shared & {
  year: number; month: number
  moveMonth: (delta: number) => void; openDay: (d: string) => void
}) {
  const isThisMonth = dateStr(year, month, 1).slice(0, 7) === today.slice(0, 7)
  const ordered = sheetsOf(data)

  return (
    <>
      <div className="at-bar">
        <button className="at-nav" onClick={() => moveMonth(-1)} aria-label="이전 달">‹</button>
        <div className="at-date">{year}년 {month}월</div>
        <button className="at-nav" onClick={() => moveMonth(1)} disabled={isThisMonth} aria-label="다음 달">›</button>
        <button className="at-pill" style={{ marginLeft: 'auto' }} onClick={() => window.print()}>🖨 인쇄</button>
      </div>

      {ordered.length === 0 && <div className="at-empty">이 달에는 그룹 수업이 없습니다.</div>}

      {ordered.map(list => {
        const head = list[0]
        const byWd = new Map(list.map(c => [c.weekday, c]))
        const dates: { date: string; day: number; wd: number; cls: GroupClass }[] = []
        for (let d = 1; d <= daysIn(year, month); d++) {
          const wd = weekdayOf(year, month, d)
          const cls = byWd.get(wd)
          if (cls) dates.push({ date: dateStr(year, month, d), day: d, wd, cls })
        }
        // 이 달에 하루라도 이 수업에 걸리는 기간 등록
        const enrolled = data.enrollments.filter(e => dates.some(d => enrolledOn(d.cls, d.date, [e]).length > 0))
        const fixed = new Set(list.flatMap(c => c.names))
        const roster = Array.from(new Set([...fixed, ...enrolled.map(e => e.name)]))
        const lastDay = (name: string) => {
          const ends = enrolled.filter(e => e.name === name).map(e => e.until_date)
          // 시간표에 적힌 회원이거나 끝나는 날이 없는 등록이 있으면 표시하지 않는다
          return fixed.has(name) || ends.includes(null) ? null : (ends as string[]).sort().pop() ?? null
        }
        const rec = (date: string, name: string) => data.records[recKey(date, head.coach_id, head.start_min, name)]
        const extra = Array.from(new Set(dates.flatMap(d => Object.values(data.records)
          .filter(r => r.date === d.date && r.coach_id === head.coach_id && r.start_min === head.start_min && !roster.includes(r.name))
          .map(r => r.name)))).sort((a, b) => a.localeCompare(b, 'ko'))
        const days = Array.from(byWd.keys()).sort((a, b) => a - b).map(w => WEEKDAYS[w]).join('·')

        const row = (name: string, guest: boolean) => {
          let present = 0, absent = 0, madeUp = 0
          const cells = dates.map(d => {
            const r = rec(d.date, name)
            if (r?.status === 'present') {
              present++
              if (!r.is_guest) return <td key={d.date} className="p">○</td>
              return r.makeup_date
                ? <td key={d.date} className="g" title={`${shortDate(r.makeup_date)} ${hhmm(r.makeup_start_min ?? 0)} 수업 대신 옴`}>○</td>
                : <td key={d.date} className="g u" title="어느 날 수업 대신인지 아직 고르지 않음">○?</td>
            }
            const onRoster = rosterOn(d.cls, d.date, data.enrollments).includes(name)
            // 결석으로 적혔거나 아직 오지 않은 날이라도 다른 날 보강으로 메웠으면 보강으로 센다
            const mv = onRoster || r ? movedTo(d.cls, d.date, name) : undefined
            if (mv) { madeUp++; return <td key={d.date} className="m" title={`${shortDate(mv.date)} ${hhmm(mv.start_min)} ${mv.coach_name} 수업으로 ${mv.date === d.date ? '옮겨서 출석' : '보강'}`}>{mv.date === d.date ? '→' : '보'}</td> }
            if (r?.status === 'absent') { absent++; return <td key={d.date} className="a">×</td> }
            if (!onRoster) return <td key={d.date} className="x">·</td>
            return <td key={d.date} />
          })
          return (
            <tr key={(guest ? 'g' : 'r') + name}>
              <th className="name">{name}{guest && <small>다른 반</small>}{!guest && lastDay(name) && <small className="till">~{shortDate(lastDay(name)!)}</small>}</th>
              {cells}
              <td className="sum">{present}{!guest && madeUp > 0 && <small>+{madeUp}</small>}</td>
              <td className="sum">{guest ? '' : absent}</td>
            </tr>
          )
        }

        return (
          <div key={classKey(head)} className="at-sheet">
            <div className="at-sheet-head">
              <b>{hhmm(head.start_min)} 수업</b>
              <span>{days}요일{manyCoaches ? ` · ${coachName.get(head.coach_id)} 강사` : ''} · {year}년 {month}월</span>
            </div>
            <div className="at-scroll">
              <table className="at-table">
                <thead>
                  <tr>
                    <th className="name">이름</th>
                    {dates.map(d => (
                      <th key={d.date} className={d.date > today ? 'future' : 'day'} onClick={() => { if (d.date <= today) openDay(d.date) }}>
                        {d.day}<small>{WEEKDAYS[d.wd]}</small>
                      </th>
                    ))}
                    <th className="sum">출석</th>
                    <th className="sum">결석</th>
                  </tr>
                </thead>
                <tbody>
                  {roster.map(n => row(n, false))}
                  {extra.map(n => row(n, true))}
                </tbody>
              </table>
            </div>
          </div>
        )
      })}

      {ordered.length > 0 && (
        <p className="at-hint">
          ○ 출석 · × 결석 · → 그날 다른 시간으로 옮겨서 출석 · 보 = 다른 날 보강으로 메운 수업 · 파란 ○ = 다른 수업 대신 와서 들은 날(○? 는 대신할 날짜를 아직 안 고름)
          · 점(·)은 그 요일 명단에 없는 날, 빈칸은 아직 체크하지 않은 날입니다.
          출석 옆 +숫자는 다른 수업으로 가서 메운 횟수입니다. 날짜를 누르면 그 날 출석 체크 화면으로 갑니다.
        </p>
      )}
    </>
  )
}

/** 출석부 한 장 = 강사 × 시작시각 (요일이 달라도 같은 시각이면 한 장). 시각 → 강사 순 */
function sheetsOf(data: Data): GroupClass[][] {
  const sheets = new Map<string, GroupClass[]>()
  for (const c of data.classes) {
    const k = classKey(c)
    const list = sheets.get(k)
    if (list) list.push(c)
    else sheets.set(k, [c])
  }
  const coachOrder = new Map(data.coaches.map((c, i) => [c.id, i]))
  return Array.from(sheets.values())
    .sort((a, b) => a[0].start_min - b[0].start_min || (coachOrder.get(a[0].coach_id) ?? 0) - (coachOrder.get(b[0].coach_id) ?? 0))
}

interface GroupForm { editing: boolean; coach_id: string; start: string; end: string; weekdays: number[] }
const toMin = (t: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN }

interface EnrollForm { key: string; name: string; weekdays: number[]; from: string; until: string }

/** 학생을 그룹 수업에 넣기: 무슨 요일에, 며칠부터 며칠까지. 운영자·결제담당만 쓴다. */
function ManageView({ data, today, coachName, onChanged }: {
  data: Data; today: string; coachName: Map<string, string>; onChanged: () => void
}) {
  const [list, setList] = useState<Enrollment[] | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [form, setForm] = useState<EnrollForm | null>(null)
  const [gform, setGform] = useState<GroupForm | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    api('/api/attendance/enrollments', 'GET')
      .then(d => { if (alive) { setError(''); setList(d as Enrollment[]) } })
      .catch(e => { if (alive) setError((e as Error).message) })
    return () => { alive = false }
  }, [tick])

  const run = (p: Promise<unknown>, after?: () => void) => {
    setBusy(true)
    p.then(() => { after?.(); setTick(t => t + 1); onChanged() })
      .catch(e => alert((e as Error).message))
      .finally(() => setBusy(false))
  }
  const sheets = sheetsOf(data)
  const known = Array.from(new Set([...data.classes.flatMap(c => c.names), ...(list ?? []).map(e => e.name)])).sort((a, b) => a.localeCompare(b, 'ko'))
  const sheetKeys = new Set(sheets.map(s => classKey(s[0])))
  const orphans = (list ?? []).filter(e => !sheetKeys.has(classKey(e)))

  if (error) return <div className="at-error">{error}</div>
  if (!list) return <div className="at-empty">불러오는 중…</div>

  const row = (e: Enrollment, days: number[]) => {
    const ended = e.until_date !== null && e.until_date < today
    const toggle = (wd: number) => {
      const next = e.weekdays.includes(wd) ? e.weekdays.filter(d => d !== wd) : [...e.weekdays, wd]
      if (next.length === 0) { alert('요일을 모두 빼려면 “지우기”를 누르세요'); return }
      run(api('/api/attendance/enrollments', 'PATCH', { id: e.id, weekdays: next }))
    }
    return (
      <div key={e.id} className={'at-row' + (ended ? ' ended' : '')}>
        <b>{e.name}{ended && <small>끝남</small>}</b>
        <div className="days">
          {Array.from(new Set([...days, ...e.weekdays])).sort((a, b) => a - b).map(wd => (
            <button key={wd} className={'at-pill sm' + (e.weekdays.includes(wd) ? ' on' : '')} disabled={busy} onClick={() => toggle(wd)}>{WEEKDAYS[wd]}</button>
          ))}
        </div>
        <label className="until">
          {shortDate(e.from_date)}부터
          <input type="date" className="at-input" value={e.until_date ?? ''} min={e.from_date} disabled={busy}
            onChange={ev => run(api('/api/attendance/enrollments', 'PATCH', { id: e.id, until_date: ev.target.value || null }))} />
          까지
        </label>
        <button className="at-del" disabled={busy}
          onClick={() => { if (confirm(`${e.name} 학생의 등록을 지울까요?\n이미 적은 출석 기록은 남습니다.`)) run(api(`/api/attendance/enrollments?id=${e.id}`, 'DELETE')) }}>지우기</button>
      </div>
    )
  }

  return (
    <>
      {sheets.length === 0 && <div className="at-empty" style={{ padding: '2rem 1rem' }}>아직 그룹 수업이 없습니다.<br />아래 “＋ 그룹 수업 만들기”로 수업 시간부터 만들어 주세요.</div>}
      <datalist id="at-known">{known.map(n => <option key={n} value={n} />)}</datalist>

      {sheets.map(s => {
        const head = s[0], key = classKey(head)
        const days = s.map(c => c.weekday).sort((a, b) => a - b)
        const mine = list.filter(e => classKey(e) === key)
        const f = form?.key === key ? form : null
        const gt = data.groupTimes.find(g => classKey(g) === key)   // 직접 만든 수업이면 고치거나 지울 수 있다
        return (
          <div key={key} className="at-card">
            <div className="at-card-head">
              <div>
                <b>{hhmm(head.start_min)} 수업</b>
                <span className="at-coach">{hhmm(head.start_min)}~{hhmm(head.end_min)} · {days.map(d => WEEKDAYS[d]).join('·')}요일 · {coachName.get(head.coach_id)} 강사</span>
              </div>
              <div className="at-count">기간 등록 <b>{mine.length}</b>명</div>
            </div>
            {mine.map(e => row(e, days))}
            {!f && (
              <div className="at-actions">
                <button className="at-pill" onClick={() => setForm({ key, name: '', weekdays: days, from: today, until: '' })}>＋ 학생 넣기</button>
                {gt && <button className="at-pill" onClick={() => setGform({ editing: true, coach_id: gt.coach_id, start: hhmm(gt.start_min), end: hhmm(gt.end_min), weekdays: gt.weekdays })}>수업 요일·시간 고치기</button>}
                {gt && <button className="at-del" disabled={busy} onClick={() => { if (confirm(`${hhmm(gt.start_min)} 수업을 지울까요?\n넣어 둔 학생 등록과 출석 기록은 남습니다.`)) run(api(`/api/attendance/groups?id=${gt.id}`, 'DELETE')) }}>수업 지우기</button>}
              </div>
            )}
            {f && (
              <div className="at-add">
                <div className="at-form">
                  <label>학생 이름
                    <input className="at-input" list="at-known" value={f.name} autoFocus onChange={e => setForm({ ...f, name: e.target.value })} />
                  </label>
                  <label>요일
                    <div className="days">
                      {days.map(wd => (
                        <button key={wd} type="button" className={'at-pill sm' + (f.weekdays.includes(wd) ? ' on' : '')}
                          onClick={() => setForm({ ...f, weekdays: f.weekdays.includes(wd) ? f.weekdays.filter(d => d !== wd) : [...f.weekdays, wd] })}>{WEEKDAYS[wd]}</button>
                      ))}
                    </div>
                  </label>
                  <label>첫 수업일
                    <input type="date" className="at-input" value={f.from} onChange={e => setForm({ ...f, from: e.target.value })} />
                  </label>
                  <label>마지막 수업일
                    <input type="date" className="at-input" value={f.until} min={f.from} onChange={e => setForm({ ...f, until: e.target.value })} />
                  </label>
                </div>
                <div className="at-actions">
                  <button className="at-pill on" disabled={busy || !f.name.trim() || f.weekdays.length === 0 || !f.from}
                    onClick={() => run(api('/api/attendance/enrollments', 'POST', {
                      coach_id: head.coach_id, start_min: head.start_min, name: f.name.trim(), weekdays: f.weekdays, from_date: f.from, until_date: f.until || null,
                    }), () => setForm(null))}>저장</button>
                  <button className="at-pill" onClick={() => setForm(null)}>취소</button>
                </div>
              </div>
            )}
          </div>
        )
      })}

      <div className="at-card">
        <div className="at-card-head"><div><b>그룹 수업 시간</b><span className="at-coach">시간표와 따로, 담당 강사·요일·시각으로 만듭니다</span></div></div>
        {!gform && (
          <div className="at-actions" style={{ marginTop: 0 }}>
            <button className="at-pill on" onClick={() => setGform({ editing: false, coach_id: data.coaches[0]?.id ?? '', start: '16:00', end: '17:30', weekdays: [0, 1, 2, 3, 4] })}>＋ 그룹 수업 만들기</button>
          </div>
        )}
        {gform && (
          <>
            <div className="at-form">
              <label>담당 강사
                <select className="at-input" value={gform.coach_id} disabled={gform.editing} onChange={e => setGform({ ...gform, coach_id: e.target.value })}>
                  {data.coaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label>시작
                <input type="time" step={300} className="at-input" value={gform.start} disabled={gform.editing}
                  onChange={e => { const m = toMin(e.target.value); setGform({ ...gform, start: e.target.value, end: Number.isNaN(m) || m + 90 > 1440 ? gform.end : hhmm(m + 90) }) }} />
              </label>
              <label>끝
                <input type="time" step={300} className="at-input" value={gform.end} onChange={e => setGform({ ...gform, end: e.target.value })} />
              </label>
              <label>요일
                <div className="days">
                  {WEEKDAYS.map((d, wd) => (
                    <button key={d} type="button" className={'at-pill sm' + (gform.weekdays.includes(wd) ? ' on' : '')}
                      onClick={() => setGform({ ...gform, weekdays: gform.weekdays.includes(wd) ? gform.weekdays.filter(x => x !== wd) : [...gform.weekdays, wd] })}>{d}</button>
                  ))}
                </div>
              </label>
            </div>
            <div className="at-actions">
              <button className="at-pill on" disabled={busy || !gform.coach_id || gform.weekdays.length === 0 || !(toMin(gform.end) > toMin(gform.start))}
                onClick={() => run(api('/api/attendance/groups', 'POST', {
                  coach_id: gform.coach_id, start_min: toMin(gform.start), end_min: toMin(gform.end), weekdays: gform.weekdays,
                }), () => setGform(null))}>{gform.editing ? '고친 내용 저장' : '수업 만들기'}</button>
              <button className="at-pill" onClick={() => setGform(null)}>취소</button>
            </div>
          </>
        )}
      </div>

      {data.kioskPath && (
        <div className="at-card">
          <div className="at-card-head"><div><b>태블릿 출석 화면</b><span className="at-coach">아이가 자기 이름을 눌러 출석</span></div></div>
          <p className="at-hint" style={{ margin: '0 0 0.75rem' }}>
            입구에 둘 태블릿에서 아래 화면을 한 번 열어 두세요. 로그인 없이 열리고, 출석 누르기 말고는 아무것도 할 수 없습니다.
            수업 시작 30분 전부터 끝날 때까지 그 수업 명단이 저절로 뜹니다. 주소를 아는 사람은 누구나 열 수 있으니 밖에 공유하지 마세요.
          </p>
          <div className="at-actions" style={{ marginTop: 0 }}>
            <a className="at-pill on" href={data.kioskPath} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>태블릿 화면 열기</a>
            <button className="at-pill" onClick={() => { navigator.clipboard?.writeText(location.origin + data.kioskPath).then(() => setCopied(true)).catch(() => alert(location.origin + data.kioskPath)) }}>{copied ? '복사됨 ✓' : '주소 복사'}</button>
          </div>
        </div>
      )}

      {orphans.length > 0 && (
        <div className="at-card">
          <div className="at-card-head"><div><b>시간표에서 없어진 수업</b><span className="at-coach">이 달 시간표에 그룹 수업이 없어 명단에 나오지 않습니다</span></div></div>
          {orphans.map(e => row(e, []))}
        </div>
      )}

      {sheets.length > 0 && (
        <p className="at-hint">
          여기서 넣은 학생은 첫 수업일부터 마지막 수업일까지, 고른 요일에만 그 수업 명단에 나옵니다. 마지막 수업일이 지나면 명단에서 저절로 빠집니다.
          마지막 수업일을 비워 두면 지울 때까지 계속 나옵니다. 요일 버튼과 날짜는 누르는 즉시 저장됩니다.
          시간표에서 2명 이상이 든 칸도 그룹 수업으로 나오고, 거기 적힌 회원은 따로 넣지 않아도 명단에 나옵니다.
        </p>
      )}
    </>
  )
}

const CSS = `
.at-wrap { background: #f9fafb; min-height: 100vh; color: #111827; }
.at-top { background: white; border-bottom: 1.5px solid #f3f4f6; padding: 0.875rem 1.25rem; display: flex; align-items: center; gap: 0.875rem; }
.at-top h1 { font-size: 1.15rem; font-weight: 700; margin: 0; }
.at-back { color: #9ca3af; text-decoration: none; font-size: 1.4rem; line-height: 1; }
.at-tabs { background: white; border-bottom: 1.5px solid #f3f4f6; padding: 0 1rem; display: flex; gap: 0.25rem; position: sticky; top: 0; z-index: 30; }
.at-tabs button { border: 0; background: none; padding: 0.75rem; font-size: 0.875rem; font-weight: 600; color: #6b7280; cursor: pointer; white-space: nowrap; border-bottom: 2.5px solid transparent; }
.at-tabs button.on { color: #15803d; border-bottom-color: #16A34A; }
.at-body { padding: 1rem 1.25rem 3rem; max-width: 1100px; margin: 0 auto; }
.at-error { background: #fef2f2; border: 1.5px solid #fecaca; color: #b91c1c; border-radius: 0.75rem; padding: 0.875rem 1rem; font-size: 0.85rem; font-weight: 700; }
.at-empty { text-align: center; padding: 4rem 1rem; color: #9ca3af; font-size: 0.9rem; line-height: 1.7; }
.at-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-bottom: 0.875rem; }
.at-date { font-size: 1.05rem; font-weight: 700; min-width: 9.5rem; text-align: center; }
.at-nav { width: 2.25rem; height: 2.25rem; border-radius: 9999px; border: 1.5px solid #e5e7eb; background: white; font-size: 1.2rem; line-height: 1; color: #4b5563; cursor: pointer; }
.at-nav:disabled { opacity: .3; cursor: default; }
.at-pill { padding: 0.45rem 0.9rem; border-radius: 9999px; border: 1.5px solid #e5e7eb; background: white; font-size: 0.85rem; font-weight: 600; color: #4b5563; cursor: pointer; white-space: nowrap; }
.at-pill.on { background: #16A34A; border-color: #16A34A; color: white; }
.at-input { padding: 0.45rem 0.625rem; border: 1.5px solid #e5e7eb; border-radius: 0.625rem; font-size: 0.875rem; background: white; color: #111827; box-sizing: border-box; }
.at-card { background: white; border: 1.5px solid #f3f4f6; border-radius: 0.875rem; padding: 1rem; margin-bottom: 0.875rem; box-shadow: 0 1px 3px rgba(0,0,0,.04); }
.at-card-head { display: flex; align-items: baseline; justify-content: space-between; gap: 0.5rem; margin-bottom: 0.75rem; }
.at-card-head b { font-size: 1.05rem; }
.at-coach { margin-left: 0.5rem; font-size: 0.8rem; color: #6b7280; font-weight: 600; }
.at-count { font-size: 0.8rem; color: #6b7280; white-space: nowrap; }
.at-count b { font-size: 1rem; color: #15803d; }
.at-chips { display: grid; grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr)); gap: 0.5rem; }
.at-chip { display: grid; grid-template-columns: 1.5rem 1fr; align-items: center; column-gap: 0.25rem; min-height: 3.25rem; padding: 0.5rem 0.625rem; border-radius: 0.75rem; border: 1.5px solid #e5e7eb; background: white; color: #111827; cursor: pointer; text-align: left; font-family: inherit; }
.at-chip .mark { font-size: 1.15rem; font-weight: 700; text-align: center; grid-row: span 2; }
.at-chip .nm { font-size: 0.95rem; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.at-chip .sub { font-size: 0.68rem; color: #6b7280; grid-column: 2; }
.at-chip.none .nm { color: #4b5563; }
.at-chip.present { background: #dcfce7; border-color: #16A34A; }
.at-chip.present .mark { color: #15803d; }
.at-chip.absent { background: #fee2e2; border-color: #ef4444; }
.at-chip.absent .mark { color: #b91c1c; }
.at-chip.moved { background: #fef3c7; border-color: #f59e0b; }
.at-chip.moved .mark { color: #b45309; }
.at-chip.guest { background: #dbeafe; border-color: #3b82f6; }
.at-chip.guest .mark { color: #1d4ed8; }
.at-chip.guest.warn { border-style: dashed; border-color: #f59e0b; background: #fffbeb; }
.at-chip.guest.warn .sub { color: #b45309; font-weight: 700; }
.at-pick-title { font-size: 0.9rem; }
.at-cand.on { background: #dbeafe; border-color: #3b82f6; }
.at-table td.g.u { color: #b45309; background: #fffbeb; }
.at-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.75rem; }
.at-add { margin-top: 0.75rem; padding-top: 0.75rem; border-top: 1.5px dashed #e5e7eb; }
.at-cands { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.6rem; max-height: 14rem; overflow: auto; }
.at-cand { padding: 0.4rem 0.7rem; border-radius: 0.625rem; border: 1.5px solid #e5e7eb; background: #f9fafb; font-size: 0.875rem; font-weight: 700; color: #111827; cursor: pointer; font-family: inherit; }
.at-cand small { margin-left: 0.4rem; font-size: 0.68rem; font-weight: 500; color: #9ca3af; }
.at-cand.new { border-style: dashed; border-color: #3b82f6; color: #1d4ed8; background: white; }
.at-none { font-size: 0.8rem; color: #9ca3af; }
.at-pill.sm { padding: 0.25rem 0.6rem; font-size: 0.8rem; }
.at-pill:disabled { opacity: .5; cursor: default; }
.at-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.75rem; padding: 0.6rem 0; border-top: 1px solid #f3f4f6; font-size: 0.85rem; }
.at-row > b { min-width: 5rem; font-size: 0.95rem; }
.at-row > b small { margin-left: 0.35rem; font-size: 0.68rem; font-weight: 600; color: #9ca3af; }
.at-row.ended > b { color: #9ca3af; }
.at-row .days, .at-form .days { display: flex; flex-wrap: wrap; gap: 0.3rem; }
.at-row .until { display: flex; align-items: center; gap: 0.35rem; color: #4b5563; }
.at-actions .at-del { margin-left: 0; }
.at-del { margin-left: auto; border: 0; background: none; color: #b91c1c; font-size: 0.8rem; font-weight: 600; cursor: pointer; padding: 0.25rem 0.4rem; }
.at-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: 0.75rem; }
.at-form label { display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.75rem; font-weight: 600; color: #6b7280; }
.at-table th.name small.till { color: #b45309; }
.at-hint { font-size: 0.78rem; color: #6b7280; line-height: 1.7; margin: 0.5rem 0 0; }
.at-sheet { background: white; border: 1.5px solid #f3f4f6; border-radius: 0.875rem; margin-bottom: 1rem; overflow: hidden; }
.at-sheet-head { padding: 0.75rem 1rem; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.6rem; border-bottom: 1.5px solid #f3f4f6; }
.at-sheet-head b { font-size: 1rem; }
.at-sheet-head span { font-size: 0.8rem; color: #6b7280; }
.at-scroll { overflow-x: auto; }
.at-table { border-collapse: separate; border-spacing: 0; font-size: 0.82rem; }
.at-table th, .at-table td { border-right: 1px solid #f3f4f6; border-bottom: 1px solid #f3f4f6; height: 2rem; min-width: 2rem; padding: 0 0.25rem; text-align: center; white-space: nowrap; }
.at-table thead th { background: #f9fafb; color: #4b5563; font-weight: 700; height: 2.6rem; line-height: 1.15; }
.at-table thead th small { display: block; font-size: 0.65rem; font-weight: 500; color: #9ca3af; }
.at-table thead th.day { cursor: pointer; }
.at-table thead th.future { color: #d1d5db; }
.at-table th.name { position: sticky; left: 0; z-index: 1; background: white; text-align: left; padding: 0 0.75rem; min-width: 5.5rem; font-weight: 700; }
.at-table thead th.name { background: #f9fafb; }
.at-table th.name small { margin-left: 0.35rem; font-size: 0.65rem; font-weight: 600; color: #1d4ed8; }
.at-table td.p { color: #15803d; font-weight: 700; }
.at-table td.g { color: #1d4ed8; font-weight: 700; background: #eff6ff; }
.at-table td.a { color: #b91c1c; font-weight: 700; background: #fef2f2; }
.at-table td.m { color: #b45309; font-weight: 700; background: #fffbeb; }
.at-table td.x { color: #d1d5db; }
.at-table .sum { min-width: 2.75rem; font-weight: 700; background: #f9fafb; }
.at-table td.sum small { margin-left: 0.15rem; font-size: 0.68rem; color: #b45309; }
@media print {
  .at-top, .at-tabs, .at-bar, .at-hint { display: none !important; }
  .at-wrap { background: white; min-height: 0; }
  .at-body { padding: 0; max-width: none; }
  .at-sheet { border: 0; border-radius: 0; break-inside: avoid; margin-bottom: 1.5rem; }
  .at-scroll { overflow: visible; }
  .at-table { width: 100%; font-size: 0.72rem; }
  .at-table th, .at-table td { border: 1px solid #9ca3af; min-width: 0; }
  .at-table th.name { position: static; }
}
`
