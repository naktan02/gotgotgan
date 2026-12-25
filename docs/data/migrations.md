# DB 구조 변경과 권한

곳곳간의 [마이그레이션](../../backend/migrations/)은 새 DB에서도 번호 순서대로 적용한다.
이미 적용한 파일은 보존하고 구조 변경마다 다음 번호의 파일을 추가한다.

## 누가 어떤 권한을 쓰는가

| 실행 주체 | 허용 범위 | 중단할 조건 |
|---|---|---|
| `place_admin` | 역할·접속 권한과 `postgis`·`pg_trgm`을 준비한다 | DB·역할이 다르거나 확장 소유자가 일치하지 않는다 |
| `place_owner` | 스키마와 `place_migrations.applied_migrations` 이력을 관리한다 | 다른 실행자가 잠금을 갖고 있거나 적용 순서가 다르다 |
| `place_app` | [담당 기능](ownership-and-isolation.md)에 필요한 데이터만 읽고 쓴다 | DDL, 소유권 변경, 적용 이력 조작이 가능하다 |

[준비 코드](../../backend/src/platform/database/prepare-database.ts)는 관리자 작업과 구조 변경을 별도 트랜잭션으로 처리한다.
구조 변경은 `up` 방향으로 한 번에 적용한다. 애플리케이션 시작 시에는 실행하지 않는다.

## 새 변경은 어떻게 검증하는가

| 검토 대상 | 통과 기준 |
|---|---|
| 파일 | 한 파일에 한 가지 변경만 둔다. 다른 프로젝트와 업무 모듈의 코드를 불러오지 않는다 |
| 소유권 | [회원 권한](../security/README.md)과 마지막 소유자를 보호한다. 관측·판정·방문·글 이력을 일괄 수정하거나 삭제할 권한을 주지 않는다 |
| 새 DB | [일회용 DB 검사](../operations/database-runbook.md)에서 처음부터 적용한 뒤 다시 실행해 추가 변경이 없는지 본다 |
| 제약과 자료 | 자료를 변환한다면 대표 행을 넣고 [전후의 키와 출처](../../backend/tests/integration/transfer-operations/migration-legacy-upgrade.test.mjs)를 대조한다. 소유자나 연결이 모호하면 중단한다 |
| 조회 비용 | 페이지 순서가 같은 값에는 고유 키를 더한다. 필터·정렬과 [실제 인덱스 사용](postgresql-postgis.md)을 대조한다 |
| 복구 | 되돌릴 수 있는 범위를 명시한다. 자료를 잃는 역변환은 막고 새 변경으로 복구한다. 트랜잭션 밖 작업은 별도 복구 절차가 필요하다 |

[개인 장소 저장 규칙](personal-places.md) · [공용 장소 판정](../domain/ingestion-and-resolution.md) · [백업과 복원](backup-and-restore.md)
