# 곳곳간 Web 디자인 규칙

곳곳간 Web은 **Calm Utility Map** 방향을 사용합니다.
화려한 대시보드보다 지도와 개인 장소 정보를 빠르게 읽고 편집하는 데 집중합니다.

세부 화면 구현과 회귀 테스트는 source와 E2E가 정본입니다.
이 문서는 오래 유지할 제품 규칙만 설명합니다.

## 기본 화면

세계 지도를 중심에 둔다. 왼쪽 메뉴와 접을 수 있는 작업 패널을 사용한다.
모바일은 아래 메뉴와 높이를 조절하는 패널을 사용한다.

```mermaid
flowchart LR
  M["지도 /"] --> L["즐겨찾기 /library"]
  L -->|"한 개 또는 여러 개"| B["장소 /browse"]
  M --> S["검색 /search"]
  B --> D["상세 /places/id"]
  S --> D
  D --> N["메뉴 · 지도 링크<br/>소속 · 메모 열기"]
  M --> I["가져오기 /imports"]
  M --> X["내보내기 /exports"]
  X --> A["네이버 또는 Google<br/>새 목록 저장 확인"]
  M --> P["설정 /settings"]
```

[지도 화면](src/shells/atlas/Atlas.tsx)은 주소를 바꿔도 지도를 유지한다.
[내 목록](src/features/saved-map/SavedMap.tsx)은 이름·주소·메뉴·메모를 검색한다.
목록을 한 번 누르면 지도에 단독 표시한다. 더블클릭이나 화살표로 열고, 여러 목록은 체크 후 함께 연다.
장소 검색과 필터는 선택한 목록 안에만 적용한다. 초기화해도 선택한 목록을 유지한다.
필터의 지역과 분류, 메뉴 후보는 해당 장소의 주소와 등록된 정보에서 얻는다.
메모와 저장한 목록은 장소 상세 상단에서 같은 패널 안에 펼친다.

여러 목록에 같은 개인 장소가 있으면 핀 하나로 표시한다. 좌표가 없으면 목록에만 남긴다.
장소를 선택하면 지도 중심을 옮긴다. 영업시간과 가격은 확인된 값만 표시한다.

가져오기는 제공자를 고른 뒤 기존 승인 화면에서 계속한다.
내보내기에서는 새 목록을 만들 지도를 먼저 고른다. 연결 계정 쓰기는 서버가 지원할 때만 제시한다.
직접 저장할 때는 새 목록을 외부 지도에서 만든다. 링크를 열어도 저장 완료로 처리하지 않는다.
패밀리 서비스는 배포 설정에 등록된 링크만 보여 준다.

공용 검색은 `/catalog`, 공개 목록은 `/discover`, 목록 관리는 `/organize`에서 연다.
계정과 전송 검토는 `/settings?tab=…`에서 계속한다.

## 검색

검색 입력은 하나입니다.

사용자는 검색 대상을 고를 수 있습니다.

- Canonical Catalog
- 내 즐겨찾기 전체
- 특정 Collection

검색 대상과 지도 범위는 다른 개념입니다.
지도를 움직였다고 자동으로 검색 범위를 바꾸지 않습니다.
필요하면 사용자가 `이 영역 검색`을 선택합니다.

지역명이나 장소명처럼 식별 가능한 대상은 별도 후보로 보여줍니다.
복합 조건은 제거 가능한 Filter로 보여줄 수 있습니다.

의미가 애매하면 이름 검색과 조건 검색 중 하나를 고를 수 있게 합니다.
Private 검색을 Public 검색으로 몰래 넓히지 않습니다.

## 분류와 Filter

상위 Category를 선택하면 그 Branch 전체를 선택합니다.
하위 항목을 볼 때는 별도 drill-down을 사용합니다.

선택하지 않은 상위/하위 조건을 중복 Chip으로 만들지 않습니다.
서로 다른 속성은 따로 유지합니다.

다음은 서로 다른 정보입니다.

- 장소 유형
- 음식/세부 분류
- 사용자 Collection
- 사용자 Tag
- Note
- Rating
- Visit

분류 정보가 없다는 이유로 해당 속성이 없다고 단정하지 않습니다.

대규모 Filter 목록은 검색과 제한된 drill-down을 사용합니다.
현재 선택한 값은 항상 확인할 수 있어야 합니다.

Facet count가 전체 데이터를 대표하지 않으면 coverage도 함께 표시합니다.
현재 page 수를 전체 결과 수처럼 보이지 않습니다.

## 지도

밝은 지도 스타일과 한국어 우선 Label을 사용합니다.
한국어가 없으면 지역 원문 이름을 보존합니다.

기본 방향은 north-up 2D입니다.
Globe panning은 유지할 수 있습니다.
불필요한 bearing/pitch 조작은 기본 기능으로 두지 않습니다.

사용자가 직접 움직인 Camera 상태를 임의의 bounding box 명령으로 다시 계산해 덮어쓰지 않습니다.

필수 지도 출처 표기는 항상 접근 가능해야 합니다.
Provider branding을 제품 Navigation으로 사용하지 않습니다.

현재 위치와 Zoom control은 지도의 오른쪽 아래에 둡니다.

## 즐겨찾기 Overlay

검색 대상과 즐겨찾기 지도 Overlay는 독립된 선택입니다.

즐겨찾기 Overlay는 다음을 지원할 수 있습니다.

- 전체 즐겨찾기
- 여러 Collection 선택
- 검색
- 모두 해제
- 색상 Legend

Collection 색은 제한된 안정 Palette token을 사용합니다.
임의 CSS 색상 입력을 저장하지 않습니다.

