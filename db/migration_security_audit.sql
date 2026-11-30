-- 1) 장부 변경 기록 테이블
-- 2) 예전(회원·수업) 테이블 잠금: 공개(anon) 키로 읽히던 것을 막는다. 앱은 서버 키만 쓰므로 영향 없음.
-- Supabase SQL Editor 에서 1회 실행. 여러 번 실행해도 안전.

create table if not exists fee_audit (
  id            uuid primary key default gen_random_uuid(),
  at            timestamptz not null default now(),
  actor_id      uuid,
  actor_name    text,
  action        text not null,          -- cell | entry_cancel | member_delete | member_rename
  member_id     uuid,
  member_name   text,
  coach_name    text,
  year          int,
  month         int,
  before_value  text,
  after_value   text
);
create index if not exists fee_audit_period_idx on fee_audit(year, month, at desc);
alter table fee_audit enable row level security;
grant select, insert on fee_audit to service_role;

do $$
declare
  t text;
  pol record;
begin
  foreach t in array array[
    'profiles', 'lesson_plans', 'lesson_slots', 'lesson_applications', 'lesson_programs', 'months',
    'coach_blocks', 'family_members', 'member_applications', 'notifications', 'push_subscriptions',
    'payments', 'payment_receipts', 'makeup_bookings', 'coach_stats', 'wta_config'
  ] loop
    if to_regclass('public.' || t) is not null and (select relkind from pg_class where oid = to_regclass('public.' || t)) = 'r' then
      execute format('alter table public.%I enable row level security', t);
      for pol in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
        execute format('drop policy %I on public.%I', pol.policyname, t);
      end loop;
      execute format('revoke all on public.%I from anon, authenticated', t);
      execute format('grant select, insert, update, delete on public.%I to service_role', t);
    end if;
  end loop;
end $$;
