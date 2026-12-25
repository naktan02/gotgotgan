# Backend migration 안내

이 폴더에는 Place DB schema 변경을 순서대로 둔다.
실제 schema 내용의 정본은 각 migration 파일이다.
README에 migration 내용을 다시 길게 복사하지 않는다.

## 기본 규칙

- 파일명은 증가하는 번호를 사용한다.
- 이미 적용한 migration은 수정하지 않는다.
- 변경이 필요하면 새 migration을 추가한다.
- migration은 `place_owner` 권한으로만 실행한다.
- 일반 runtime 계정은 schema를 바꾸지 않는다.
- migration 파일은 다른 프로젝트 소스나 업무 모듈을 import하지 않는다.
- rollback이 가능한 변경이면 rollback 조건도 명확히 둔다.

## 권한 원칙

Place Backend는 기능별로 필요한 DML 권한만 받는다.

다음 데이터는 가능하면 append-only 또는 제한된 변경으로 유지한다.

- Source Observation
- Resolution Decision
- Visit occurrence
- Writing revision
- 공개·관리 결정 기록
- Import와 Provider 수집 근거

일반 runtime 계정이 evidence나 이력 전체를 임의로 수정·삭제할 수 있게 하지 않는다.

## migration 묶음

정확한 세부 내용은 파일을 직접 본다.
큰 흐름은 다음과 같다.

| 범위 | 주요 내용 |
|---|---|
| 초기 | OIDC Session, Membership, 기본 Place schema |
| `000005`~`000012` | Ingestion, Canonical Place, Library, Visit, Writing, Search |
| `000013`~`000021` | Provider 연결, Import, 상세 수집 Job |
| `000022`~`000029` | 장소 비교·Resolution, Library 조회·공개 권한 |
| `000030`~`000033` | Public Profile, 신고, Moderation, Appeal |
| `000035`~`000038` | Collection 기반 Library, Place Profile, 지역·분류, Media |
| `000043` 이후 | Provider 상세 이력, Import 근거 강화, 동시성·색상 등 후속 보강 |

번호가 비어 있다고 자동으로 오류로 보지 않는다.
현재 저장소 migration 목록과 migration runner가 실제 적용 순서를 결정한다.

## 최근 중요 변경

`000048` 계열 이후 ImportPlan은
승인 근거가 어떤 SourceSnapshot item에서 왔는지 정확히 묶는다.

승인된 계획의 근거를 나중에 조용히 바꾸지 않는다.
동시에 승인과 item 수정이 일어나지 않게 plan 단위 잠금을 사용한다.

최신 migration의 정확한 의미는 해당 SQL/TypeScript migration과 테스트에서 확인한다.

## 새 migration을 추가할 때

1. 현재 마지막 migration 번호를 확인한다.
2. 한 migration에 한 가지 구조 변경만 넣는다.
3. runtime 계정에 새 권한이 정말 필요한지 확인한다.
4. 기존 evidence와 history를 덮어쓰지 않는지 확인한다.
5. 실제 PostgreSQL/PostGIS에서 적용 테스트를 한다.
6. migration 전후 권한을 검사한다.
7. rollback 또는 forward-fix 방법을 정한다.

README에는 새 migration의 상세 SQL을 복사하지 않는다.
검색에 필요한 한 줄 요약만 추가한다.
