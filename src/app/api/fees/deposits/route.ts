import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'

const COLS = 'id, year, member_name, amount, paid_on, coach_name, deduct_month, deducted_amount'

function clean(b: Record<string, unknown>) {
  const out: Record<string, unknown> = {}
  if (typeof b.member_name === 'string') out.member_name = b.member_name.trim()
  if ('amount' in b) out.amount = Math.max(0, Math.round(Number(b.amount) || 0))
  if ('paid_on' in b) out.paid_on = b.paid_on || null
  if ('coach_name' in b) out.coach_name = (b.coach_name as string) || null
  if ('deduct_month' in b) {
    const m = Number(b.deduct_month)
    out.deduct_month = Number.isInteger(m) && m >= 1 && m <= 12 ? m : null
  }
  if ('deducted_amount' in b) {
    const v = b.deducted_amount
    out.deducted_amount = v === null || v === '' ? null : Math.max(0, Math.round(Number(v) || 0))
  }
  return out
}

export async function GET(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const year = parseInt(req.nextUrl.searchParams.get('year') ?? '', 10) || new Date().getFullYear()
  const { data, error } = await supabaseAdmin.from('fee_deposits').select(COLS)
    .eq('year', year).order('paid_on', { nullsFirst: false }).order('created_at')
  if (error) return fail(error.message, 500)
  return ok(data, { sensitive: true })
}

export async function POST(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  const row = clean(b ?? {})
  const year = Number(b?.year)
  if (!row.member_name || !Number.isInteger(year)) return fail('회원명을 입력하세요')
  const { data, error } = await supabaseAdmin.from('fee_deposits').insert({ ...row, year }).select(COLS).single()
  if (error) return fail(error.message, 500)
  return ok(data)
}

export async function PATCH(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null)
  if (!b?.id) return fail('잘못된 요청입니다')
  const row = clean(b)
  if (row.member_name === '') return fail('회원명을 입력하세요')
  const { data, error } = await supabaseAdmin.from('fee_deposits').update(row).eq('id', b.id).select(COLS).single()
  if (error) return fail(error.message, 500)
  return ok(data)
}

export async function DELETE(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return fail('잘못된 요청입니다')
  const { error } = await supabaseAdmin.from('fee_deposits').delete().eq('id', id)
  if (error) return fail(error.message, 500)
  return ok({ ok: true })
}
