'use client'

import { Fragment, useMemo, useRef, useState } from 'react'
import {
  Ledger, Settlement, FeePayment, MONTHS, MARK_LABEL,
  parseCell, payKey, termsOf, hasOwnTerms, won, visibleCoaches, stopStates, StopState,
} from '@/lib/feeCalc'
import { api } from './FeeApp'
import QuickEntry from './QuickEntry'

interface Props {
  ledger: Ledger
  setLedger: (fn: (prev: Ledger | null) => Ledger | null) => void
  settled: Record<string, Settlement[]>
  year: number
  isOwner: boolean
  defaultMonth: number
  reload: () => void
}

type TermField = 'coach_pct' | 'extra_amount' | 'group_hours'

/** 클릭하면 입력창으로 바뀌는 셀. Enter=아래, Tab=오른쪽, Esc=취소 */
function Cell(props: {
  k: string; editKey: string | null; setEditKey: (k: string | null) => void
  text: string; children: React.ReactNode; className?: string; readOnly?: boolean
  onCommit: (text: string) => boolean; down?: string; right?: string
}) {
  const { k, editKey, setEditKey, text, onCommit } = props
  const handled = useRef(false)
  if (props.readOnly) return <td className={'fee-cell ro ' + (props.className ?? '')}>{props.children}</td>
  if (editKey !== k) {
    return (
      <td className={'fee-cell ' + (props.className ?? '')} onClick={() => setEditKey(k)}>
        {props.children}
      </td>
    )
  }
  const finish = (value: string, next: string | null) => {
    if (handled.current) return
    if (value !== text && !onCommit(value)) return
    handled.current = true
    setEditKey(next)
  }
  return (
    <td className={'fee-cell ' + (props.className ?? '')}>
      <input
        autoFocus
        defaultValue={text}
        onFocus={e => { handled.current = false; e.currentTarget.select() }}
        onBlur={e => finish(e.currentTarget.value, null)}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); finish(e.currentTarget.value, props.down ?? null) }
          else if (e.key === 'Tab' && props.right) { e.preventDefault(); finish(e.currentTarget.value, props.right) }
          else if (e.key === 'Escape') { handled.current = true; setEditKey(null) }
        }}
      />
    </td>
  )
}

