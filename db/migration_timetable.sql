-- 고정 주간 시간표 (날짜·월·휴강·금액 없음. 한 번 넣으면 지울 때까지 매주 반복)
-- Supabase SQL Editor 에서 1회 실행. 여러 번 실행해도 안전.

-- 시간표 한 칸 = 강사 × 요일 × 시작시각(20분 단위). names 가 2명 이상이면 그룹 수업.
create table if not exists tt_slots (
  coach_id    uuid not null references fee_coaches(id) on delete cascade,
  weekday     int  not null check (weekday between 0 and 6),          -- 0=월 … 6=일
  start_min   int  not null check (start_min between 0 and 1420 and start_min % 20 = 0),  -- 자정부터 분
  names       text[] not null check (cardinality(names) > 0),
  updated_at  timestamptz not null default now(),
  primary key (coach_id, weekday, start_min)
);

-- 강사별 요일 근무시간. 행이 없으면 그 요일은 표 전체 시간대가 근무시간.
create table if not exists tt_coach_hours (
  coach_id   uuid not null references fee_coaches(id) on delete cascade,
  weekday    int  not null check (weekday between 0 and 6),
  is_off     boolean not null default false,   -- true = 쉬는 날
  start_min  int  not null default 360,
  end_min    int  not null default 1320,
  primary key (coach_id, weekday)
);

alter table tt_slots       enable row level security;
alter table tt_coach_hours enable row level security;
grant select, insert, update, delete on tt_slots, tt_coach_hours to service_role;
