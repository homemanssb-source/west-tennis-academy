-- 수업 기록: 그룹 출석부를 개인 레슨까지 넓히고, "수업 없음" 표시를 더한다.
--   present = 수업함(출석), absent = 결석, off = 수업 없음(취소·휴강·이번 달 결제에서 뺀 날)
-- 횟수는 present 만 센다. off 와 체크하지 않은 날은 세지 않는다.
-- db/migration_attendance.sql, db/migration_attendance_groups.sql 을 실행한 뒤에
-- Supabase SQL Editor 에서 1회 실행. 여러 번 실행해도 안전.

alter table tt_attendance drop constraint if exists tt_attendance_status_check;
alter table tt_attendance add  constraint tt_attendance_status_check check (status in ('present', 'absent', 'off'));

-- 메모: 취소 사유, 보강 약속 같은 것을 기록마다 적는다
alter table tt_attendance add column if not exists memo text;
