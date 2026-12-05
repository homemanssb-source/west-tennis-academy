-- 결제 입력 메모
alter table fee_entries add column if not exists memo text;
