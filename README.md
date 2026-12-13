# WTA 운영 관리

서부 테니스 아카데미의 주간 시간표와 강사료 장부를 관리하는 내부용 앱입니다.
대표(owner)와 결제담당(payment)만 로그인합니다. 회원과 강사는 앱을 쓰지 않습니다.

## 화면

| 경로 | 누가 | 내용 |
|---|---|---|
| `/payment/timetable` | 대표(수정), 결제담당(보기) | 달별 주간 시간표, 결제 여부 색 표시, 빈 시간 찾기 |
| `/payment/entry` | 대표, 결제담당 | 선생님·회원 검색 → 금액 입력, 영수증 첨부(현금만 생략) |
| `/payment/fees` | 대표 | 회원결제 표, 입력내역·변경 기록, 결제자목록, 지급명세서, 대시보드, 업체수익, 방학예약금 |
| `/owner/settings` | 대표 | 결제담당 계정, PIN 초기화 |

## 정산 규칙 (`src/lib/feeCalc.ts`)

매출 → 카드수수료 1% → 부가세 10% → 강사 분배율. 지급액 = 매출 분배 + 추가금액 + 그룹레슨 강사료(시간 × 시간당 금액, 매출 아님).
소득세 3%와 지방소득세 0.3%를 각각 10원 미만 절사해 빼면 송금액입니다.
분배율과 추가금액은 달마다 정할 수 있고, 정하지 않은 달은 가장 가까운 이전 달 값을 이어받습니다.

## 데이터베이스 (Supabase)

`db/` 의 SQL 을 SQL Editor 에서 실행합니다. 모든 테이블은 RLS 가 켜져 있고 서버(service_role)만 접근합니다.

| 파일 | 내용 |
|---|---|
| `migration_fee_ledger.sql` | 강사, 회원, 월별 결제, 정산 조건, 방학예약금 |
| `migration_fee_entries.sql` | 결제 입력 기록 (영수증은 비공개 버킷 `fee-receipts`) |
| `migration_timetable.sql`, `migration_timetable_months.sql` | 주간 시간표, 달별 적용 기간 |
| `migration_timetable_leaves.sql` | 휴원(방학 등으로 잠깐 쉼)과 그 자리의 임시 회원 |
| `migration_coach_ended.sql` | 강사 그만둔 날짜 |
| `migration_security_audit.sql` | 장부 변경 기록, 예전 테이블 잠금 |

DB 구조를 바꿀 때는 이전 버전 코드도 동작하는 변경(열 추가 등)을 먼저 적용하고, 배포가 끝난 뒤 나머지를 적용합니다.

## 환경 변수

`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`(로그인 쿠키 서명), `SETUP_SECRET`(최초 운영자 생성), Upstash 로그인 제한용 키.

## 스크립트

- `scripts/fee_excel_to_sql.py` — 예전 강사료 엑셀을 SQL/JSON 으로 변환
- `scripts/fee_import.mjs` — 변환한 JSON 을 빈 장부에 넣기
- `scripts/reset_pin.mjs` — PIN 을 잊었을 때 임시 PIN 발급 (`node scripts/reset_pin.mjs owner`)

## 개발

```bash
npm run dev
npx tsc --noEmit
```
