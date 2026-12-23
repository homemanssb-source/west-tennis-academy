-- 결제 입력에 "이달 수업 횟수" 칸. 비워 두면 null (횟수를 적지 않은 입력).
-- 한 달에 여러 번 결제하면 그 달 횟수는 입력들의 합이다. 시간표에 "출석/횟수"로 보여 준다.
alter table fee_entries add column if not exists lessons int check (lessons is null or lessons between 1 and 99);
