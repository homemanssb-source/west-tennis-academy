-- 강사가 그만둔 날짜. 그만둔 해까지만 장부에 보이고 다음 해부터는 숨긴다.
-- Supabase SQL Editor 에서 1회 실행. 여러 번 실행해도 안전.
alter table fee_coaches add column if not exists ended_on date;
