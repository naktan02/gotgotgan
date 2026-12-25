# 2026-12-25 개발 DB와 SQL 점검

아래 기존 DB 수치는 전국 자료를 적재한 로컬 PostgreSQL 17.11을 삭제 전에 측정한 값이다. 개인 목록 소속은 0건이었다.
코드 기준은 `18e84fb`에 당시 작업 중이던 수집·검색 변경을 포함한 작업 폴더다.
수정 후 검증은 `origin/main`의 `20d9686`과 기존 변경을 합친 소스에서 진행했다.
변경 이력을 문자 순서로 읽던 두 조회문을 숫자 순서로 고쳤다. 나머지 튜닝은 검증 후보로 남겼다.

## 무엇이 공간을 차지했는가

| 대상 | 크기 | 해석 |
|---|---:|---|
| `place` 전체 | 64.30 GB | 64,296,113,843바이트. 볼륨과의 차이는 [저장 공간 기록](../operations/development-storage.md) 참조 |
| `places` | 38.81 GB | 발행 작업·근거·선택 이력 포함 |
| `ingestion` | 22.07 GB | 정규화 전후 관측과 원천 행 포함 |
| `search` | 3.39 GB | 검색 문서 2,791,051건 |
| 전체 업무 인덱스 | 19.06 GB | 위 크기에 포함된 수치 |

```mermaid
pie showData
    title 큰 테이블과 그 인덱스의 합계 (GB)
    "프로필 처리 기록" : 12.06
    "원천 관측" : 11.65
    "공개 원천 행" : 7.29
    "프로필 근거" : 6.87
    "장소 사실 주장" : 5.86
    "프로필 버전" : 3.98
    "검색 문서" : 3.39
    "기타" : 13.20
```

| 보관 경계 | 큰 테이블 | 개선 후보 |
|---|---|---|
| 작업 영수증 | `canonical_place_profile_operations` | 재시도에 필요한 키와 결과만 남기고 입력 전문 중복을 측정한다 |
| 원천 | `source_observations`, `public_catalog_rows` | 같은 출처의 같은 내용은 한 번 저장하고 확인 시각을 분리한다 |
| 판정 | `canonical_place_profile_evidence`, `canonical_place_fact_assertions` | 반복 근거는 참조로 연결한다. 전자의 인덱스만 4.57 GB다 |
| 버전 | `canonical_place_profile_revisions` | 선택된 값이 바뀔 때만 새 버전을 만든다 |
| 재구축 가능 | `place_documents` | 허용한 필드만 투영하고 원본을 복제하지 않는다 |

[지역 연결 작업](../integrations/korea-place-catalog-collection-plan.md)의 `attempt.json`에서 검색 문서 수는 같았지만 DB는 43.15 GB에서 64.30 GB로 늘었다.
행 증가, 갱신으로 남은 공간, 인덱스 팽창을 분리할 전후 자료는 부족하다. 차액 전체를 중복으로 계산하지 않는다.

## 어떤 쿼리에서 차이가 났는가

`EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)`로 예열 한 번 뒤 세 번의 실행 시간 중앙값을 비교했다.
서버 내부 측정이며 HTTP 응답 시간이나 운영 환경의 보장값이 아니다.

| 데이터·조회 조건 | 실행 방식 | 중앙값 |
|---|---|---:|
| 실제 변경 5,563,534건 중 처음 250건, 기존 정렬 | 병렬 순차 탐색 | 282.614 ms |
| 같은 데이터, 원본 숫자 열 정렬 | 기본 키 인덱스 | 0.070 ms |
| 실제 공개 이름 검색 ‘라멘’, 추가 필터 없이 21건 요청 | 병렬 순차 탐색 | 2,050.769 ms |
| 같은 조건 ‘스타벅스’ | 삼중 문자 인덱스와 비트맵 | 19.877 ms |
| 모의 상세 상태 2천 건·완료 이력 1만 건, 최신 작업 조회 | 상태마다 이력 순차 탐색 | 1,024.418 ms |
| 같은 임시 테이블, 이력 인덱스 추가 | 상태별 최신 1건 인덱스 조회 | 5.777 ms |

### 1. 숫자 순서가 깨지면 다음 페이지에서 누락될 수 있다

```mermaid
flowchart TB
  subgraph db["PostgreSQL · 첫 페이지 250건"]
    A["변경 번호 > 0"] -.->|"❌ 출력 이름 sequence로 문자 정렬"| B["마지막 100022 · 최댓값 1000219"]
    A -->|"✅ c.sequence로 숫자 정렬"| C["1부터 250까지"]
    B -.->|"❌ 100022 이하의 미처리 행 제외"| D["누락·중복 위험"]
    C -->|"✅ 250 초과부터 재개"| E["다음 숫자 순서 유지"]
  end
```

