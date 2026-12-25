# DB 구조 변경 파일

현재 구조는 이 폴더의 번호가 붙은 TypeScript 파일을 순서대로 적용한 결과다.
중간의 빈 번호는 채우지 않는다.

| 할 일 | 기준 |
|---|---|
| 새 파일 추가 | [권한과 검증 규칙](../../docs/data/migrations.md) |
| DB 준비와 일회용 검증 | [운영 절차](../../docs/operations/database-runbook.md) · [실행 코드](../src/platform/database/prepare-database.ts) |
| 적용 결과 대조 | [DB 권한·제약 검사](../tests/integration/database-migrations.test.mjs) · [자료 변환 검사](../tests/integration/transfer-operations/migration-legacy-upgrade.test.mjs) |
