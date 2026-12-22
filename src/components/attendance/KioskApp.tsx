'use client'

import { useEffect, useRef, useState } from 'react'
import { WEEKDAYS, hhmm } from '@/lib/timetable'
import { parseDate, weekdayOf } from '@/lib/attendance'

interface KClass { coach_id: string; coach_name: string; start_min: number; end_min: number; names: string[]; present: string[] }
interface KData { date: string; now_min: number; open_before: number; classes: KClass[]; everyone: string[] }

const keyOf = (c: { coach_id: string; start_min: number }) => `${c.coach_id}|${c.start_min}`
/** "16:00" → "4시", "17:30" → "5시 30분" */
const kidTime = (min: number) => {
  const h = Math.floor(min / 60), m = min % 60
  return `${h > 12 ? h - 12 : h}시${m ? ` ${m}분` : ''}`
}

/** 태블릿 셀프 출석: 아이가 자기 이름을 누르면 출석. 수업 시작 30분 전부터 수업이 끝날 때까지 그 수업 명단이 뜬다. */
export default function KioskApp({ accessKey }: { accessKey: string }) {
  const [data, setData] = useState<KData | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null)
  const [others, setOthers] = useState('')   // "다른 시간 친구" 창이 열린 수업
  const [q, setQ] = useState('')
  const edits = useRef(0)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    let alive = true
    const editsAtStart = edits.current
    fetch(`/api/kiosk?key=${encodeURIComponent(accessKey)}`)
      .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d?.error ?? '불러오지 못했습니다'); return d as KData })
      .then(d => { if (alive && edits.current === editsAtStart) { setError(''); setData(d) } })
      .catch(e => { if (alive) setError((e as Error).message) })
    return () => { alive = false }
  }, [tick, accessKey])

  // 시간이 지나면 다음 수업 명단으로 저절로 바뀌고, 선생님이 고친 출석도 따라온다
  useEffect(() => {
    const t = setInterval(() => setTick(n => n + 1), 20000)
    return () => clearInterval(t)
  }, [])

  const say = (text: string, bad = false) => {
    setToast({ text, bad })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2500)
  }

  const check = (c: KClass, name: string, on: boolean) => {
    edits.current++
    setData(prev => prev && {
      ...prev,
      classes: prev.classes.map(x => keyOf(x) !== keyOf(c) ? x
        : { ...x, present: on ? Array.from(new Set([...x.present, name])) : x.present.filter(n => n !== name) }),
    })
    setOthers(''); setQ('')
    if (on) say(`○ ${name} 출석!`)
    fetch('/api/kiosk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: accessKey, coach_id: c.coach_id, start_min: c.start_min, name, on }) })
      .then(async r => { if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error ?? '저장하지 못했습니다') })
      .catch(e => say((e as Error).message, true))
      .finally(() => setTick(n => n + 1))
  }

  if (!data) {
    return <div className="kk-wrap"><style>{CSS}</style><div className="kk-idle">{error || '불러오는 중…'}</div></div>
  }

  const { month, day, year } = parseDate(data.date)!
  const open = data.classes.filter(c => data.now_min >= c.start_min - data.open_before && data.now_min < c.end_min)
  const later = data.classes.filter(c => data.now_min < c.start_min - data.open_before)
  const manyCoaches = new Set(data.classes.map(c => c.coach_id)).size > 1

  return (
    <div className="kk-wrap">
      <style>{CSS}</style>
      <div className="kk-top">
        <div><b>🎾 출석 체크</b><span>내 이름을 눌러 주세요</span></div>
        <div className="kk-clock">{month}월 {day}일 ({WEEKDAYS[weekdayOf(year, month, day)]}) · {hhmm(data.now_min)}</div>
      </div>

      {error && <div className="kk-warn">연결이 잠깐 끊겼습니다. 곧 다시 시도합니다.</div>}

      {open.length === 0 && (
        <div className="kk-idle">
          지금은 출석 받는 시간이 아니에요
          {later.length > 0 && <small>다음 수업: {later.map(c => `${kidTime(c.start_min)} (${hhmm(c.start_min - data.open_before)}부터)`).join(' · ')}</small>}
          {later.length === 0 && <small>{data.classes.length ? '오늘 수업이 모두 끝났습니다' : '오늘은 그룹 수업이 없습니다'}</small>}
        </div>
      )}

      {open.map(c => {
        const guests = c.present.filter(n => !c.names.includes(n))
        const term = q.trim()
        const pool = data.everyone.filter(n => !c.names.includes(n) && !c.present.includes(n) && (!term || n.includes(term)))
        return (
          <div key={keyOf(c)} className="kk-class">
            <div className="kk-class-head">
              <b>{kidTime(c.start_min)} 수업</b>
              <span>{hhmm(c.start_min)}~{hhmm(c.end_min)}{manyCoaches && c.coach_name ? ` · ${c.coach_name} 선생님` : ''}</span>
              <em>{c.present.length}명 왔어요</em>
            </div>
            <div className="kk-names">
              {[...c.names, ...guests].map(n => {
                const here = c.present.includes(n)
                return (
                  <button key={n} className={'kk-name' + (here ? ' here' : '')}
                    onClick={() => { if (!here) check(c, n, true); else if (confirm(`${n} — 출석을 취소할까요?`)) check(c, n, false) }}>
                    {here && <i>○</i>}{n}
                  </button>
                )
              })}
              <button className="kk-name other" onClick={() => { setOthers(others === keyOf(c) ? '' : keyOf(c)); setQ('') }}>
                {others === keyOf(c) ? '닫기' : '내 이름이 없어요'}
              </button>
            </div>
            {others === keyOf(c) && (
              <div className="kk-others">
                <p>다른 시간 수업 친구는 여기서 이름을 찾아 누르세요.</p>
                <input className="kk-input" placeholder="이름 찾기" value={q} onChange={e => setQ(e.target.value)} />
                <div className="kk-names small">
                  {pool.map(n => <button key={n} className="kk-name" onClick={() => check(c, n, true)}>{n}</button>)}
                  {pool.length === 0 && <span className="kk-none">이름이 없으면 선생님께 말해 주세요.</span>}
                </div>
              </div>
            )}
          </div>
        )
      })}

      {toast && <div className={'kk-toast' + (toast.bad ? ' bad' : '')}>{toast.text}</div>}
    </div>
  )
}