한 장소가 여러 선택 Collection에 속하면 Marker 하나만 사용합니다.
여러 소속은 제한된 Ring/Segment로 표현할 수 있습니다.

현재 선택 상태는 Collection 색상과 다른 Focus 표현을 사용합니다.

## 장소 목록과 상세

내 목록은 Collection Directory에서 시작합니다.
첫 Collection을 자동 선택하지 않습니다.

흐름:

```text
Collection 목록
-> Collection의 장소
-> 선택한 장소 상세
```

같은 작업 Panel을 교체해서 사용합니다.
새 Detail Column을 계속 옆에 추가하지 않습니다.

뒤로 가면 다음 상태를 복원합니다.

- 검색어
- Filter
- Scroll
- 선택
- Keyboard focus

Panel을 접어도 작업 상태는 유지합니다.

Place Detail은 필요한 정보부터 보여줍니다.
다음 편집 기능을 처음부터 모두 열린 Form으로 만들지 않습니다.

- 분류
- Visit
- Note
- Rating

Dirty editor를 벗어날 때는 저장/폐기 판단을 명시적으로 받습니다.
기존 Rating 값을 표시할 때 임의로 반올림하지 않습니다.

## Mobile

Desktop의 여러 Column을 작은 화면에 그대로 축소하지 않습니다.

Mobile은 한 번에 하나의 주요 작업 Surface를 사용합니다.

- 목록
- 지도
- 상세

Bottom sheet를 쓰는 경우 실제로 크기를 바꿀 수 있어야 합니다.
Keyboard/Button 대체 조작도 제공합니다.

상세에서 돌아오면 이전 선택 행으로 Focus를 복원합니다.

## Public 화면

Public Collection과 Public Profile은 개인 화면의 Private 기능을 가져오지 않습니다.

Public 화면에 다음이 섞이면 안 됩니다.

- 내 Rating
- 내 Tag
- Visit
- Private Note
- Membership ID
- 내부 Evidence

Public Place 상세도 공개 전용 Contract로 검증합니다.
인증된 개인 Place Detail Component를 그대로 재사용하지 않습니다.

공개 Profile과 Collection HTML은 현재 검색 엔진 노출 정책에 따라 `noindex`를 유지합니다.

## Provider 결과와 Canonical Place

Provider 검색 결과를 Canonical Place처럼 표시하지 않습니다.

Provider 결과에는 출처와 원문 이동 경로를 표시합니다.
지원되는 Provider만 선택 뒤 상세를 지연 조회합니다.

지원되지 않는 Provider의 Rating, Photo, 상세를 꾸며내지 않습니다.

Canonical Place를 선택하면 개인 기능과 결합할 수 있습니다.
Provider 후보에는 개인 저장 기능이 자동으로 붙지 않습니다.

## 가져오기

Provider Import는 별도 Workflow입니다.

검증된 방법만 UI에 표시합니다.

다음을 구분합니다.

- 연결된 계정
- 일회성 공유 링크
- 지원되지 않는 수집 방법
- 요청 실패

일회성 source를 검증된 계정 연결처럼 표시하지 않습니다.

가져온 장소는 먼저 개인 Collection에 저장할 수 있습니다.
Provider 상세 보강이 끝날 때까지 저장 자체를 막지 않습니다.

상세 보강이 대기 중이면 `상세 대기`처럼 명확한 상태를 보여줍니다.
자동 polling이나 evidence 갱신으로 사용자의 승인 내용을 몰래 바꾸지 않습니다.

## Frontend 소유권

의존 방향은 다음과 같습니다.

```text
app      -> shells, features, domains, platform, shared
shells   -> features, domains, platform, shared
features -> domains, platform, shared
domains  -> platform, shared
platform -> shared
shared   -> 상위 계층 없음
```

역할:

- `app`: Next.js route Adapter
- `shells`: Navigation과 화면 조합
- `features`: 사용자 Workflow
- `domains`: 재사용 가능한 Place 표현
- `platform`: Auth, HTTP, Map, Telemetry, Manifest Adapter
- `shared`: 업무 중립 Primitive

Feature끼리 private 구현을 직접 import하지 않습니다.
Platform sibling 간 의존도 명시적으로 검사합니다.
예를 들어 Membership은 Auth session을 사용할 수 있지만 Auth가 Membership을 역참조하면 안 됩니다.

## 인증

Browser에는 opaque session만 보냅니다.

다음을 Feature/Shell에 전달하지 않습니다.

- Access token
- Refresh token
- Nonce
- State
- PKCE verifier
- 내부 Backend origin

Auth는 `platform/auth`가 소유합니다.
Membership BFF는 `platform/membership`이 별도 활성화 경계를 소유합니다.

## 테스트와 Map Adapter

운영 Map과 테스트용 결정적 Map은 같은 공개 Interface 뒤에 둡니다.

테스트 Adapter가 Search나 Library의 내부 state를 요구하지 않게 합니다.
Map SDK가 실패해도 목록과 Collection 편집은 계속 사용할 수 있어야 합니다.

Desktop/Mobile E2E는 실제 사용자 흐름과 Focus 복구를 확인합니다.
Screenshot은 시각 회귀 자료이지 인증/Provider/지도 운영 연결의 증거가 아닙니다.

## 현재 한계

현재 UI가 있다고 다음이 완료된 것은 아닙니다.

- Live Provider 연결
- 실제 지도 서비스 운영 승인
- 운영 Identity/Gateway 활성화
- 모든 장소의 완전한 분류/좌표
- Public discovery/search engine 노출

Stage별 과거 구현 이력과 test 수는 Git과 E2E가 소유합니다.
새 변경에서는 이 문서의 장기 규칙을 유지하고 필요한 코드/테스트만 수정합니다.
