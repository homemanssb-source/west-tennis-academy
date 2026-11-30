// 강사료 엑셀 데이터를 Supabase 에 넣는다 (service_role 키 사용, .env.local 에서 읽음).
//
//   1) python -I scripts/fee_excel_to_sql.py <엑셀.xlsx> <데이터.json> 2026
//   2) node scripts/fee_import.mjs <데이터.json>
//
// fee_coaches 에 이미 데이터가 있으면 중복을 막기 위해 아무것도 하지 않고 끝난다.
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8').replace(/^﻿/, '').split(/\r?\n/)
    .map(l => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map(m => [m[1], m[2].trim()]),
)
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))

const must = async (label, q) => {
  const { data: rows, error } = await q
  if (error) throw new Error(`${label}: ${error.message}`)
  return rows
}
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n))

const existing = await must('check', db.from('fee_coaches').select('id').limit(1))
if (existing.length) {
  console.log('fee_coaches 에 이미 데이터가 있어 가져오기를 건너뜁니다.')
  process.exit(1)
}

try {
  const coaches = await must('coaches', db.from('fee_coaches')
    .insert(data.coaches.map((name, i) => ({ name, sort_order: i + 1 }))).select('id, name'))
  const coachId = Object.fromEntries(coaches.map(c => [c.name, c.id]))

  // 회원: 삽입 순서대로 id 를 돌려받아 엑셀 행 번호(idx)와 맞춘다
  const memberIds = []
  for (const part of chunks(data.members, 200)) {
    const base = memberIds.length
    const rows = await must('members', db.from('fee_members')
      .insert(part.map(m => ({ coach_id: coachId[m.coach], name: m.name, sort_order: m.sort_order })))
      .select('id, coach_id, name, sort_order'))
    part.forEach((m, i) => {
      const hit = rows.find(r => r.coach_id === coachId[m.coach] && r.sort_order === m.sort_order && r.name === m.name)
      if (!hit) throw new Error('members: 삽입 결과를 찾지 못함 ' + m.name)
      memberIds[base + i] = hit.id
    })
  }

  for (const part of chunks(data.payments, 500)) {
    await must('payments', db.from('fee_payments')
      .insert(part.map(p => ({ member_id: memberIds[p.idx], year: data.year, month: p.month, amount: p.amount, mark: p.mark }))))
  }
  await must('terms', db.from('fee_coach_months').insert(data.terms.map(t => ({
    coach_id: coachId[t.coach], year: data.year, month: t.month,
    coach_pct: t.coach_pct, extra_amount: t.extra_amount, group_hours: t.group_hours,
  }))))
  if (data.deposits.length) {
    await must('deposits', db.from('fee_deposits').insert(data.deposits.map(d => ({ ...d, year: data.year }))))
  }
} catch (e) {
  // 중간 실패 시 반쯤 들어간 데이터를 지워 다시 실행할 수 있게 한다 (이 스크립트가 빈 상태에서 넣은 것만 해당)
  console.error('실패:', e.message, '→ 이번에 넣은 데이터를 되돌립니다')
  await db.from('fee_deposits').delete().eq('year', data.year)
  await db.from('fee_coaches').delete().neq('name', '')
  process.exit(1)
}

// 검증: DB 에 들어간 건수와 강사별 연 매출 합계
const count = async t => (await db.from(t).select('*', { count: 'exact', head: true })).count
console.log('coaches', await count('fee_coaches'), '/', data.coaches.length,
  '| members', await count('fee_members'), '/', data.members.length,
  '| payments', await count('fee_payments'), '/', data.payments.length,
  '| terms', await count('fee_coach_months'), '/', data.terms.length,
  '| deposits', await count('fee_deposits'), '/', data.deposits.length)
console.log('expected revenue total', data.payments.reduce((a, p) => a + p.amount, 0))
