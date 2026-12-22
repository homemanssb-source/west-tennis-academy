-- 그룹 수업 시간 직접 만들기 (예: 16:00~17:30, 17:30~19:00).
-- 시간표(20분 단위 칸)에 넣지 않는 그룹 수업을 강사·요일·시작~끝 시각으로 따로 정한다.
-- 명단은 기간 등록(tt_enrollments)으로 채운다.
-- db/migration_attendance.sql 을 실행한 뒤에 Supabase SQL Editor 에서 1회 실행. 여러 번 실행해도 안전.

create table if not exists tt_group_times (
  id          uuid primary key default gen_random_uuid(),
  coach_id    uuid not null references fee_coaches(id) on delete cascade,   -- 담당 강사
  weekdays    int[] not null check (cardinality(weekdays) > 0),             -- 0=월 … 6=일
  start_min   int  not null check (start_min between 0 and 1435 and start_min % 5 = 0),
  end_min     int  not null check (end_min between 5 and 1440 and end_min % 5 = 0),
  created_at  timestamptz not null default now(),
  check (end_min > start_min),
  unique (coach_id, start_min)
);

alter table tt_group_times enable row level security;
grant select, insert, update, delete on tt_group_times to service_role;

-- 5시 30분처럼 20분 단위가 아닌 시작 시각도 적을 수 있게 한다 (5분 단위)
alter table tt_attendance  drop constraint if exists tt_attendance_start_min_check;
alter table tt_attendance  add  constraint tt_attendance_start_min_check  check (start_min between 0 and 1435 and start_min % 5 = 0);
alter table tt_enrollments drop constraint if exists tt_enrollments_start_min_check;
alter table tt_enrollments add  constraint tt_enrollments_start_min_check check (start_min between 0 and 1435 and start_min % 5 = 0);

-- 보강 연결: 자기 반이 아닌 수업에 온 기록(is_guest)이 어느 날 어느 수업을 대신한 것인지.
-- 같은 달 안의 자기 수업 하나를 가리킨다. 비어 있으면 아직 대신할 날짜를 고르지 않은 것.
alter table tt_attendance add column if not exists makeup_date       date;
alter table tt_attendance add column if not exists makeup_coach_id   uuid;
alter table tt_attendance add column if not exists makeup_start_min  int;
create index if not exists tt_attendance_makeup_idx on tt_attendance(makeup_date) where makeup_date is not null;
