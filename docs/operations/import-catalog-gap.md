# 가져온 장소가 Home 검색에 보이지 않는 문제

## 개인 목록에는 있는데 공개 검색에는 없는 이유

```mermaid
flowchart TD
  subgraph server["곳곳간 · 기존 경로"]
    S["가져온 항목"] -->|"✅ 회원의 목록 소속"| L["개인 목록"]
    L -->|"✅ 본인에게만 보이는 이름·좌표"| U["개인 조회 가능"]
    S -->|"✅ 공용 ID 결정"| P["공용 장소"]
    P -->|"✅ 허용한 사실 발행"| R["현재 프로필"]
    R -->|"✅ 검색 문서 생성"| H["공개 검색 가능"]
    P -.->|"❌ 발행할 근거 없음"| N["공개 검색 제외"]
    R -.->|"❌ 검색 갱신 누락"| T["변경 순서와 체크포인트 점검"]
  end
```

2026-09-06 로컬 `513896c`에서 목록 소속 827건이 공용 ID 410개를 가리켰지만 현재 프로필과 검색 문서는 0건이었다.
개인 기록이 사라진 상황과 구분한다. [기존 회귀 검사](../../backend/tests/integration/minimum-place-catalog.test.mjs)는 최소 발행을 다룬다.

| 상황 | 판단 |
|---|---|
| 공용 사용 권한이나 검증이 없음 | [새 설계](../domain/ingestion-and-resolution.md#저장-후-확인-작업을-선별하는-목표-흐름)에서는 개인 조회만 가능한 정상 상태다 |
| 공개 가능한 프로필이 있지만 검색 문서가 없음 | [정렬과 이어 읽기](../data/2026-12-25-database-review.md)를 먼저 확인한다 |
| 개인 저장 자체가 없음 | 승인과 저장 작업의 결과를 확인한다. 공용 검색 복구로 대신하지 않는다 |

## 개인 정보와 Provider 사실을 섞지 않는다

예전 NAVER 수집에는 사용자가 저장할 때 붙인 별칭과 실제 장소명이 구분되지 않은 자료가 있다.
이런 과거 문자열을 공용 장소명으로 자동 승격하지 않는다.

다음을 공용 Catalog 사실로 만들지 않는다.

- 개인 별칭
- Collection 이름
- Note
- Tag
- Personal Rating
- Visit

새 수집 경로는 Provider가 직접 제공한 장소 사실을 별도 typed evidence로 보존한다.

ADR 0026은 허용 정책을 통과한 Provider 장소 사실만 공용 Catalog에 기여할 수 있게 한다.

## 기존 코드의 기여 경로

[개인 저장 우선 결정](../adr/0027-personal-place-first.md)에 따라 아래 순서를 변경할 예정이다.

Transfer materialization은 `provider-listed-place-contribution.ts`의 좁은 Port를 사용한다.

허용된 `providerListedFacts`만 다음에 기여할 수 있다.

- 최소 Canonical Profile
- Alias
- Search projection

공용 기여가 성공한 뒤 개인 Collection 저장을 계속한다.

Provider 이용 허가나 표시 권한은 별도 정책이다.
계정 연결이 있다는 이유만으로 모든 Provider 데이터를 공개 Catalog에 넣지 않는다.

## 상세 보강과 분리

개인 Collection 저장은 Provider 상세 Worker 완료를 기다리지 않는다.

공개 사실과 개인 관측은 다른 읽기 Source이다.
Library 조합은 `library-place-summaries.ts`를 사용한다.

다음을 임의로 만들지 않는다.

- 좌표가 없는데 `0,0` 사용
- 주소를 Area identity로 간주
- 상세 정보가 없는데 임의 분류 생성

## 최소 공개 Profile 복구

`minimum-place-publication.ts`는 기존 append-only change feed를 사용한다.

복구는 최소 Profile 정책으로 제한한다.
이미 더 풍부한 Profile이 있으면 그것을 불완전한 최소 Profile로 덮어쓰지 않는다.

새로운 적격 Provider 관측은 빠진 주소나 위치를 채울 수 있다.
단순히 나중에 다른 이름이 들어왔다고 기존 선택 이름을 자동 교체하지 않는다.

같은 Profile revision을 Search에 다시 투영해 새로 허용된 Alias를 반영할 수 있다.
불필요한 Profile revision을 만들지 않는다.

## 과거 데이터 Backfill

과거 일부 장소에는 Provider 장소명과 개인 별칭을 구분할 구조화 evidence가 없다.

이런 데이터는 자동 Backfill하지 않는다.
잘못된 공용 장소명을 만드는 것보다 unknown으로 남기는 편을 선택한다.

복구가 필요하면 허용된 Provider에서 다시 확인하고 새 structured evidence를 만든다.

## 장소 동일성

Cross-provider 자동 fuzzy merge는 기본적으로 사용하지 않는다.

다음은 후보 근거일 뿐 같은 장소라는 확정 증거가 아니다.

- 비슷한 이름
- 가까운 좌표
- 번역/음역 이름
- 같은 브랜드
- 같은 건물의 다른 층

검증된 Provider identity는 재사용할 수 있다.
동일성이 불확실하면 독립 관측으로 남긴다.

## 운영 전 확인

Migration이나 복구 작업 전에는 [DB 수명주기](database-runbook.md)를 따른다.

- 암호화 Backup
- Restore 검증
- Disposable DB 회귀
- Migration 적용
- Search projection 확인

Compose health, Browser fixture, 실제 Map tile, 개인 편집, Live Provider Import는 서로 다른 검증이다.
하나를 통과했다고 나머지를 완료로 표시하지 않는다.

위 관측은 과거 로컬 사례다. 현재 동작은 승인·저장·발행을 나눠 확인한다.
