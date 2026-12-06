-- 영수증 여러 장, 예약금 메모·입력자
alter table fee_entries add column if not exists receipt_paths text[];
alter table fee_deposits add column if not exists memo text;
alter table fee_deposits add column if not exists created_by uuid;
alter table fee_deposits add column if not exists created_by_name text;
