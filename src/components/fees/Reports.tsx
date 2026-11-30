'use client'

import { useState } from 'react'
import { Ledger, Settlement, MONTHS, won, visibleCoaches } from '@/lib/feeCalc'

type Settled = Record<string, Settlement[]>
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
const pct = (n: number) => (n * 100).toFixed(1) + '%'

/** 강사 × 월 표 (월합계 행, 연간합계·월평균 열 포함) */
function MonthTable({ title, rows }: { title: string; rows: { name: string; values: number[] }[] }) {
  const totals = MONTHS.map((_, i) => sum(rows.map(r => r.values[i])))
  const avg = (v: number[]) => { const on = v.filter(x => x > 0); return on.length ? sum(on) / on.length : 0 }
  return (
    <div className="fee-card">
      <h2>{title}</h2>
      <div className="fee-scroll">
        <table className="fee-table">
          <thead>
            <tr><th className="stick">강사</th>{MONTHS.map(m => <th key={m}>{m}월</th>)}<th>연간합계</th><th>월평균</th></tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.name}>
                <td className="stick">{r.name}</td>
                {r.values.map((v, i) => <td key={i}>{v ? won(v) : <span className="fee-zero">0</span>}</td>)}
                <td style={{ fontWeight: 700 }}>{won(sum(r.values))}</td>
                <td>{won(avg(r.values))}</td>
              </tr>
            ))}
            <tr className="sum">
              <td className="stick">월합계</td>
              {totals.map((v, i) => <td key={i}>{won(v)}</td>)}
              <td>{won(sum(totals))}</td>
              <td>{won(avg(totals))}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}

function coachRows(ledger: Ledger, settled: Settled, pick: (s: Settlement) => number) {
  return ledger.coaches
    .filter(c => c.is_active || (settled[c.id] ?? []).some(s => s.revenue > 0))
    .map(c => ({ id: c.id, name: c.name, values: (settled[c.id] ?? []).map(pick) }))
}

