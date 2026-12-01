-- 2026-12-01 실행 기록: 회원·수업 앱 시절의 테이블과 계정 삭제 (백업은 backup/old-data-2026-12-01, git 제외)
-- 다시 실행할 필요는 없다. 무엇을 지웠는지 남겨 두기 위한 파일.

do $$
declare t text; r record;
begin
  foreach t in array array['lesson_slots', 'lesson_applications', 'payment_receipts', 'payments', 'lesson_plans', 'lesson_programs',
    'months', 'coach_blocks', 'family_members', 'member_applications', 'notifications', 'push_subscriptions', 'wta_config'] loop
    execute format('drop table if exists public.%I cascade', t);
  end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('approve_lesson_application', 'increment_completed_by') loop
    execute 'drop function ' || r.sig;
  end loop;
end $$;

-- 로그인하는 계정(대표, 결제담당)만 남긴다
delete from profiles where role not in ('owner', 'payment');
