-- 시간표를 달마다 다르게: 각 칸에 적용 기간 [from_ym, until_ym) 을 둔다 (ym = 연×12 + 월).
-- 어느 달에 넣은 수업은 그 달부터 보이고, 뺀 수업은 그 전 달까지만 보인다.
-- 기존 칸은 from_ym = 0 (처음부터 있던 것으로 취급).
-- Supabase SQL Editor 에서 1회 실행. 여러 번 실행해도 안전.

alter table tt_slots add column if not exists id uuid not null default gen_random_uuid();
alter table tt_slots add column if not exists from_ym int not null default 0;
alter table tt_slots add column if not exists until_ym int;

do $$
begin
  -- 한 칸에 기간별로 여러 행이 생기므로 기본키를 (강사, 요일, 시각) 에서 id 로 바꾼다
  if exists (
    select 1 from information_schema.key_column_usage
    where table_name = 'tt_slots' and constraint_name = 'tt_slots_pkey' and column_name = 'coach_id'
  ) then
    alter table tt_slots drop constraint tt_slots_pkey;
    alter table tt_slots add primary key (id);
  end if;
end $$;

create index if not exists tt_slots_cell_idx on tt_slots(coach_id, weekday, start_min);