const CSS = `
.kk-wrap { background: #f0fdf4; min-height: 100vh; color: #111827; padding: 0 0 4rem; user-select: none; -webkit-user-select: none; }
.kk-top { background: #166534; color: white; padding: 1.1rem 1.5rem; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; }
.kk-top b { font-size: 1.5rem; }
.kk-top span { margin-left: 0.875rem; font-size: 1rem; opacity: .85; }
.kk-clock { font-size: 1.05rem; font-weight: 700; }
.kk-warn { background: #fef3c7; color: #92400e; text-align: center; padding: 0.5rem; font-size: 0.85rem; font-weight: 600; }
.kk-idle { text-align: center; padding: 22vh 1rem 0; font-size: 1.6rem; font-weight: 700; color: #4b5563; }
.kk-idle small { display: block; margin-top: 0.875rem; font-size: 1.05rem; font-weight: 500; color: #6b7280; }
.kk-class { max-width: 1100px; margin: 1.25rem auto 0; padding: 0 1.25rem; }
.kk-class-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.75rem; margin-bottom: 0.75rem; }
.kk-class-head b { font-size: 1.6rem; color: #166534; }
.kk-class-head span { font-size: 0.95rem; color: #6b7280; }
.kk-class-head em { margin-left: auto; font-style: normal; font-size: 1rem; font-weight: 700; color: #15803d; }
.kk-names { display: grid; grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr)); gap: 0.75rem; }
.kk-names.small { grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr)); gap: 0.5rem; max-height: 45vh; overflow: auto; }
.kk-name { min-height: 5rem; border-radius: 1.1rem; border: 2.5px solid #d1d5db; background: white; font-size: 1.45rem; font-weight: 700; color: #111827; cursor: pointer; font-family: inherit; display: flex; align-items: center; justify-content: center; gap: 0.4rem; padding: 0.5rem; word-break: keep-all; }
.kk-name:active { transform: scale(.97); }
.kk-name.here { background: #16A34A; border-color: #15803d; color: white; }
.kk-name.here i { font-style: normal; }
.kk-name.other { border-style: dashed; background: transparent; font-size: 1rem; color: #6b7280; }
.kk-names.small .kk-name { min-height: 3.5rem; font-size: 1.1rem; border-width: 2px; }
.kk-others { margin-top: 0.875rem; background: white; border: 2px dashed #d1d5db; border-radius: 1.1rem; padding: 1rem; }
.kk-others p { margin: 0 0 0.6rem; font-size: 0.95rem; color: #4b5563; font-weight: 600; }
.kk-input { width: 100%; box-sizing: border-box; padding: 0.7rem 0.875rem; border: 2px solid #e5e7eb; border-radius: 0.75rem; font-size: 1.1rem; margin-bottom: 0.75rem; background: white; color: #111827; }
.kk-none { font-size: 0.95rem; color: #9ca3af; }
.kk-toast { position: fixed; left: 50%; bottom: 2rem; transform: translateX(-50%); background: #166534; color: white; font-size: 1.6rem; font-weight: 700; padding: 1rem 2rem; border-radius: 9999px; box-shadow: 0 8px 24px rgba(0,0,0,.2); white-space: nowrap; z-index: 50; }
.kk-toast.bad { background: #b91c1c; font-size: 1.1rem; white-space: normal; text-align: center; }
`