export default function LedgerTab({ ledger, setLedger, settled, year, isOwner, defaultMonth, reload }: Props) {
  // 그만둔 강사는 맨 뒤에 '(그만둠)' 으로 남기고, 그만둔 다음 해부터는 숨긴다
  const coaches = visibleCoaches(ledger.coaches, year)
  const [coachId, setCoachId] = useState(coaches[0]?.id ?? '')
  const [editKey, setEditKey] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [newName, setNewName] = useState('')

  const coach = coaches.find(c => c.id === coachId) ?? coaches[0]
  const payMap = useMemo(() => new Map(ledger.payments.map(p => [payKey(p.member_id, p.month), p])), [ledger.payments])

  const fail = (e: unknown) => { alert((e as Error).message); reload() }

  const addCoach = async () => {
    const name = prompt('추가할 강사 이름')?.trim()
    if (!name) return
    try {
      const c = await api('/api/fees/coaches', 'POST', { name })
      setLedger(prev => prev && { ...prev, coaches: [...prev.coaches, c] })
      setCoachId(c.id)
    } catch (e) { fail(e) }
  }

  const toggleCoach = async () => {
    if (!coach) return
    const quit = coach.is_active
    const msg = quit
      ? `${coach.name} 선생님을 그만둠 처리할까요?\n\n· 강사 목록 맨 뒤로 가고, 내년 장부부터는 보이지 않습니다.\n· 주간 시간표와 결제 입력의 강사 목록에서 빠집니다.\n· 지금까지의 결제 내역과 정산은 그대로 남습니다.`
      : `${coach.name} 선생님을 다시 수업 중으로 되돌릴까요?`
    if (!confirm(msg)) return
    try {
      const c = await api('/api/fees/coaches', 'PATCH', { id: coach.id, is_active: !quit })
      setLedger(prev => prev && { ...prev, coaches: prev.coaches.map(x => (x.id === c.id ? c : x)) })
    } catch (e) { fail(e) }
  }

  /** 그 해 장부 전체를 엑셀에서 열리는 CSV 로 내려받는다 (백업용) */
  const exportCsv = () => {
    const esc = (v: string | number) => { const t = String(v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t }
    const lines = [['강사', '회원명', ...MONTHS.map(m => m + '월'), '연간합계'].join(',')]
    for (const c of coaches) {
      for (const m of ledger.members.filter(x => x.coach_id === c.id)) {
        let total = 0
        const cells = MONTHS.map(mo => {
          const p = payMap.get(payKey(m.id, mo))
          total += p?.amount ?? 0
          return !p ? '' : p.mark ? MARK_LABEL[p.mark] : p.amount
        })
        lines.push([c.name, m.name, ...cells, total].map(esc).join(','))
      }
      const s = settled[c.id] ?? []
      lines.push([c.name, '[월합계]', ...s.map(x => x.revenue), s.reduce((a, x) => a + x.revenue, 0)].map(esc).join(','))
      lines.push([c.name, '[지급액]', ...s.map(x => Math.round(x.pay)), Math.round(s.reduce((a, x) => a + x.pay, 0))].map(esc).join(','))
      lines.push([c.name, '[송금액]', ...s.map(x => Math.round(x.remit)), Math.round(s.reduce((a, x) => a + x.remit, 0))].map(esc).join(','))
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `WTA_강사료_${year}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (!coach) {
    return (
      <div className="fee-empty">
        등록된 강사가 없습니다.
        {isOwner && <div style={{ marginTop: 12 }}><button className="fee-btn primary" onClick={addCoach}>+ 강사 추가</button></div>}
      </div>
    )
  }

  // 중단 회원은 아래로: 수강 중 → 이 해에 중단 → 이전 해에 중단(흐리게)
  const states = stopStates(ledger, year)
  const rank: Record<StopState, number> = { none: 0, stopped: 1, prior: 2 }
  const stateOf = (id: string) => states.get(id) ?? 'none'
  const all = ledger.members.filter(m => m.coach_id === coach.id)
    .sort((a, b) => rank[stateOf(a.id)] - rank[stateOf(b.id)])
  const q = query.trim()
  const members = q ? all.filter(m => m.name.includes(q)) : all
  const rows = settled[coach.id] ?? []

  const savePayment = (memberId: string, month: number, text: string) => {
    const value = parseCell(text)
    if (value === undefined) { alert('금액(숫자) 또는 중단 / - / 그룹 만 입력할 수 있습니다'); return false }
    setLedger(prev => {
      if (!prev) return prev
      const rest = prev.payments.filter(p => !(p.member_id === memberId && p.month === month))
      const next: FeePayment[] = value ? [...rest, { member_id: memberId, year, month, ...value }] : rest
      return { ...prev, payments: next }
    })
    api('/api/fees/payments', 'PUT', { member_id: memberId, year, month, value }).catch(fail)
    return true
  }

  const rename = (id: string, text: string) => {
    const name = text.trim()
    if (!name) { alert('회원명을 입력하세요'); return false }
    setLedger(prev => prev && { ...prev, members: prev.members.map(m => (m.id === id ? { ...m, name } : m)) })
    api('/api/fees/members', 'PATCH', { id, name }).catch(fail)
    return true
  }

  const remove = async (id: string, name: string) => {
    if (!confirm(`"${name}" 행을 삭제할까요?\n결제 기록이 있는 회원은 삭제되지 않습니다(그만둔 회원은 "중단"을 입력하세요).`)) return
    try {
      await api('/api/fees/members?id=' + id, 'DELETE')
      setLedger(prev => prev && {
        ...prev,
        members: prev.members.filter(m => m.id !== id),
        payments: prev.payments.filter(p => p.member_id !== id),
      })
    } catch (e) { fail(e) }
  }

  const addMember = async () => {
    const name = newName.trim()
    if (!name) return
    try {
      const m = await api('/api/fees/members', 'POST', { coach_id: coach.id, name })
      setLedger(prev => prev && { ...prev, members: [...prev.members, m] })
      setNewName('')
    } catch (e) { fail(e) }
  }

  const saveTerm = (month: number, field: TermField, text: string) => {
    const n = Number(text.replace(/[,\s%원]/g, ''))
    const okNum = text.trim() !== '' && Number.isFinite(n) && n >= 0 && (field === 'group_hours' || Number.isInteger(n))
    if (!okNum || (field === 'coach_pct' && n > 100)) { alert('올바른 숫자를 입력하세요'); return false }
    const cur = termsOf(ledger, coach.id, month)
    // 이어받은 값 위에 이번 달 값을 새로 저장한다 (이후 달은 이 값을 이어받음)
    const row = { coach_id: coach.id, year, month, coach_pct: cur.coach_pct, extra_amount: cur.extra_amount, group_hours: cur.group_hours, group_rate: cur.group_rate, [field]: n }
    setLedger(prev => prev && {
      ...prev,
      coachMonths: [...prev.coachMonths.filter(t => !(t.coach_id === coach.id && t.month === month)), row],
    })
    api('/api/fees/coach-months', 'PUT', row).catch(fail)
    return true
  }

  const termRow = (label: string, field: TermField, show: (v: number) => string) => (
    <tr className="sub">
      <td className="stick" colSpan={2}>{label}</td>
      {MONTHS.map(m => {
        const v = Number(termsOf(ledger, coach.id, m)[field])
        return (
          <Cell key={m} k={`t:${field}:${m}`} editKey={editKey} setEditKey={setEditKey} readOnly={!isOwner}
            text={String(v)} onCommit={t => saveTerm(m, field, t)} right={m < 12 ? `t:${field}:${m + 1}` : undefined}>
            {field !== 'group_hours' && !hasOwnTerms(ledger, coach.id, m) ? <span className="fee-inherit" title="전달 값을 이어받음">{show(v)}</span> : show(v)}
          </Cell>
        )
      })}
      <td /><td className="no-print" />
    </tr>
  )

  const calcRow = (label: string, pick: (s: Settlement) => number, cls = 'sub') => (
    <tr className={cls}>
      <td className="stick" colSpan={2}>{label}</td>
      {rows.map((s, i) => <td key={i}>{won(pick(s))}</td>)}
      <td>{won(rows.reduce((a, s) => a + pick(s), 0))}</td>
      <td className="no-print" />
    </tr>
  )

  return (
    <div>
      <QuickEntry ledger={ledger} defaultMonth={defaultMonth} onSave={savePayment}
        onShow={id => { setCoachId(id); setEditKey(null); setQuery('') }} />
      <div className="fee-bar">
        {coaches.map(c => (
          <button key={c.id} className={'fee-pill' + (c.is_active ? '' : ' off') + (c.id === coach.id ? ' on' : '')} onClick={() => { setCoachId(c.id); setEditKey(null) }}>
            {c.name}{c.is_active ? '' : ' (그만둠)'}
          </button>
        ))}
        {isOwner && <button className="fee-pill" onClick={addCoach}>+ 강사</button>}
        {isOwner && (
          <button className="fee-pill quit" onClick={toggleCoach}>
            {coach.is_active ? `${coach.name} 그만둠 처리` : `${coach.name} 복귀 처리`}
          </button>
        )}
        <button className="fee-btn" style={{ marginLeft: 'auto' }} onClick={exportCsv}>엑셀 내려받기</button>
        <input className="fee-input" style={{ width: 140 }} placeholder="회원명 검색" value={query} onChange={e => setQuery(e.target.value)} />
      </div>

      <div className="fee-card" style={{ marginBottom: '0.5rem' }}>
        <div className="fee-scroll" style={{ maxHeight: 'calc(100vh - 230px)' }}>
          <table className="fee-table">
            <thead>
              <tr>
                <th style={{ width: 36 }}>#</th>
                <th className="stick">회원명</th>
                {MONTHS.map(m => <th key={m}>{m}월</th>)}
                <th>연간합계</th>
                <th className="no-print" style={{ width: 28 }} />
              </tr>
            </thead>
            <tbody>
              {members.map((mem, idx) => {
                let total = 0
                const st = stateOf(mem.id)
                const firstStopped = st !== 'none' && (idx === 0 || stateOf(members[idx - 1].id) === 'none')
                return (
                  <Fragment key={mem.id}>
                  {firstStopped && <tr className="row-sep"><td colSpan={16}>중단 회원</td></tr>}
                  <tr className={st === 'stopped' ? 'row-stopped' : st === 'prior' ? 'row-prior' : ''}>
                    <td className="c" style={{ color: '#9ca3af' }}>{idx + 1}</td>
                    <Cell k={`n:${mem.id}`} editKey={editKey} setEditKey={setEditKey} className="stick"
                      text={mem.name} onCommit={t => rename(mem.id, t)}>
                      {mem.name}
                    </Cell>
                    {MONTHS.map(m => {
                      const p = payMap.get(payKey(mem.id, m))
                      total += p?.amount ?? 0
                      const text = !p ? '' : p.mark ? MARK_LABEL[p.mark] : String(p.amount)
                      return (
                        <Cell key={m} k={`p:${mem.id}:${m}`} editKey={editKey} setEditKey={setEditKey} text={text}
                          onCommit={t => savePayment(mem.id, m, t)}
                          down={members[idx + 1] ? `p:${members[idx + 1].id}:${m}` : undefined}
                          right={m < 12 ? `p:${mem.id}:${m + 1}` : undefined}>
                          {!p ? '' : p.mark
                            ? <span className={'fee-mark-' + p.mark}>{MARK_LABEL[p.mark]}</span>
                            : p.amount === 0 ? <span className="fee-zero">0</span> : won(p.amount)}
                        </Cell>
                      )
                    })}
                    <td style={{ fontWeight: 700 }}>{won(total)}</td>
                    <td className="no-print c">
                      <button className="fee-del" title="행 삭제" onClick={() => remove(mem.id, mem.name)}>×</button>
                    </td>
                  </tr>
                  </Fragment>
                )
              })}
              {members.length === 0 && (
                <tr><td colSpan={16} className="c" style={{ padding: '2rem', color: '#9ca3af' }}>
                  {q ? '검색 결과가 없습니다' : '회원이 없습니다. 아래에서 추가하세요.'}
                </td></tr>
              )}
            </tbody>
            <tfoot>
              {calcRow('📊 월합계 (매출)', s => s.revenue, 'sum')}
              <tr className="sub">
                <td className="stick" colSpan={2}>결제 회원수</td>
                {rows.map((s, i) => <td key={i}>{s.payers}</td>)}
                <td /><td className="no-print" />
              </tr>
              {termRow('강사 분배율', 'coach_pct', v => v + '%')}
              {termRow('추가금액', 'extra_amount', v => won(v))}
              {termRow('그룹레슨 시간', 'group_hours', v => (v ? v + 'h' : '0'))}
              {calcRow('그룹레슨 강사료 (매출 아님 · 지급액에 포함)', s => s.groupFee)}
              {calcRow('지급액', s => s.pay)}
              {calcRow('💸 송금액 (실수령)', s => s.remit, 'sum')}
            </tfoot>
          </table>
        </div>
      </div>

      <div className="fee-bar no-print" style={{ marginTop: '0.75rem' }}>
        <input className="fee-input" placeholder={`${coach.name} 강사 신규 회원명`} value={newName}
          onChange={e => setNewName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addMember() }} />
        <button className="fee-btn primary" disabled={!newName.trim()} onClick={addMember}>+ 회원 추가</button>
      </div>
      <p className="fee-hint">
        셀을 눌러 결제금액(부가세 포함)을 입력합니다. <b>중단</b> · <b>-</b> · <b>그룹</b> 도 입력할 수 있고, 비우면 빈칸이 됩니다.
        Enter = 아래 칸, Tab = 오른쪽 칸, Esc = 취소.
        <b> 중단</b>을 넣은 회원은 다음 달부터 표 아래 &lsquo;중단 회원&rsquo;으로 내려가고, 다음 해 장부에서는 흐리게 보입니다(다시 결제를 넣으면 원래대로).
        {isOwner ? ' 분배율·추가금액·그룹레슨 시간도 눌러서 월별로 바꿀 수 있습니다. 분배율과 추가금액은 바꾼 달부터 다음 달들이 자동으로 이어받습니다(흐린 글씨가 이어받은 값). 그룹레슨은 시간만 넣으면 시간당 5만 원으로 계산해 매출이 아닌 지급액에 바로 더합니다.' : ' 분배율·추가금액은 대표 계정에서만 바꿀 수 있습니다.'}
      </p>
    </div>
  )
}
