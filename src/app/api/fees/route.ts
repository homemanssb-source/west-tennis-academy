import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'

// 강사료 장부 전체(연도별). 화면에서 정산을 계산하므로 원본 데이터만 내려준다.
export async function GET(req: NextRequest) {
  const g = await requireRole('owner', 'payment')
  if (g instanceof NextResponse) return g

  const year = parseInt(req.nextUrl.searchParams.get('year') ?? '', 10) || new Date().getFullYear()

  const [coaches, members, terms] = await Promise.all([
    supabaseAdmin.from('fee_coaches').select('id, name, sort_order, is_active').order('sort_order'),
    supabaseAdmin.from('fee_members').select('id, coach_id, name, sort_order').order('sort_order').order('created_at').limit(5000),
    supabaseAdmin.from('fee_coach_months')
      .select('coach_id, year, month, coach_pct, extra_amount, group_hours, group_rate').eq('year', year),
  ])
  const err = coaches.error ?? members.error ?? terms.error
  if (err) return fail(err.message, 500)

  // Supabase 기본 1000행 제한 → 페이지 단위로 모두 읽는다
  const payments: unknown[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin.from('fee_payments')
      .select('member_id, year, month, amount, mark')
      .eq('year', year).order('member_id').order('month').range(from, from + 999)
    if (error) return fail(error.message, 500)
    payments.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }

  return ok({
    year,
    role: g.role,
    coaches: coaches.data,
    members: members.data,
    payments,
    coachMonths: (terms.data ?? []).map(t => ({ ...t, group_hours: Number(t.group_hours) })),
  }, { sensitive: true })
}
