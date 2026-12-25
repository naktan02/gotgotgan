# 데이터베이스 운영

개발 DB를 비운 뒤에는 [로컬 준비 순서](local-development.md)를 따른다.
[남은 백업과 수집 파일](development-storage.md)은 별도다. 운영 DB에는 아래 복구 기준을 적용한다.

곳곳간은 전용 PostGIS를 사용한다.

정본 배포 입력:

- `deploy/database-runtime.json`
- `deploy/compose.database.yml`

이 파일이 있다고 Production DB가 자동으로 활성화되는 것은 아니다.

## DB 준비

배포가 먼저 Manifest에 선언된 Secret 파일을 준비한다.

그다음 Operator 경계에서 실행한다.

```powershell
npm run database:prepare --workspace @place/backend
```

이 명령은 다음을 확인한다.

- 대상 DB 이름이 `place`인가
- 관리자 역할이 `place_admin`인가
- Migration/Runtime role이 예상한 소유권인가
- PostGIS와 `pg_trgm`을 관리자 권한으로 준비할 수 있는가
- Migration을 `place_owner`로 적용할 수 있는가

Runtime 시작 과정에서 자동 DDL을 실행하지 않는다.

`place_app`은 Runtime DML만 사용한다.
Schema, ownership, migration metadata를 바꾸지 못해야 한다.

## Migration 원칙

이미 적용한 Migration 파일을 수정하지 않는다.
새 변경은 다음 번호의 Migration으로 추가한다.

Migration의 정본은 `backend/migrations/`이다.
이 문서에 모든 Migration 내용을 반복하지 않는다.

Legacy DB는 각 Migration의 명시적 Reconciliation Gate를 통과해야 한다.
Gate를 통과시키려고 사용자 데이터를 삭제하거나 Constraint를 수동 우회하지 않는다.

## Legacy Collection 전환

Migration `000035`는 기존 저장 장소를 Collection membership 기준으로 전환하는 Gate를 포함한다.

분류되지 않은 legacy 장소가 남아 있으면 자동으로 임의 Collection에 넣지 않는다.
먼저 사용자 의도에 맞게 정리한다.

## Legacy Import Migration

과거 `000049` Upgrade 경로에서 기존 Import row와 NOT NULL/PK Constraint 순서가 충돌한 문제가 있었다.

현재 회귀는 다음을 확인한다.

- Source kind 보존
- 기존 identifier/data 보존
- 없는 Connection을 새로 만들지 않음
- Constraint 전환 순서가 안전함

검증 위치:

```text
backend/tests/integration/transfer-operations/migration-legacy-upgrade.test.mjs
```

이미 적용된 Migration을 다시 실행하거나 수동으로 history를 고치지 않는다.

## Disposable DB 검증

Test-owned PostgreSQL host를 명시한다.

```powershell
$env:PLACE_DATABASE_TEST_HOST='<test-owned-host>'
npm run test:database
```

이 검사는 실제 PostGIS DB에서 다음을 확인한다.

- 반복 prepare의 멱등성
- Runtime role의 필요한 DML
- DDL 거부
- Ownership 변경 거부
- Migration metadata 변경 거부
- 필요한 Spatial/Text index 사용
- Membership/Owner 동시성 규칙
- Browser Auth 암호화 상태의 여러 Pool 공유

Test 통과는 운영 Backup/Restore 준비를 대신하지 않는다.

## Backup / Restore 검증

Repository는 Disposable DB 수준의 Recovery 검증을 제공한다.

```powershell
$env:PLACE_DATABASE_TEST_HOST='<test-owned-host>'
npm run test:database-recovery
```

성공하면 `place-database-recovery-evidence.v1` 형태의 검증 결과를 만들 수 있다.

확인하는 것:

- Credential rotation
- 격리된 Restore DB
- PostGIS/index/data 복구
- Runtime DDL 거부
- Dump 안 민감 자료 처리
- 올바른 key를 사용한 Browser Session 복구

검증용 Container와 임시 파일은 종료 뒤 정리한다.

## 운영 전 추가 조건

실제 활성화 전에는 환경별로 다음을 정해야 한다.

- 암호화 Off-host Backup 위치
- Backup 주기
- Retention
- Restore 주기
- 복구 Owner
- RPO/RTO
- Alert
- 실제 Recovery 기록

Source-only test 결과를 운영 DR 완료로 표시하지 않는다.

## 금지 사항

- Runtime process에서 DDL 실행
- Production DB에 직접 Migration 실험
- 적용된 Migration 수정
- Backup 없이 Legacy Gate 우회
- 다른 제품 DB와 Cross-service join
- Secret 값을 Git/일반 로그에 기록

DB 구조와 Migration 번호의 현재 목록은 Source가 정본이다.
운영자는 이 문서의 수명주기 원칙과 실제 Migration 검증을 함께 사용한다.
