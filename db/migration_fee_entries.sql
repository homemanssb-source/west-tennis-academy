-- 결제 입력 기록 (결제담당이 회원을 검색해 금액을 넣을 때마다 1건)
-- 영수증 사진은 Storage 비공개 버킷 'fee-receipts' 에 저장한다. 현금 결제는 영수증 없이 입력 가능.
-- Supabase SQL Editor 에서 1회 실행. 여러 번 실행해도 안전.

create table if not exists fee_entries (
  id               uuid primary key default gen_random_uuid(),
  member_id        uuid not null references fee_members(id) on delete cascade,
  year             int  not null,
  month            int  not null check (month between 1 and 12),
  amount           int  not null check (amount > 0),
  method           text not null check (method in ('card', 'cash')),
  receipt_path     text,
  created_by       uuid,
  created_by_name  text,
  created_at       timestamptz not null default now(),
  -- 현금이 아니면 영수증이 반드시 있어야 한다
  constraint fee_entries_receipt_required check (method = 'cash' or receipt_path is not null)
);
create index if not exists fee_entries_period_idx on fee_entries(year, month, created_at desc);
create index if not exists fee_entries_member_idx on fee_entries(member_id, year, month);

alter table fee_entries enable row level security;
grant select, insert, update, delete on fee_entries to service_role;