[검색 갱신](../../backend/src/modules/search/adapters/persistence/postgres-canonical-catalog-projection.ts)과
[최소 장소 복구](../../backend/src/modules/places/adapters/persistence/postgres-minimum-place-catalog.ts) 두 곳에서 비교와 정렬에 원본 숫자 열 `c.sequence`를 지정했다. 응답은 기존 문자열 형식을 유지한다.
점검 시 검색 체크포인트는 비어 있었다. 과거 실제 누락까지 입증되지는 않았다.

아래 첫 쿼리는 빈 DB에서도 재현할 수 있다. 두 번째는 검색 갱신에 적용한 정렬 방식이다.

```sql
SELECT sequence::text
FROM generate_series(1, 1000) AS c(sequence)
WHERE sequence > 0::bigint
ORDER BY sequence LIMIT 250;

SELECT c.sequence::text AS sequence, c.canonical_place_id
FROM places.canonical_place_catalog_changes AS c
WHERE c.sequence > $1::bigint
ORDER BY c.sequence LIMIT 250;
```

[일회용 PostGIS 회귀 시험](../../backend/tests/integration/minimum-place-catalog.test.mjs)에서
변경 번호 9와 10을 연속 발행했다. 한 건씩 이어 읽는 경로와 검색 재구축을 함께 비교했다.

| 확인한 결과 | 수정 전 | 수정 후 |
|---|---|---|
| 첫 페이지와 다음 페이지 | 10, 빈 결과 | 9, 10 |
| 두 장소의 검색 재구축 처리 횟수 | 3회 | 2회 |

기존 환경에서 이미 진행된 체크포인트의 과거 누락은 자동으로 복원되지 않는다.
의심되는 경우 허용한 프로필과 검색 문서를 대조한 뒤 [복구 절차](../operations/import-catalog-gap.md)를 따른다.

### 2. 검색과 작업 큐는 조회 조건에 따라 나눠 튜닝한다

| 우선순위와 코드 | 확인한 비용·위험 | 다음 비교 실험 |
|---|---|---|
| 높음 · [상세 확인](../../backend/src/modules/ingestion/adapters/persistence/postgres-provider-place-details.ts) | 활성 작업의 부분 고유 인덱스는 완료 이력의 최신순 조회를 지원하지 않는다 | 아래 인덱스와 상태 행에 최신 결과를 보관하는 안의 쓰기 비용을 비교한다 |
| 높음 · [개인 목록](../../backend/src/modules/library/adapters/persistence/collection-first/workspace.ts) | 페이지마다 전체 개수와 분류를 집계한다. 읽은 행도 다시 거른다 | 회원·복수 목록 조건을 먼저 적용하고 개수와 분류를 분리한다. 한 건을 더 읽어 다음 페이지를 판단한다 |
| 높음 · [지도](../../backend/src/modules/library/adapters/persistence/collection-first/workspace-map-v4.ts) | 페이지 조회 후 지도 영역을 거른다. 목록 101개 경계를 확인해야 한다 | 좌표와 영역을 먼저 제한한다. 좌표 없는 곳은 목록에 남긴다 |
| 보통 · [즐겨찾기](../../backend/src/modules/library/adapters/persistence/collection-first/favorite-read.ts)와 [가져온 항목](../../backend/src/modules/transfers/adapters/persistence/postgres-member-imported-places.ts) | 행별 개수 조회와 여러 테이블 결합으로 중복이 늘 수 있다 | 먼저 페이지 키를 고른 뒤 일괄 집계한다. 출처와 별칭의 개수를 대조한다 |
| 보통 · [공개 이름](../../backend/src/modules/search/adapters/persistence/postgres-catalog-name-search.ts) | 두 검색어의 길이·일치 건수가 다르다 | 한두 글자, 접두어, 부분 일치, 지역 필터를 분리해 비교한다. 순차 탐색을 강제로 끄지 않는다 |

```sql
CREATE INDEX job_history ON ingestion.provider_place_detail_jobs
  (provider_key, provider_place_id, created_at DESC, id DESC);
```

위 정의는 실험 후보이며 적용하지 않았다. 임시 테이블의 인덱스는 516,096바이트였다.
장소마다 완료 작업 5건, 만료 상태 1건을 만들고 50건을 요청했다. 실험은 롤백했다.
다음에는 `status.updated_at` 선필터와 `SKIP LOCKED` 경합, 재시도 시 이중 발행 여부도 측정한다.

