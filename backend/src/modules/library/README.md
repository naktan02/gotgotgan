# Library Module

[개인 저장](application/personal-places/commands.ts)은 서버 내부에서 공용 ID 없이 쓸 수 있다. 기존 HTTP와 가져오기에는 [이전 절차](../../../../docs/data/personal-places.md)가 남아 있다.

곳곳간의 개인 장소 목록을 관리한다.
즐겨찾기의 기준은 **Collection membership**이다.

## 맡는 일

- Collection
- Collection 안의 장소 순서
- Tag
- 개인 Rating
- Rating 변경 이력
- Import / Copy 출처
- 개인 Library 조회
- 공개 Collection 읽기와 복사

Visit와 Writing은 각각 자기 Module이 관리한다.
Library가 그 데이터를 복사하거나 table을 직접 join하지 않는다.

## Collection-first 구조

사용자는 장소를 하나 이상의 Collection에 넣는다.
별도의 `saved=true` 같은 값이 즐겨찾기의 기준이 되지 않는다.

개인 Rating과 Tag는 Collection membership과 별개다.
Collection에서 장소를 모두 빼도 Rating과 Tag를 자동 삭제하지 않는다.

새 기능은 Collection-first Interface에 추가한다.
예전 `saved` / `wanted` 중심 Interface는 호환용으로만 유지하고 확대하지 않는다.

## 개인 Library 화면

Library 화면은 다음을 제공한다.

- Collection 검색
- Collection 선택
- 선택한 Collection의 장소 조회
- 전체 장소 조회
- 장소 이름 검색
- Tag, Rating, 지역·분류 Filter
- 목록과 지도

검색과 Filter가 바뀌면 기존 Cursor를 그대로 재사용하지 않는다.
Cursor는 사용자, Collection, 검색어와 Filter 조건에 묶는다.

Collection 순서가 바뀐 경우에도 오래된 Cursor는 거절하고 처음부터 다시 읽는다.

## 지도

목록과 지도는 같은 Library 조건을 사용한다.

지도는 좌표가 있는 장소를 Point 또는 Cluster로 보여준다.
좌표가 없는 장소가 있으면 조용히 없애지 않고 별도 count로 알려준다.

지도 결과가 너무 많으면 일부 장소를 버리는 대신 Cluster로 묶는다.

지도 Renderer가 실패해도 Collection 목록과 일반 검색은 사용할 수 있어야 한다.

## 외부에서 가져온 장소

Provider 목록을 가져오면 Source List에 대응하는 private Collection을 만들거나 재사용할 수 있다.

보존할 것:

- 원본 List ID
- 원본 장소 ID
- 원본 순서
- Import provenance

사용자가 Collection 이름을 바꾼 뒤에는 재가져오기가 이름을 덮어쓰지 않는다.

공개 Place 정보가 아직 없는 개인 가져오기 장소는
사용자 본인 화면에서만 최소 원본 이름·좌표를 보여줄 수 있다.
그 값을 Canonical Place 정보처럼 공개하지 않는다.

## 공개 Collection

Collection은 다음 상태를 가질 수 있다.

- private
- unlisted
- public

공유를 끄면 이전 공유 링크가 더 이상 동작하지 않게 한다.
다시 공유할 때는 새 공개 ID를 만들 수 있다.

공개 Collection에는 개인 정보를 넣지 않는다.

포함하지 않는 것:

- 개인 Rating 이력
- Visit
- 비공개 Tag
- Writing
- Import 내부 정보
- Provider credential

다른 사용자가 공개 Collection을 복사하면
공개된 Canonical Place 참조와 공개 순서만 새 private Collection으로 가져온다.

## 공개 Profile과의 관계

Collection 자체가 `public`이어도
작성자 Profile이 공개 상태가 아니거나 Moderation으로 숨겨졌다면 공개 탐색에서 보이지 않는다.

링크로만 공유하는 `unlisted`와 공개 검색에 나오는 `public`을 구분한다.

## DB 구조

Library의 PostgreSQL Adapter는 Library schema만 사용한다.
Search table을 직접 join하지 않는다.

장소 요약이 필요하면 조립 코드가 Place/Search 쪽 공개 Reader를 주입한다.

Command와 Query를 구분한다.
목록 조회는 제한된 page와 opaque Cursor를 사용한다.

## 멱등 처리와 동시 수정

상태 변경 요청은 operation ID를 사용한다.
같은 요청을 다시 보내면 원래 결과를 재사용한다.

같은 ID에 다른 내용을 넣으면 conflict로 처리한다.

수정 전에 기대한 revision과 현재 revision이 다르면
성공으로 덮어쓰지 않고 다시 읽도록 한다.

## Filter와 검색 제한

목록, 지도와 Filter 집계는 한 요청에서 무제한 데이터를 읽지 않는다.
현재 코드에 후보 수와 page 크기 제한이 있다.

정확한 숫자는 코드와 테스트가 정본이다.
README에 제한 숫자를 계속 복사하지 않는다.

Filter 결과가 일부 표본에서 계산된 경우
전체 데이터의 정확한 집계처럼 표시하지 않는다.

## 관련 Module

- [Transfers](../transfers/README.md): 외부 목록 가져오기·내보내기
- [Search](../search/README.md): 검색용 Projection
- [Visits](../visits/README.md): 방문 기록
- [Writing](../writing/README.md): 메모와 글

정확한 command 이름, Cursor 형식과 DB index는 코드·migration·integration test를 확인한다.
README에는 Stage별 구현 이력과 테스트 수치를 누적하지 않는다.
