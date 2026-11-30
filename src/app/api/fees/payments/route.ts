import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'
import { logAudit, cellText, memberLabel } from '@/lib/feeAudit'

const MARKS = ['stopped', 'none', 'group']

// 결제 셀 저장. value 가 null 이면 빈칸으로(행 삭제).
export async function PUT(req: NextRequest) {
  const g = await requireRole('owner')
  if (g instanceof NextResponse) return g

  const b = await req.json().catch(() => null)
  const year = Number(b?.year), month = Number(b?.month)
  if (!b?.member_id || !Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return fail('잘못된 요청입니다')
  }

  const { data: before } = await supabaseAdmin.from('fee_payments').select('amount, mark')
    .eq('member_id', b.member_id).eq('year', year).eq('month', month).maybeSingle()
  const record = async (after: { amount: number; mark: string | null } | null) => {
    if (cellText(before) === cellText(after)) return
    await logAudit(g, { action: 'cell', member_id: b.member_id, ...(await memberLabel(b.member_id)), year, month, before: cellText(before), after: cellText(after) })
  }

  if (b.value === null) {
    const { error } = await supabaseAdmin.from('fee_payments').delete()
      .eq('member_id', b.member_id).eq('year', year).eq('month', month)
    if (error) return fail(error.message, 500)
    await record(null)
    return ok({ ok: true })
  }

  const amount = Number(b.value?.amount), mark = b.value?.mark ?? null
  if (!Number.isInteger(amount) || amount < 0 || amount > 100_000_000) return fail('금액이 올바르지 않습니다')
  if (mark !== null && !MARKS.includes(mark)) return fail('표시 값이 올바르지 않습니다')

  const { error } = await supabaseAdmin.from('fee_payments').upsert(
    { member_id: b.member_id, year, month, amount: mark ? 0 : amount, mark, updated_at: new Date().toISOString() },
    { onConflict: 'member_id,year,month' },
  )
  if (error) return fail(error.message, 500)
  await record({ amount: mark ? 0 : amount, mark })
  return ok({ ok: true })
}
