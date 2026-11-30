// PIN 을 잊었을 때: 임시 PIN(6자리 난수)을 발급하고 첫 로그인 때 바꾸게 한다.
// 사용:  node scripts/reset_pin.mjs owner            (운영자)
//        node scripts/reset_pin.mjs payment 01012345678   (결제담당, 전화번호로 지정)
// .env.local 의 서버 키를 쓰므로 프로젝트 폴더에서, 이 컴퓨터에서만 실행한다.
import fs from 'node:fs'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
const require = createRequire(process.cwd() + '/')
const { createClient } = require('@supabase/supabase-js')
const bcrypt = require('bcryptjs')

const [role, phone] = process.argv.slice(2)
if (!['owner', 'payment'].includes(role)) { console.log('사용: node scripts/reset_pin.mjs owner | payment <전화번호>'); process.exit(1) }
const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8').replace(/^﻿/, '').split(/\r?\n/)
    .map(l => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map(m => [m[1], m[2].trim()]),
)
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

let q = db.from('profiles').select('id, name, phone').eq('role', role)
if (phone) q = q.eq('phone', phone.replace(/\D/g, ''))
const { data: users, error } = await q
if (error || !users || users.length !== 1) {
  console.log(error?.message ?? `대상 계정이 ${users?.length ?? 0}개입니다. 전화번호로 한 명을 지정하세요.`)
  process.exit(1)
}
let pin
do { pin = String(crypto.randomInt(0, 1000000)).padStart(6, '0') } while (pin === '123456')
const { error: e2 } = await db.from('profiles').update({ pin_hash: await bcrypt.hash(pin, 10), pin_must_change: true }).eq('id', users[0].id)
if (e2) { console.log('실패:', e2.message); process.exit(1) }
console.log(`${users[0].name} (${users[0].phone}) 임시 PIN: ${pin}  — 로그인하면 바로 새 PIN 으로 바꾸게 됩니다.`)
