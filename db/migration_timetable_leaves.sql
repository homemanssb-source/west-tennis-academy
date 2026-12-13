-- 휴원(방학 등으로 잠깐 쉼)과 그 자리에 임시로 들어오는 회원
-- 시간표 칸(tt_slots)은 건드리지 않고 덮어 보여 준다. 그래서 돌아오는 달이 되면 따로 손대지 않아도
-- 원래 회원이 다시 보이고 임시 회원은 빠진다.
-- Supabase SQL Editor 에서 1회 실행. 여러 번 실행해도 안전.

create table if not exists tt_leaves (
  id               uuid primary key default gen_random_uuid(),
  coach_id         uuid not null references fee_coaches(id) on delete cascade,
  weekday          int  not null check (weekday between 0 and 6),          -- 0=월 … 6=일
  start_min        int  not null check (start_min between 0 and 1420 and start_min % 20 = 0),
  end_min          int  not null check (end_min between 20 and 1440 and end_min % 20 = 0),
  name             text not null,                    -- 쉬는 회원 (시간표 칸에 적힌 이름 그대로)
  from_ym          int  not null,                    -- 쉬기 시작하는 달 (연×12 + 월)
  return_ym        int,                              -- 다시 나오는 달. null = 미정
  sub_names        text[] not null default '{}',     -- 쉬는 동안 임시로 들어온 회원
  memo             text,
  deposit_id       uuid references fee_deposits(id) on delete set null,   -- 예약금과 함께 넣은 경우
  created_by_name  text,
  created_at       timestamptz not null default now(),
  check (end_min > start_min),
  check (return_ym is null or return_ym > from_ym)
);
create index if not exists tt_leaves_cell_idx on tt_leaves(coach_id, weekday, start_min);
create index if not exists tt_leaves_return_idx on tt_leaves(return_ym);

alter table tt_leaves enable row level security;
grant select, insert, update, delete on tt_leaves to service_role;
