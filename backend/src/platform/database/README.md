# Database lifecycle platform

This module hides Place database contract parsing, protected secret-file reads, least-privilege role
provisioning, PostGIS ownership, migration locking, and connection cleanup behind one
`prepareDatabase` interface. It returns an audit-safe result and never exposes connection details.
Explicit owner-only maintenance uses `withDatabaseOwner` in the same module so it reuses protected
file parsing and connected-role validation without provisioning roles or running startup DDL.

Only the explicit CLI entrypoint may invoke it. HTTP, Worker, business modules, and browsers never
receive administrator or migration credentials and never run DDL.

## 실행 중인 서비스의 쓰기

[공통 트랜잭션](transaction.ts)은 연결 대여부터 확정·롤백과 반환까지 맡는다.
확정 결과가 불분명하거나 롤백이 실패하면 연결을 폐기한다. 쓰기를 자동 재시도하지 않는다.
보관함의 [명령 기록](../../modules/library/adapters/persistence/postgres-library-operation-receipts.ts)이 같은 요청의 잠금과 결과 재사용을 맡는다.
격리 수준을 지정하는 읽기와 독립 작업 임대는 별도로 관리한다.
