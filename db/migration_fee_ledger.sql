-- 강사료 장부 (기존 구글 스프레드시트 "WTA_강사료" 대체)
-- Supabase SQL Editor 에서 1회 실행. 여러 번 실행해도 안전(IF NOT EXISTS).

-- 강사 (시트 1장 = 강사 1명)
create table if not exists fee_coaches (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  sort_order  int  not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

-- 회원 행 (강사별_회원결제 시트의 한 줄)
create table if not exists fee_members (
  id          uuid primary key default gen_random_uuid(),
  coach_id    uuid not null references fee_coaches(id) on delete cascade,
  name        text not null,
  sort_order  int  not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists fee_members_coach_idx on fee_members(coach_id, sort_order);

-- 월별 결제 셀. 행이 없으면 빈칸.
--   mark: 'stopped' = 중단, 'none' = '-'(해당 없음), 'group' = 그룹
create table if not exists fee_payments (
  member_id   uuid not null references fee_members(id) on delete cascade,
  year        int  not null,
  month       int  not null check (month between 1 and 12),
  amount      int  not null default 0 check (amount >= 0),
  mark        text check (mark in ('stopped', 'none', 'group')),
  updated_at  timestamptz not null default now(),
  primary key (member_id, year, month)
);
create index if not exists fee_payments_year_idx on fee_payments(year, month);

-- 강사 × 월 정산 조건. 행이 없으면 기본값(분배율 50%, 추가금 0, 그룹레슨 0시간).
create table if not exists fee_coach_months (
  coach_id      uuid not null references fee_coaches(id) on delete cascade,
  year          int  not null,
  month         int  not null check (month between 1 and 12),
  coach_pct     int  not null default 50 check (coach_pct between 0 and 100),  -- 강사 분배율(%)
  extra_amount  int  not null default 0,          -- 강사 추가금액(학원 분배금에서 지급)
  group_hours   numeric(6,1) not null default 0,  -- 그룹레슨 시간
  group_rate    int  not null default 50000,      -- 그룹레슨 시간당 강사료
  primary key (coach_id, year, month)
);

-- 방학 예약금
create table if not exists fee_deposits (
  id               uuid primary key default gen_random_uuid(),
  year             int  not null,
  member_name      text not null,
  amount           int  not null default 0,
  paid_on          date,
  coach_name       text,
  deduct_month     int check (deduct_month between 1 and 12),
  deducted_amount  int,
  created_at       timestamptz not null default now()
);
create index if not exists fee_deposits_year_idx on fee_deposits(year, paid_on);

-- 서버(service_role)에서만 접근. anon 키로는 조회 불가.
alter table fee_coaches       enable row level security;
alter table fee_members       enable row level security;
alter table fee_payments      enable row level security;
alter table fee_coach_months  enable row level security;
alter table fee_deposits      enable row level security;

-- SQL 로 만든 테이블은 API 역할에 권한이 자동으로 붙지 않는다. 서버 역할에만 부여.
grant select, insert, update, delete on fee_coaches, fee_members, fee_payments, fee_coach_months, fee_deposits to service_role;
