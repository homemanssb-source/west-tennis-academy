-- 그룹 수업 출석부. 명단은 시간표(tt_slots + tt_leaves)에서 그대로 나오고, 여기에는 날짜별 출석만 적는다.
-- 수업 하나 = 강사 × 날짜 × 시작시각. 행이 없으면 아직 체크하지 않은 것.
-- is_guest = 그 반 명단에 없는 아이가 그날만 와서 수업을 들은 경우(다른 타임에서 옮겨 옴).
-- Supabase SQL Editor 에서 1회 실행. 여러 번 실행해도 안전.

create table if not exists tt_attendance (
  id               uuid primary key default gen_random_uuid(),
  date             date not null,
  coach_id         uuid not null references fee_coaches(id) on delete cascade,
  start_min        int  not null check (start_min between 0 and 1420 and start_min % 20 = 0),
  name             text not null,                                  -- 시간표에 적힌 이름 그대로
  status           text not null check (status in ('present', 'absent')),
  is_guest         boolean not null default false,
  updated_by_name  text,
  updated_at       timestamptz not null default now(),
  unique (date, coach_id, start_min, name)
);
create index if not exists tt_attendance_date_idx on tt_attendance(date);

alter table tt_attendance enable row level security;
grant select, insert, update, delete on tt_attendance to service_role;

-- 그룹 수업 기간 등록: 학생을 어느 수업(강사 × 시작시각)에, 무슨 요일에, 며칠부터 며칠까지 넣을지.
-- 시간표에 적힌 명단 위에 날짜 단위로 덧붙는다. 결제담당·운영자가 넣는다.
create table if not exists tt_enrollments (
  id               uuid primary key default gen_random_uuid(),
  coach_id         uuid not null references fee_coaches(id) on delete cascade,
  start_min        int  not null check (start_min between 0 and 1420 and start_min % 20 = 0),
  name             text not null,
  weekdays         int[] not null check (cardinality(weekdays) > 0),   -- 0=월 … 6=일
  from_date        date not null,
  until_date       date,                                               -- 이 날까지 수업. null = 정해지지 않음
  created_by_name  text,
  created_at       timestamptz not null default now(),
  check (until_date is null or until_date >= from_date)
);
create index if not exists tt_enrollments_class_idx on tt_enrollments(coach_id, start_min);

alter table tt_enrollments enable row level security;
grant select, insert, update, delete on tt_enrollments to service_role;
