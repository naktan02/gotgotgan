# DB Migration 안내

곳곳간 DB schema 변경은 `backend/migrations/`의 TypeScript migration이 정본이다.
이 문서는 migration 운영 규칙과 큰 흐름만 설명한다.

## 실행

DB 준비와 migration은 한 운영 명령으로 실행한다.

```powershell
npm run database:prepare --workspace @place/backend
```

이 명령은 배포 설정에 있는 보호 파일에서 다음 권한을 구분해 사용한다.

- DB 관리자
- migration 계정 `place_owner`
- 일반 runtime 계정 `place_app`

애플리케이션 시작 과정에서 DDL을 실행하지 않는다.
일반 runtime 계정에는 migration 권한을 주지 않는다.

## 기본 규칙

- 적용된 migration 파일은 수정하지 않는다.
- 변경이 필요하면 다음 번호의 migration을 추가한다.
- 파일 번호는 증가 순서를 유지한다.
- 가능한 migration은 한 transaction에서 처리한다.
- transaction으로 처리할 수 없는 SQL은 별도 복구 방법이 있어야 한다.
- 동시에 두 migration runner가 실행되면 기다리며 꼬이기보다 안전하게 실패한다.
- migration history와 checksum이 현재 파일과 다르면 새 migration을 실행하지 않는다.

Migration history는 `place_migrations.applied_migrations`가 관리한다.

## 권한 원칙

각 Module은 자기 schema만 직접 관리한다.

- Access가 Membership과 권한을 관리한다.
- Places가 Canonical Place를 관리한다.
- Ingestion이 Source Observation과 Import 근거를 관리한다.
- Resolution이 장소 비교 근거를 관리한다.
- Library가 Collection·Tag·개인 Rating을 관리한다.
- Visits가 방문 기록을 관리한다.
- Writing이 글과 revision을 관리한다.
- Search가 검색용 읽기 데이터를 관리한다.

다른 Module이 편하다는 이유로 상대 schema의 수정 권한을 받지 않는다.

관찰 근거, 판단 기록과 이력은 가능한 한 append-only로 유지한다.
Runtime 계정이 과거 Evidence와 Audit를 임의로 수정·삭제할 수 있게 하지 않는다.

## 큰 변경 흐름

정확한 migration 번호와 SQL은 `backend/migrations/README.md`와 실제 파일을 본다.
큰 흐름은 다음과 같다.

| 범위 | 주요 변화 |
|---|---|
| 초기 | Canonical Place, Membership, OIDC Session |
| 장소 판단 | Source Observation, Candidate, Resolution, Redirect와 Lineage |
| 개인 기능 | Library, Visits, Writing |
| 검색 | Taxonomy, Search Projection, Suggestion |
| 외부 가져오기 | Provider Connection, Import, 상세정보 Job |
| 장소 비교 | Evidence Index, Match Assessment, Cluster Proposal |
| 공개 기능 | Collection 공유, Public Profile, Moderation, Appeal |
| 최신 보강 | Collection-first Library, Canonical Profile, Area·Media, Provider 상세 이력 |

README에 각 migration의 전체 SQL 의미를 다시 설명하지 않는다.

## 중요한 현재 규칙

### Owner

곳곳간에는 활성 Owner가 항상 있어야 한다.
일반 회원 역할 변경으로 마지막 Owner를 없애지 않는다.

### Collection-first Library

즐겨찾기의 기준은 Collection membership이다.
예전 `saved`/`wanted` 값은 호환을 위해 남을 수 있지만 새 기능의 정본으로 사용하지 않는다.

### Canonical Place Profile

외부 Provider 값을 그대로 Canonical Place에 덮어쓰지 않는다.
관찰 근거와 선택 근거를 보존한 새 Profile revision으로 발행한다.

### Provider 상세정보

같은 Provider Place의 상세정보를 다시 수집해도 이전 성공 관찰을 지우지 않는다.
새 관찰을 추가하고 변경 여부를 기록한다.

일시적 Provider 장애 때문에 마지막 정상 상세정보를 없애지 않는다.
사람 개입이 필요한 실패는 자동 재시도하지 않는다.

### Cursor와 Index

목록 Cursor와 실제 DB 정렬 순서가 같아야 한다.
동일 시각 값이 있어도 안정된 순서를 만들 수 있는 tie-breaker를 둔다.

새 Query를 만들 때는 실제 Filter와 정렬에 맞는 Index가 있는지 확인한다.

## 새 migration 추가 절차

1. 현재 마지막 migration 번호를 확인한다.
2. 변경 책임이 어느 Module에 있는지 확인한다.
3. 새 migration 파일을 추가한다.
4. runtime 계정 권한이 꼭 필요한 만큼만 늘어나는지 확인한다.
5. 실제 PostgreSQL/PostGIS에서 처음부터 전체 migration을 적용한다.
6. 기존 DB에 새 migration만 적용하는 경로도 확인한다.
7. runtime 계정의 DDL 거절을 다시 확인한다.
8. rollback 또는 forward-fix 방법을 정한다.

Migration의 정확한 table, column, index와 constraint는 실제 migration 파일과 통합 테스트가 정본이다.
