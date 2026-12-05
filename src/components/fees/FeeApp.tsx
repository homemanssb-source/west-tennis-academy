'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Ledger, settleAll } from '@/lib/feeCalc'
import { cacheGet, cacheSet } from '@/lib/screenCache'
import LedgerTab from './LedgerTab'
import { DashboardTab, PayslipTab, PayersTab, ProfitTab } from './Reports'
import DepositsTab from './DepositsTab'
import EntriesTab from './EntriesTab'

const TABS = [
  { key: 'ledger',   label: '회원결제' },
  { key: 'entries',  label: '입력내역' },
  { key: 'payers',   label: '결제자목록' },
  { key: 'payslip',  label: '지급명세서' },
  { key: 'dash',     label: '통합대시보드' },
  { key: 'profit',   label: '업체수익' },
  { key: 'deposits', label: '방학예약금' },
] as const
type TabKey = typeof TABS[number]['key']

export async function api(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error ?? '저장에 실패했습니다')
  return data
}

export default function FeeApp({ home, isOwner }: { home: string; isOwner: boolean }) {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [tab, setTab] = useState<TabKey>('ledger')
  // 방금 본 장부가 있으면 그것부터 보여주고, 서버에서 새로 받아 바꾼다
  const [ledger, setLedger] = useState<Ledger | null>(() => cacheGet<Ledger>('fees:' + now.getFullYear()) ?? null)
  const edits = useRef(0)   // 화면에서 고친 횟수 — 늦게 도착한 예전 응답이 방금 고친 내용을 덮지 않게 한다
  const [error, setError] = useState('')

  const [tick, setTick] = useState(0)   // 저장 실패 시 서버 값으로 다시 읽기

  useEffect(() => {
    let alive = true
    const editsAtStart = edits.current
    api('/api/fees?year=' + year, 'GET')
      .then(d => {
        if (!alive || edits.current !== editsAtStart) return
        setError('')
        setLedger({ coaches: d.coaches, members: d.members, payments: d.payments, coachMonths: d.coachMonths, priorStops: d.priorStops ?? [], baseTerms: d.baseTerms ?? [] })
      })
      .catch(e => {
        if (!alive) return
        setLedger(null)
        setError((e as Error).message)
      })
    return () => { alive = false }
  }, [year, tick])

  useEffect(() => { if (ledger) cacheSet('fees:' + year, ledger) }, [ledger, year])

  const changeYear = (delta: number) => { setLedger(cacheGet<Ledger>('fees:' + (year + delta)) ?? null); setError(''); setYear(y => y + delta) }
  const editLedger = (fn: (prev: Ledger | null) => Ledger | null) => { edits.current++; setLedger(fn) }
  const reload = () => setTick(t => t + 1)

  const settled = useMemo(() => (ledger ? settleAll(ledger) : {}), [ledger])
  const defaultMonth = year === now.getFullYear() ? now.getMonth() + 1 : 12

  return (
    <div className="fee-wrap">
      <style>{CSS}</style>
      <div className="fee-top">
        <Link href={home} className="fee-back">‹</Link>
        <h1>강사료 장부</h1>
        <div className="fee-year">
          <button onClick={() => changeYear(-1)}>‹</button>
          <span>{year}년</span>
          <button onClick={() => changeYear(1)}>›</button>
        </div>
      </div>
      <div className="fee-tabs">
        {TABS.map(t => (
          <button key={t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>

      <div className="fee-body">
        {error && (
          <div className="fee-error">
            {error}
            <div style={{ marginTop: 6, fontWeight: 400 }}>
              처음 사용이라면 Supabase 에서 db/migration_fee_ledger.sql 을 먼저 실행해야 합니다.
            </div>
          </div>
        )}
        {!ledger && !error && <div className="fee-empty">불러오는 중...</div>}
        {ledger && tab === 'ledger' && (
          <LedgerTab ledger={ledger} setLedger={editLedger} settled={settled} year={year} isOwner={isOwner} defaultMonth={defaultMonth} reload={reload} />
        )}
        {ledger && tab === 'entries' && <EntriesTab year={year} defaultMonth={defaultMonth} reload={reload} />}
        {ledger && tab === 'payers' && <PayersTab ledger={ledger} year={year} defaultMonth={defaultMonth} />}
        {ledger && tab === 'payslip' && <PayslipTab ledger={ledger} settled={settled} year={year} defaultMonth={defaultMonth} />}
        {ledger && tab === 'dash' && <DashboardTab ledger={ledger} settled={settled} />}
        {ledger && tab === 'profit' && <ProfitTab ledger={ledger} settled={settled} />}
        {ledger && tab === 'deposits' && <DepositsTab key={year} year={year} coaches={ledger.coaches} />}
      </div>
    </div>
  )
}

const CSS = `
.fee-wrap { background: #f9fafb; min-height: 100vh; color: #111827; }
.fee-top { background: white; border-bottom: 1.5px solid #f3f4f6; padding: 0.875rem 1.25rem; display: flex; align-items: center; gap: 0.875rem; }
.fee-top h1 { font-size: 1.15rem; font-weight: 700; margin: 0; }
.fee-back { color: #9ca3af; text-decoration: none; font-size: 1.4rem; line-height: 1; }
.fee-year { margin-left: auto; display: flex; align-items: center; gap: 0.5rem; font-weight: 700; }
.fee-year button, .fee-btn { padding: 0.375rem 0.75rem; border: 1.5px solid #e5e7eb; border-radius: 0.625rem; background: white; cursor: pointer; font-size: 0.85rem; color: #374151; }
.fee-btn.primary { background: #16A34A; border-color: #16A34A; color: white; font-weight: 700; }
.fee-btn:disabled { opacity: .5; cursor: default; }
.fee-tabs { background: white; border-bottom: 1.5px solid #f3f4f6; padding: 0 1rem; display: flex; gap: 0.25rem; overflow-x: auto; position: sticky; top: 0; z-index: 30; }
.fee-tabs button { border: 0; background: none; padding: 0.75rem 0.75rem; font-size: 0.875rem; font-weight: 600; color: #6b7280; cursor: pointer; white-space: nowrap; border-bottom: 2.5px solid transparent; }
.fee-tabs button.on { color: #15803d; border-bottom-color: #16A34A; }
.fee-body { padding: 1rem 1.25rem 3rem; max-width: 1500px; margin: 0 auto; }
.fee-error { background: #fef2f2; border: 1.5px solid #fecaca; color: #b91c1c; border-radius: 0.75rem; padding: 0.875rem 1rem; font-size: 0.85rem; font-weight: 700; margin-bottom: 1rem; }
.fee-empty { text-align: center; padding: 4rem 1rem; color: #9ca3af; font-size: 0.9rem; }
.fee-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-bottom: 0.75rem; }
.fee-pill { padding: 0.4rem 0.875rem; border-radius: 9999px; border: 1.5px solid #e5e7eb; background: white; font-size: 0.85rem; font-weight: 600; color: #4b5563; cursor: pointer; white-space: nowrap; }
.fee-pill.on { background: #16A34A; border-color: #16A34A; color: white; }
.fee-input, .fee-select { padding: 0.4rem 0.625rem; border: 1.5px solid #e5e7eb; border-radius: 0.625rem; font-size: 0.85rem; background: white; color: #111827; }
.fee-card { background: white; border: 1.5px solid #f3f4f6; border-radius: 0.875rem; margin-bottom: 1.25rem; overflow: hidden; }
.fee-card h2 { font-size: 0.95rem; font-weight: 700; margin: 0; padding: 0.875rem 1rem; border-bottom: 1.5px solid #f3f4f6; }
.fee-scroll { overflow: auto; max-height: calc(100vh - 210px); }
.fee-card .fee-scroll { max-height: none; }
.fee-table { border-collapse: separate; border-spacing: 0; width: 100%; font-size: 0.8rem; font-variant-numeric: tabular-nums; }
.fee-table th, .fee-table td { padding: 0.4rem 0.5rem; border-bottom: 1px solid #f3f4f6; border-right: 1px solid #f3f4f6; white-space: nowrap; text-align: right; }
.fee-table th { background: #f9fafb; font-weight: 700; color: #4b5563; position: sticky; top: 0; z-index: 2; text-align: center; }
.fee-table .l { text-align: left; }
.fee-table .c { text-align: center; }
.fee-table .stick { position: sticky; left: 0; background: white; z-index: 1; text-align: left; font-weight: 600; min-width: 7.5rem; max-width: 11rem; overflow: hidden; text-overflow: ellipsis; }
.fee-table th.stick { z-index: 3; background: #f9fafb; }
.fee-table tr.sum td { background: #f0fdf4; font-weight: 700; }
.fee-table tr.sum td.stick { background: #f0fdf4; }
.fee-table tr.sub td { background: #fafafa; color: #4b5563; }
.fee-table tr.sub td.stick { background: #fafafa; }
.fee-table tr.foot td { position: sticky; bottom: 0; }
.fee-cell { cursor: pointer; min-width: 4.75rem; }
.fee-cell:hover { background: #f0fdf4; }
.fee-cell.ro { cursor: default; }
.fee-cell.ro:hover { background: inherit; }
.fee-cell input { width: 100%; min-width: 4.25rem; box-sizing: border-box; border: 2px solid #16A34A; border-radius: 4px; padding: 2px 4px; font: inherit; text-align: inherit; outline: none; }
.fee-zero { color: #d1d5db; }
.fee-mark-stopped { color: #b91c1c; font-weight: 700; }
.fee-mark-none { color: #9ca3af; }
.fee-mark-group { color: #7c3aed; font-weight: 700; }
.fee-del { border: 0; background: none; color: #d1d5db; cursor: pointer; font-size: 1rem; padding: 0 4px; }
.fee-del:hover { color: #b91c1c; }
.fee-table tr.row-stopped td { color: #9ca3af; background: #fafafa; }
.fee-table tr.row-prior td { color: #9ca3af; background: #fafafa; filter: blur(1.6px); opacity: .6; }
.fee-table tr.row-prior:hover td { filter: none; opacity: 1; }
.fee-table tr.row-sep td { background: #f3f4f6; color: #6b7280; font-size: 0.72rem; font-weight: 700; text-align: left; padding: 0.3rem 0.75rem; }
.fee-pill.quit { border-style: dashed; color: #b91c1c; border-color: #fecaca; }
.fee-pill.off { color: #9ca3af; background: #f9fafb; }
.fee-pill.off.on { background: #6b7280; border-color: #6b7280; color: white; }
.fee-inherit { color: #9ca3af; font-style: italic; }
.fee-quick { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; background: white; border: 1.5px solid #bbf7d0; border-radius: 0.875rem; padding: 0.625rem 0.875rem; margin-bottom: 0.75rem; font-size: 0.85rem; }
.fee-quick-search { position: relative; }
.fee-quick-search .fee-input { width: 180px; }
.fee-quick-list { position: absolute; top: 100%; left: 0; z-index: 40; margin-top: 4px; min-width: 240px; background: white; border: 1.5px solid #e5e7eb; border-radius: 0.75rem; box-shadow: 0 6px 16px rgba(0,0,0,.1); overflow: hidden; }
.fee-quick-list button { display: flex; justify-content: space-between; gap: 1rem; width: 100%; padding: 0.5rem 0.75rem; border: 0; background: white; font-size: 0.875rem; font-weight: 600; cursor: pointer; text-align: left; }
.fee-quick-list button:hover, .fee-quick-list button:first-child { background: #f0fdf4; }
.fee-quick-list span { color: #9ca3af; font-weight: 400; font-size: 0.78rem; white-space: nowrap; }
.fee-quick-list .none { display: block; padding: 0.5rem 0.75rem; }
.fee-quick-who { color: #6b7280; font-weight: 600; }
.fee-quick-cur { color: #6b7280; font-size: 0.78rem; }
.fee-quick-done { color: #15803d; font-weight: 700; }
.fee-hint { font-size: 0.75rem; color: #9ca3af; margin: 0.5rem 0 0; }
.fee-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 0.625rem; margin-bottom: 1rem; }
.fee-stat { background: white; border: 1.5px solid #f3f4f6; border-radius: 0.875rem; padding: 0.75rem 1rem; }
.fee-stat b { display: block; font-size: 1.15rem; font-variant-numeric: tabular-nums; }
.fee-stat span { font-size: 0.72rem; color: #6b7280; font-weight: 600; }
@media (max-width: 640px) { .fee-body { padding: 0.75rem 0.625rem 3rem; } .fee-table .stick { min-width: 5.5rem; max-width: 7rem; } }
@media print { .fee-top, .fee-tabs, .fee-bar, .no-print { display: none !important; } .fee-wrap { background: white; } }
`
