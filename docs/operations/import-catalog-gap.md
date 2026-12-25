# 가져온 장소가 Home 검색에 보이지 않는 문제

## 문제 의미

과거 로컬 환경에서 개인 Collection에는 장소가 있었지만 Home의 Canonical Search에는 보이지 않는 상태가 확인됐습니다.

원인은 다음 두 경로가 분리돼 있었기 때문입니다.

```text
개인 Import/Collection
-> 개인 fallback 표시 가능

Canonical Place
-> 현재 공개 Profile
-> Search projection
-> Home 검색 가능
```

Collection 관계나 원본 좌표가 사라진 문제는 아니었습니다.
Canonical 공개 사실과 Search projection이 비어 있던 문제였습니다.

현재 회귀 기준은 `minimum-place-catalog.test.mjs`가 소유합니다.

## 개인 정보와 Provider 사실을 섞지 않는다

예전 NAVER 수집에는 사용자가 저장할 때 붙인 별칭과 실제 장소명이 구분되지 않은 자료가 있습니다.
이런 과거 문자열을 공용 장소명으로 자동 승격하지 않습니다.

다음을 공용 Catalog 사실로 만들지 않습니다.

- 개인 별칭
- Collection 이름
- Note
- Tag
- Personal Rating
- Visit

새 수집 경로는 Provider가 직접 제공한 장소 사실을 별도 typed evidence로 보존합니다.

ADR 0026은 허용 정책을 통과한 Provider 장소 사실만 공용 Catalog에 기여할 수 있게 합니다.

## 현재 기여 경로

Transfer materialization은 `provider-listed-place-contribution.ts`의 좁은 Port를 사용합니다.

허용된 `providerListedFacts`만 다음에 기여할 수 있습니다.

- 최소 Canonical Profile
- Alias
- Search projection

공용 기여가 성공한 뒤 개인 Collection 저장을 계속합니다.

Provider 이용 허가나 표시 권한은 별도 정책입니다.
계정 연결이 있다는 이유만으로 모든 Provider 데이터를 공개 Catalog에 넣지 않습니다.

## 상세 보강과 분리

개인 Collection 저장은 Provider 상세 Worker 완료를 기다리지 않습니다.

공개 사실과 개인 관측은 다른 읽기 Source입니다.
Library 조합은 `library-place-summaries.ts`를 사용합니다.

다음을 임의로 만들지 않습니다.

- 좌표가 없는데 `0,0` 사용
- 주소를 Area identity로 간주
- 상세 정보가 없는데 임의 분류 생성

## 최소 공개 Profile 복구

`minimum-place-publication.ts`는 기존 append-only change feed를 사용합니다.

복구는 최소 Profile 정책으로 제한합니다.
이미 더 풍부한 Profile이 있으면 그것을 불완전한 최소 Profile로 덮어쓰지 않습니다.

새로운 적격 Provider 관측은 빠진 주소나 위치를 채울 수 있습니다.
단순히 나중에 다른 이름이 들어왔다고 기존 선택 이름을 자동 교체하지 않습니다.

같은 Profile revision을 Search에 다시 투영해 새로 허용된 Alias를 반영할 수 있습니다.
불필요한 Profile revision을 만들지 않습니다.

## 과거 데이터 Backfill

과거 일부 장소에는 Provider 장소명과 개인 별칭을 구분할 구조화 evidence가 없습니다.

이런 데이터는 자동 Backfill하지 않습니다.
잘못된 공용 장소명을 만드는 것보다 unknown으로 남기는 편을 선택합니다.

복구가 필요하면 허용된 Provider에서 다시 확인하고 새 structured evidence를 만듭니다.

## 장소 동일성

Cross-provider 자동 fuzzy merge는 기본적으로 사용하지 않습니다.

다음은 후보 근거일 뿐 같은 장소라는 확정 증거가 아닙니다.

- 비슷한 이름
- 가까운 좌표
- 번역/음역 이름
- 같은 브랜드
- 같은 건물의 다른 층

검증된 Provider identity는 재사용할 수 있습니다.
동일성이 불확실하면 독립 관측으로 남깁니다.

## 운영 전 확인

Migration이나 복구 작업 전에는 [DB 수명주기](database-runbook.md)를 따릅니다.

- 암호화 Backup
- Restore 검증
- Disposable DB 회귀
- Migration 적용
- Search projection 확인

Compose health, Browser fixture, 실제 Map tile, 개인 편집, Live Provider Import는 서로 다른 검증입니다.
하나를 통과했다고 나머지를 완료로 표시하지 않습니다.

과거 2026-09-06 관측 수치와 commit은 Git/Incident 근거로 남기고 현재 운영 규칙의 정본으로 사용하지 않습니다.
