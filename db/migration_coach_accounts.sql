-- 결제 방식 3가지(카드·현금·계좌)와 강사 본인 확인용 계정.
-- 이미 돌아가는 화면에 영향이 없도록 추가만 한다.

-- 1) 결제 방식: 계좌(transfer) 추가. 영수증은 카드만 필수.
alter table fee_entries drop constraint if exists fee_entries_method_check;
alter table fee_entries add constraint fee_entries_method_check check (method in ('card', 'cash', 'transfer'));
alter table fee_entries drop constraint if exists fee_entries_receipt_required;
alter table fee_entries add constraint fee_entries_receipt_required check (method <> 'card' or receipt_path is not null);

-- 2) 강사 계정(profiles.role = 'coach')을 장부의 강사와 연결
alter table profiles add column if not exists fee_coach_id uuid references fee_coaches(id) on delete set null;