### 3. 저장과 정리 중단도 시험한다

| 경로 | 재시도 때 확인할 조건 |
|---|---|
| [상세 작업자](../../backend/src/modules/ingestion/application/run-provider-place-detail-worker.ts) | 관측 저장, 후보 기록, 완료 처리 사이에 중단해도 기존 근거를 재사용한다. 내용이 같으면 확인 시각만 바꾸는 안을 비교한다 |
| [원본 조각](captures-and-retention.md) | JSONB와 스냅샷에 중복된 바이트를 측정한다. 취소와 만료 뒤 본문이 실제로 지워졌는지 확인한다 |
| [목록 저장](personal-places.md) | 동일 항목을 동시에 제출해도 개인 소속은 한 번 생긴다. 다른 회원과 공유하는 것은 확인 작업뿐이다 |

## 전체 스키마에서 무엇을 더 볼 것인가

`pg_catalog`와 사용자 테이블 통계에서 확장·기본·마이그레이션 스키마를 제외했다.
정확한 건수는 대상 테이블을 직접 셌다. 통계 추정치가 0이어도 빈 테이블로 간주하지 않았다.

| 점검 | 결과 | 판단 |
|---|---|---|
| 업무 테이블·기본 키 | 124개 중 123개 | `access.membership_resource_grants`는 네 열의 `UNIQUE NULLS NOT DISTINCT`로 중복을 막는다 |
| 인덱스 | 334개. 무효 0개 | 열·정렬·조건·표현식·고유성 등 비교에서 같은 정의 0개. 중첩이나 미사용까지 배제하지 못한다 |
| 외래 키 | 219개 모두 검증됨 | 참조하는 쪽에서 선두 열이 일치하는 유효한 전체 인덱스를 못 찾은 후보 114개 |
| 검사 제약 | 709개 중 1개 `NOT VALID` | `transfers.outbound_transfer_items_target_provider_place_check` 대상 행은 0건이었다. 이후 [대상 ID 제약 검증](../../backend/migrations/000065_validate_outbound_targets.ts)을 추가했다 |

| 스키마 | 테이블 수 | 외래 키 검토 후보 | 먼저 확인할 작업 |
|---|---:|---:|---|
| transfers | 29 | 47 | 연결 해제·만료·항목 삭제 |
| ingestion | 23 | 17 | 관측 보관과 임대 회수 |
| library | 16 | 17 | 목록 이동·삭제와 회원 탈퇴 |
| places | 15 | 15 | 장소 병합·발행 철회 |
| profiles | 9 | 9 | 비공개 전환과 신고 만료 |
| search | 7 | 0 | 변경 순서와 재색인 |
| access · resolution | 5 · 5 | 0 · 4 | 권한 철회와 판정 근거 |
| writing · visits | 4 · 1 | 1 · 1 | 개인 기록 소유권 |
| media · taxonomy | 3 · 3 | 1 · 0 | 첨부 정리와 분류 변경 |
| areas · browser_auth | 2 · 2 | 2 · 0 | 지역 갱신과 세션 만료 |

후보 수는 참조 열 집합과 인덱스 앞부분을 대조한 값이다. 부분 인덱스와 포함 열은 개별 확인이 필요하다.
작은 테이블과 삭제가 드문 관계까지 일괄 추가하지 않는다.

## 새 개인 장소 DB에서 확인한 범위

### 네이버 목록을 미리 보는 데 필요한 SQL

[일회용 DB 검사](../../backend/tests/integration/transfer-operations/naver-personal-import.test.mjs)에서 공유 목록 하나를 저장하고 승인 초안을 만들었다.
회원과 수집 출처를 준비한 뒤부터 각 호출이 반환될 때까지 실행한 SQL 수를 셌다.

| 처리 | 변경 전 1건 | 변경 전 500건 | 변경 후 1건 | 변경 후 2,000건 |
|---|---:|---:|---:|---:|
| 원본 보관과 재조회 | 10 | 509 | 10 | 10 |
| 초안 생성과 미리보기 | 17 | 516 | 15 | 15 |

[목록과 항목](../../backend/src/modules/transfers/adapters/persistence/provider-transfers/snapshot-rows.ts)을 각각 한 번에 넣고 [승인 초안](../../backend/src/modules/transfers/adapters/persistence/provider-transfers/import-plan-drafts.ts)의 대상 조회와 기록을 계획 단위로 묶는다.
네이버 초안은 공용 상세 조회를 생략한다.

승인 후 실제 작업자를 실행하고 50건씩 읽어 2,000건의 원본 순서를 대조했다.
표에는 승인·저장 작업자·외부 통신 비용이 포함되지 않는다.