export function DashboardTab({ ledger, settled }: { ledger: Ledger; settled: Settled }) {
  const rev = coachRows(ledger, settled, s => s.revenue)
  const remit = coachRows(ledger, settled, s => s.remit)
  const totalRev = sum(rev.map(r => sum(r.values)))
  const totalRemit = sum(remit.map(r => sum(r.values)))
  return (
    <div>
      <div className="fee-stats">
        <div className="fee-stat"><b>{won(totalRev)}</b><span>연간 매출</span></div>
        <div className="fee-stat"><b>{won(totalRemit)}</b><span>연간 강사 송금</span></div>
        <div className="fee-stat"><b>{totalRev ? pct(1 - totalRemit / totalRev) : '-'}</b><span>공제율 (매출 대비)</span></div>
      </div>
      <MonthTable title="💰 월별 매출 (원금)" rows={rev} />
      <MonthTable title="💸 월별 송금액 (강사 실수령)" rows={remit} />
      <div className="fee-card">
        <h2>📈 강사별 연간 요약</h2>
        <div className="fee-scroll">
          <table className="fee-table">
            <thead>
              <tr><th className="stick">강사</th><th>연간 매출</th><th>연간 송금</th><th>공제율</th><th>월평균 매출</th><th>월평균 송금</th><th>원천징수 세금</th><th>활성월</th></tr>
            </thead>
            <tbody>
              {rev.map((r, i) => {
                const s = settled[r.id] ?? []
                const active = r.values.filter(v => v > 0).length
                const R = sum(r.values), T = sum(remit[i].values)
                return (
                  <tr key={r.id}>
                    <td className="stick">{r.name}</td>
                    <td>{won(R)}</td><td>{won(T)}</td>
                    <td>{R ? pct(1 - T / R) : '-'}</td>
                    <td>{won(active ? R / active : 0)}</td>
                    <td>{won(active ? T / active : 0)}</td>
                    <td>{won(sum(s.map(x => x.incomeTax + x.localTax)))}</td>
                    <td>{active}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      <p className="fee-hint">
        매출 → 카드수수료 1% 차감 → 부가세 10% 차감 → 강사 분배율 적용(+추가금액·그룹레슨 강사료) → 소득세 3% + 지방소득세 0.3% 원천징수(10원 미만 절사) → 송금액
      </p>
    </div>
  )
}

export function ProfitTab({ ledger, settled }: { ledger: Ledger; settled: Settled }) {
  const academy = coachRows(ledger, settled, s => s.academy)
  const all = Object.values(settled)
  const pl = MONTHS.map((_, i) => {
    const ms = all.map(s => s[i])
    const revenue = sum(ms.map(s => s.revenue))
    return {
      revenue,
      card: revenue * 0.01,
      vat: revenue * 0.99 * 0.1,
      coach: sum(ms.map(s => s.pay - s.extra)),
      extra: sum(ms.map(s => s.extra)),
      net: sum(ms.map(s => s.academy)),
    }
  })
  const tot = {
    revenue: sum(pl.map(p => p.revenue)), card: sum(pl.map(p => p.card)), vat: sum(pl.map(p => p.vat)),
    coach: sum(pl.map(p => p.coach)), extra: sum(pl.map(p => p.extra)), net: sum(pl.map(p => p.net)),
  }
  const academyTotal = sum(academy.map(r => sum(r.values)))
  const line = (label: string, p: typeof tot, cls = '') => (
    <tr key={label} className={cls}>
      <td className="stick">{label}</td>
      <td>{won(p.revenue)}</td><td>{won(-p.card)}</td><td>{won(-p.vat)}</td>
      <td>{won(-p.coach)}</td><td>{won(-p.extra)}</td>
      <td style={{ fontWeight: 700 }}>{won(p.net)}</td>
      <td>{p.revenue ? pct(p.net / p.revenue) : '-'}</td>
    </tr>
  )
  return (
    <div>
      <div className="fee-stats">
        <div className="fee-stat"><b>{won(tot.revenue)}</b><span>연간 총 매출</span></div>
        <div className="fee-stat"><b>{won(tot.net)}</b><span>학원 순수익</span></div>
        <div className="fee-stat"><b>{tot.revenue ? pct(tot.net / tot.revenue) : '-'}</b><span>마진율</span></div>
      </div>
      <div className="fee-card">
        <h2>📊 월별 학원 손익계산서 (P&amp;L)</h2>
        <div className="fee-scroll">
          <table className="fee-table">
            <thead>
              <tr><th className="stick">월</th><th>총 매출</th><th>카드수수료 (-1%)</th><th>부가세 (-10%)</th><th>강사 분배</th><th>강사 추가금액</th><th>학원 순수익</th><th>마진율</th></tr>
            </thead>
            <tbody>
              {pl.map((p, i) => line(`${i + 1}월`, p))}
              {line('연간 합계', tot, 'sum')}
            </tbody>
          </table>
        </div>
      </div>
      <MonthTable title="🏢 강사별 × 월별 학원 분배금" rows={academy} />
      <div className="fee-card">
        <h2>🎯 강사별 학원 기여도</h2>
        <div className="fee-scroll">
          <table className="fee-table">
            <thead><tr><th className="stick">강사</th><th>연간 매출</th><th>강사 송금 합계</th><th>학원 분배금</th><th>기여도</th></tr></thead>
            <tbody>
              {academy.map(r => {
                const s = settled[r.id] ?? []
                const a = sum(r.values)
                return (
                  <tr key={r.id}>
                    <td className="stick">{r.name}</td>
                    <td>{won(sum(s.map(x => x.revenue)))}</td>
                    <td>{won(sum(s.map(x => x.remit)))}</td>
                    <td>{won(a)}</td>
                    <td>{academyTotal ? pct(a / academyTotal) : '-'}</td>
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

function MonthPicker({ month, setMonth }: { month: number; setMonth: (m: number) => void }) {
  return (
    <select className="fee-select" value={month} onChange={e => setMonth(Number(e.target.value))}>
      {MONTHS.map(m => <option key={m} value={m}>{m}월</option>)}
    </select>
  )
}

export function PayslipTab({ ledger, settled, year, defaultMonth }: { ledger: Ledger; settled: Settled; year: number; defaultMonth: number }) {
  // 지급은 다음 달 10일 → 기본값은 지난달 귀속분
  const [month, setMonth] = useState(defaultMonth > 1 ? defaultMonth - 1 : 1)
  const payDate = month === 12 ? `${year + 1}-01-10` : `${year}-${String(month + 1).padStart(2, '0')}-10`
  const rows = ledger.coaches
    .map(c => ({ c, s: settled[c.id]?.[month - 1] }))
    .filter(r => r.s && (r.c.is_active || r.s.pay > 0)) as { c: Ledger['coaches'][number]; s: Settlement }[]
  const t = (pick: (s: Settlement) => number) => sum(rows.map(r => pick(r.s)))
  return (
    <div>
      <div className="fee-bar">
        <MonthPicker month={month} setMonth={setMonth} />
        <span style={{ fontSize: '0.85rem', color: '#6b7280' }}>귀속분 · 지급일 {payDate}</span>
        <button className="fee-btn" style={{ marginLeft: 'auto' }} onClick={() => window.print()}>인쇄</button>
      </div>
      <div className="fee-card">
        <h2>서부테니스 강사료 지급 산출내역 — {year}년 {month}월 귀속</h2>
        <div className="fee-scroll">
          <table className="fee-table">
            <thead>
              <tr><th className="stick">소득자명</th><th>귀속년월</th><th>지급년월일</th><th>매출</th><th>분배율</th><th>매출 분배</th><th>추가금액</th><th>그룹레슨</th><th>지급액</th><th>세율</th><th>소득세</th><th>지방소득세</th><th>송금액</th></tr>
            </thead>
            <tbody>
              {rows.map(({ c, s }) => (
                <tr key={c.id}>
                  <td className="stick">{c.name}</td>
                  <td className="c">{year}-{month}월</td>
                  <td className="c">{payDate}</td>
                  <td>{won(s.revenue)}</td>
                  <td>{s.coachPct}%</td>
                  <td>{won(s.pay - s.extra - s.groupFee)}</td>
                  <td>{s.extra ? won(s.extra) : <span className="fee-zero">0</span>}</td>
                  <td>{s.groupFee ? won(s.groupFee) : <span className="fee-zero">0</span>}</td>
                  <td style={{ fontWeight: 700 }}>{won(s.pay)}</td>
                  <td className="c">3.3%</td>
                  <td>{won(s.incomeTax)}</td>
                  <td>{won(s.localTax)}</td>
                  <td style={{ fontWeight: 700 }}>{won(s.remit)}</td>
                </tr>
              ))}
              <tr className="sum">
                <td className="stick">합계</td><td /><td />
                <td>{won(t(s => s.revenue))}</td><td />
                <td>{won(t(s => s.pay - s.extra - s.groupFee))}</td>
                <td>{won(t(s => s.extra))}</td>
                <td>{won(t(s => s.groupFee))}</td>
                <td>{won(t(s => s.pay))}</td><td />
                <td>{won(t(s => s.incomeTax))}</td>
                <td>{won(t(s => s.localTax))}</td>
                <td>{won(t(s => s.remit))}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <p className="fee-hint">지급액 = 매출 분배(매출 × 0.99 × 0.9 × 분배율) + 추가금액 + 그룹레슨 강사료. 그룹레슨 강사료는 매출에 넣지 않고 지급액에 바로 더하며, 학원 분배금에서 빠집니다. 소득세 3%, 지방소득세 0.3% (각 10원 미만 절사).</p>
    </div>
  )
}

export function PayersTab({ ledger, year, defaultMonth }: { ledger: Ledger; year: number; defaultMonth: number }) {
  // 그만둔 강사는 맨 뒤에 남기고, 그만둔 다음 해부터는 숨긴다
  const coaches = visibleCoaches(ledger.coaches, year)
  const [coachId, setCoachId] = useState(coaches[0]?.id ?? '')
  const [month, setMonth] = useState(defaultMonth)
  const coach = coaches.find(c => c.id === coachId) ?? coaches[0]
  if (!coach) return <div className="fee-empty">등록된 강사가 없습니다.</div>

  const amountOf = new Map(ledger.payments.filter(p => p.month === month && p.amount > 0).map(p => [p.member_id, p.amount]))
  const payers = ledger.members
    .filter(m => m.coach_id === coach.id && amountOf.has(m.id))
    .map(m => ({ name: m.name, amount: amountOf.get(m.id)! }))
  const total = sum(payers.map(p => p.amount))
  const perCol = Math.max(15, Math.ceil(payers.length / 3))
  const cols = [0, 1, 2].map(i => payers.slice(i * perCol, (i + 1) * perCol))

  return (
    <div>
      <div className="fee-bar">
        {coaches.map(c => (
          <button key={c.id} className={'fee-pill' + (c.id === coach.id ? ' on' : '')} onClick={() => setCoachId(c.id)}>{c.name}{c.is_active ? '' : ' (그만둠)'}</button>
        ))}
        <MonthPicker month={month} setMonth={setMonth} />
      </div>
      <div className="fee-card" style={{ maxWidth: 760 }}>
        <h2>{coach.name} 강사 - {year}년 {month}월 결제 내역</h2>
        <div style={{ display: 'flex', gap: '1.5rem', padding: '0.75rem 1rem', fontSize: '0.9rem', borderBottom: '1.5px solid #f3f4f6' }}>
          <span>회원수 <b>{payers.length}명</b></span>
          <span>합계 <b>{won(total)}원</b></span>
        </div>
        {payers.length === 0 ? <div className="fee-empty">이 달 결제 내역이 없습니다.</div> : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
            {cols.filter(c => c.length > 0).map((col, ci) => (
              <table key={ci} className="fee-table">
                <thead><tr><th style={{ width: 36 }}>No.</th><th className="l">회원명</th><th>결제금액</th></tr></thead>
                <tbody>
                  {col.map((p, i) => (
                    <tr key={i}>
                      <td className="c" style={{ color: '#9ca3af' }}>{ci * perCol + i + 1}</td>
                      <td className="l" style={{ fontWeight: 600 }}>{p.name}</td>
                      <td>{won(p.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>
        )}
      </div>
      <p className="fee-hint">이 영역을 캡처해서 강사에게 카톡으로 보내면 됩니다.</p>
    </div>
  )
}
