# 개인 Library

곳곳간에서 즐겨찾기의 기준은 **회원 소유 Collection membership**입니다.
별도 `saved`/`wanted` boolean은 새 제품 모델의 정본이 아닙니다.

한 Place는 여러 Collection에 동시에 들어갈 수 있습니다.

## Library가 소유하는 것

- Collection
- Collection 안의 순서
- Tag
- Personal Rating
- Rating 변경 이력
- Import/Copy provenance

다음은 다른 Module이 소유합니다.

- Visit: Visits
- Note/Entry: Writing
- Canonical Place 사실: Places
- Search projection: Search

Collection에서 Place를 빼도 Rating, Tag, Visit, Writing을 같이 지우지 않습니다.

## 공개 Interface

### `PersonalLibraryWorkspace`

Collection 목록과 선택한 Collection의 장소를 제한된 page로 읽습니다.

Place 이름과 위치 같은 공개 사실은 Library DB에서 직접 join하지 않습니다.
조립 계층이 공개 Place projection을 주입합니다.

### `PlaceFiling`

한 Place가 속할 Collection 집합을 바꿉니다.

화면에 보이지 않은 Collection membership을 임의로 지우지 않습니다.
변경 대상은 한 transaction에서 모두 적용하거나 모두 실패합니다.

### `CollectionOrder`

Place 순서는 다음 anchor로 요청합니다.

- `first`
- `last`
- `before`
- `after`

DB의 정수 `position`을 외부 계약으로 노출하지 않습니다.

### 특수 흐름

- `ImportedCollectionMaterializer`: Provider 목록 가져오기
- `PublishedCollectionExchange`: 공개/복사
- `PersonalRatingLedger`: Rating과 이력

Provider Adapter와 Admin이 Library table을 직접 수정하지 않습니다.

## 동시성

Collection과 Rating 변경에는 화면이 읽은 현재 version을 함께 보냅니다.

Version이 달라졌으면 값을 쓰지 않고 충돌을 반환합니다.
오래된 화면이 새 상태를 덮어쓰지 못하게 합니다.

같은 command ID와 같은 요청을 다시 보내면 기존 결과를 replay할 수 있습니다.
같은 ID에 다른 내용을 넣으면 충돌입니다.

응답 유실 때문에 membership이나 Rating event를 중복 생성하지 않습니다.

## Personal Rating

Rating은 Provider rating과 별개인 개인 값입니다.
현재 범위는 0.1~5.0, 소수 첫째 자리입니다.

Rating 변경은 현재 값을 갱신하면서 비공개 변경 이력을 추가합니다.
Provider 정보나 Canonical Place 사실은 바꾸지 않습니다.

## Collection 공개

Collection 기본 상태는 private입니다.

Public/Unlisted Collection에는 opaque publication ID를 사용합니다.

공개 상태 전환:

```text
private -> unlisted/public : 새 publication ID 생성
unlisted <-> public        : 같은 ID 유지
unlisted/public -> private : 기존 ID 폐기
다시 공개                  : 새 ID 생성
```

폐기한 공개 링크를 다시 살리지 않습니다.

## 공개 Collection 복사

다른 사람의 공개 Collection을 복사하면 새 private Collection을 만듭니다.

복사하는 것:

- Canonical Place reference
- 상대 순서
- 복사 출처

복사하지 않는 것:

- Personal Rating
- Tag
- Visit
- Writing
- 개인 소유권
- Provider credential
- Import provenance

공개 Place projection이 아직 준비되지 않아도 Collection reference와 순서는 유지합니다.

## Provider 목록 가져오기

Provider의 폴더/목록은 회원의 private Collection을 만드는 입력으로 사용할 수 있습니다.

보존하는 원본 정보:

- Provider Connection
- Source List ID
- Source Item ID
- Provider Place ID
- 원본 순서

같은 원본 목록을 다시 가져오면 기존 Collection을 멱등하게 재사용할 수 있습니다.

회원이 곳곳간에서 Collection 이름을 바꿨다면 이후 Provider 이름으로 덮어쓰지 않습니다.
원본 이름은 provenance에 별도로 남깁니다.

Provider 폴더는 개인 정리 방식입니다.
Canonical Taxonomy로 자동 승격하지 않습니다.

같은 Canonical Place가 여러 Provider 폴더에 있어도 Place identity는 하나입니다.
Collection membership과 원본 provenance는 각각 유지합니다.

## 상세가 아직 없는 가져온 장소

개인 Library에서는 본인이 가져온 최소 이름·좌표를 임시 표시할 수 있습니다.

이 정보는:

- 본인에게만 보임
- 미검증 표시 정보
- Public Place Profile과 다름

다른 회원이나 공개 Collection에 이 fallback 정보를 전달하지 않습니다.

## 삭제 의미

### Collection 삭제

삭제하는 것:

- 그 Collection
- 그 Collection의 membership
- Library가 소유한 관련 provenance

삭제하지 않는 것:

- Canonical Place
- Rating
- Tag
- Visit
- Writing
- Provider 원본 목록

### Tag 삭제

회원의 Tag 연결만 지웁니다.
Place와 Collection membership은 유지합니다.

Provider 원본까지 수정하는 Outbound Sync는 별도 기능입니다.

## v1 전환

기존 `saved`/`wanted` 기반 경로는 source-only 호환용입니다.
새 기능을 그 경계에 추가하지 않습니다.

전환 순서:

1. Collection version과 새 Command/read 계약 추가
2. Import, Web, Search, Public copy를 새 Interface로 이동
3. Collection에 속하지 않은 legacy `saved/wanted` row 확인
4. orphan이 0일 때 v1 write/read 호환 제거
5. orphan이 있으면 자동으로 임의 Collection을 만들지 않고 별도 reconciliation

사용자 의도를 추측해 `저장됨`, `가고 싶음` Collection을 자동 생성하지 않습니다.

현재 DB field와 정확한 API 형식은 Library source와 Migration이 정본입니다.
