# DB 준비와 실행 중인 연결

| 호출 | 역할 |
|---|---|
| `prepareDatabase` | [보호 파일과 접속 권한](prepare-database.ts)을 확인한 뒤 확장과 구조를 준비한다. 접속 정보는 결과에 넣지 않는다 |
| `withDatabaseOwner` | 운영자가 기존 소유자 권한을 확인한 뒤 유지보수한다. 역할 생성이나 기동 시 DDL을 수행하지 않는다 |

두 호출은 [운영 명령](../../entrypoints/cli/)에서만 쓴다. HTTP·작업자·업무 모듈·브라우저에 관리자나 구조 변경 자격 증명을 주지 않는다.
[권한 규칙](../../../../docs/data/migrations.md) · [실행 절차](../../../../docs/operations/database-runbook.md)

## 실행 중인 서비스의 쓰기

[공통 트랜잭션](transaction.ts)은 연결 대여부터 확정·롤백과 반환까지 맡는다.
확정 결과가 불분명하거나 롤백이 실패하면 연결을 폐기한다. 쓰기를 자동 재시도하지 않는다.
보관함의 [명령 기록](../../modules/library/adapters/persistence/postgres-library-operation-receipts.ts)이 같은 요청의 잠금과 결과 재사용을 맡는다.
격리 수준을 지정하는 읽기와 독립 작업 임대는 별도로 관리한다.