### 두 회원이 각 20개 목록을 동시에 가져온 결과

[동시 가져오기 검사](../../backend/tests/integration/transfer-operations/personal-import-load.test.mjs)를 로컬 Docker의 일회용 PostgreSQL에서 실행했다. 각 회원은 같은 외부 ID 2,000개와 서로 다른 개인 장소를 가진다. 재가져오기에서는 회원별 메모 20개를 덮어썼다.

| 단계 | 두 회원 합산 SQL 변경 전 → 후 | 변경 후 두 회원 완료 시간 |
|---|---:|---:|
| 신규 초안 | 222 → 30회 | 285ms |
| 재가져오기 초안 | 224 → 32회 | 370ms |
| 신규 승인 | 30 → 30회 | 188ms |
| 재가져오기 승인 | 34 → 34회 | 295ms |
| 두 저장 작업자 | 미계측 | 신규 889ms · 재가져오기 804ms |

미리보기의 대상과 원본 항목을 일괄 읽고 쓴 결과다. 처리 시간은 외부 통신이 빠진 한 번의 개발 환경 관측이다. 배포 부하 목표와 95백분위 지연은 별도로 검증한다.

### 두 회원이 같은 출처의 장소를 동시에 저장한 결과

[000066](../../backend/migrations/000066_personal_place_paging.ts)까지 적용한 일회용 DB에서 [저장소 검사](../../backend/tests/integration/library-queries/personal-places.test.mjs)를 실행했다.
두 회원이 같은 외부 ID 1,000개를 각자 저장했다. 회원별 개인 ID 2,000개가 서로 겹치지 않았다.

| 외부 ID가 있는 입력 | 추가 소속 | 명령당 SQL 호출 |
|---|---:|---:|
| 회원 한 명이 1건 저장 | 1 | 9 |
| 두 회원이 각 1,000건 동시 저장 | 각 1,000 | 각각 9 |
| 같은 묶음을 새 명령으로 동시 재입력 | 각 0 | 각각 8 |

- 명령의 `BEGIN`부터 `COMMIT`까지 센다. 사전 버전 조회와 HTTP 인증은 제외했다. 실제 외부 서비스는 호출하지 않았다.
- 회원별로 50건씩 목록을 끝까지 읽고 입력 순서와 대조했다. 같은 시각에 등록한 장소는 개인 ID 순으로 구분했다.
- 개인 저장 전후 태그·별점·글과 내보내기 항목이 같았다. [공개 복사](../../backend/tests/integration/public-collection-discovery.test.mjs)에도 개인 전용 항목이 들어가지 않았다.

### 목록 통합 전의 단일 회원 측정

아래 표는 [000063](../../backend/migrations/000063_personal_places.ts) 시점에 공용 장소 없이 한 회원과 목록 하나로 측정했다.
[목록 통합](../../backend/migrations/000064_unify_collection_items.ts)과 페이지 조회 도입 전의 수치다.

| 한 목록의 소속 수 | 전체 목록 조회 | 이름·메모에서 ‘식당 999’ 검색 | 일치한 장소 |
|---|---:|---:|---:|
| 0 | 2 | 0 | 0 |
| 1,000 | 27 | 25 | 1 |
| 10,000 | 240 | 238 | 11 |

수치는 `ANALYZE` 뒤 `EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON)`에서 확인한 공유 버퍼 적중 횟수다.
이름은 ‘마을 식당 0’부터 차례로 붙였다. 조회 중 디스크에서 읽은 공유 블록과 임시 파일 쓰기는 모두 0이었다.

| 1만 건이 있을 때 저장 SQL 한 번 | 공유 버퍼 적중 | 실행 계획 최상위 노드의 WAL 바이트 |
|---|---:|---:|
| 신규 1,000건 | 9,296 | 547,408 |
| 기존 1,000건 | 218 | 0 |

저장 SQL만 실행하고 롤백했다. 명령 기록과 목록 버전 갱신 비용은 표에서 빠진다.
WAL은 PostgreSQL이 복구에 쓰는 변경 기록이다. 기존 자료를 다시 읽어도 새 소속은 생기지 않았다.

### 다음에 비교할 조건

검색은 순차 탐색을 사용했다. 한 회원의 목록 하나에 모든 행을 넣은 조건이므로 색인을 추가할 근거로는 부족하다.
여러 회원과 편중된 목록에서 페이지 조회, 짧은 한글 검색어, 동시 저장·탈퇴를 비교한다.
잠금 대기와 응답 시간의 95백분위도 측정한다.

[개인 장소 DB](personal-places.md) · [실행 계획](../plans/personal-library.md)
