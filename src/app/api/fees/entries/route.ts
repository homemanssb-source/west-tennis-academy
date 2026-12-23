import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/authz'
import { ok, fail } from '@/lib/respond'
import { lessonsMissing } from '@/lib/lessonCounts'

const BUCKET = 'fee-receipts'

/**
 * 대표용 결제 입력 내역.
 *   ?year=&month=   → 그 달에 귀속된 입력 기록 목록
 *   ?receipt=<id>   → 영수증 사진을 볼 수 있는 임시 주소(5분)
 *   ?audit=1&year=&month= → 장부 변경 기록
 */
export async function GET(req: NextRequest) {
  const g = await requireRole('owner')
  if (g instanceof NextResponse) return g
  const sp = req.nextUrl.searchParams

  const receiptId = sp.get('receipt')
  if (receiptId) {
    const { data: e } = await supabaseAdmin.from('fee_entries').select('receipt_path').eq('id', receiptId).maybeSingle()
    if (!e?.receipt_path) return fail('영수증이 없습니다', 404)
    const { data, error } = await supabaseAdmin.storage.from(BUCKET).createSignedUrl(e.receipt_path, 300)
    if (error || !data) return fail(error?.message ?? '영수증을 열 수 없습니다', 500)
    return ok({ url: data.signedUrl }, { sensitive: true })
  }

  if (sp.get('audit')) {
    const y = Number(sp.get('year')), m = Number(sp.get('month'))
    if (!Number.isInteger(y) || !Number.isInteger(m)) return fail('잘못된 요청입니다')
    // 그 달 칸을 고친 기록 + 그 달에 일어난 회원 이름 변경·삭제
    const from = new Date(Date.UTC(y, m - 1, 1) - 9 * 3600 * 1000).toISOString()
    const to = new Date(Date.UTC(y, m, 1) - 9 * 3600 * 1000).toISOString()
    const { data, error } = await supabaseAdmin.from('fee_audit')
      .select('id, at, actor_name, action, member_name, coach_name, year, month, before_value, after_value')
      .or(`and(year.eq.${y},month.eq.${m}),and(year.is.null,at.gte.${from},at.lt.${to})`)
      .order('at', { ascending: false }).limit(1000)
    if (error) return fail(error.message, 500)
    return ok(data, { sensitive: true })
  }

  const year = Number(sp.get('year')), month = Number(sp.get('month'))
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return fail('잘못된 요청입니다')
  const COLS = 'id, amount, method, receipt_path, receipt_paths, memo, created_by_name, created_at, member:fee_members(name, coach:fee_coaches(name))'
  const run = (cols: string) => supabaseAdmin.from('fee_entries').select(cols)
    .eq('year', year).eq('month', month).order('created_at', { ascending: false }).limit(2000)
  // 횟수 칸을 아직 만들지 않았으면 빼고 읽는다
  let { data, error } = await run(COLS + ', lessons')
  if (lessonsMissing(error)) ({ data, error } = await run(COLS))
  if (error) return fail(error.message, 500)

  type Row = {
    id: string; amount: number; method: string; receipt_path: string | null; receipt_paths: string[] | null; memo: string | null; created_by_name: string | null; created_at: string; lessons?: number | null
    member: { name: string; coach: { name: string } | { name: string }[] | null } | { name: string; coach: { name: string } | { name: string }[] | null }[] | null
  }
  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)
  return ok((data as unknown as Row[]).map(r => {
    const m = one(r.member)
    return {
      id: r.id, amount: r.amount, method: r.method, has_receipt: !!r.receipt_path, receipt_count: r.receipt_paths?.length || (r.receipt_path ? 1 : 0), memo: r.memo ?? null, lessons: r.lessons ?? null,
      created_by_name: r.created_by_name, created_at: r.created_at,
      member_name: m?.name ?? '', coach_name: one(m?.coach)?.name ?? '',
    }
  }), { sensitive: true })
}
