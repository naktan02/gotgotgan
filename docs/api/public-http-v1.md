# Public HTTP v1

곳곳간 Backend와 Web이 공개하는 HTTP API의 큰 규칙을 정리한다.
정확한 Request/Response field는 OpenAPI와 versioned schema가 정본이다.
장소 출처 표시를 확인할 때는 [검색 계약](../../packages/contracts/src/search/index.ts), [선택 근거 통합 검증](../../backend/tests/integration/catalog-attributions.test.mjs), [Web 이용조건 화면](../../apps/web/src/features/data-licenses/DataLicenses.tsx)을 함께 본다.

## 공통 규칙

- 로그인 사용자는 검증된 Identity token에서 `(issuer, subject)`를 얻는다.
- 브라우저가 보낸 member, role, tier 값을 권한 근거로 쓰지 않는다.
- 익명 요청에는 공개하기로 정한 정보만 반환한다.
- 각 Module이 자기 Route를 관리한다.
- Root HTTP entrypoint는 Module을 조립하고 프로세스 수명만 관리한다.
- JSON 성공 응답과 오류 응답은 versioned schema를 사용한다.
- 브라우저는 내부 Backend 주소를 직접 호출하지 않고 Web의 same-origin BFF를 사용한다.

문서와 실제 Route가 달라지지 않도록 Source Route와 OpenAPI를 구조 검사에서 비교한다.

## 인증과 회원

| 웹 경로 | 서버가 확인하는 동작 |
|---|---|
| `GET /api/auth/oidc/start` | 선택 값 `returnTo`는 서비스 안의 사용자 화면만 허용한다. 설정 화면은 허용한 탭만 받는다 |
| `GET /api/auth/oidc/callback` | 로그인 성공 후 요청한 곳으로 돌아간다. 유효한 대상이 없으면 설정된 기본 경로를 쓴다 |
| `POST /api/auth/logout` | 세션을 종료한다. GET은 허용하지 않는다 |

인증 실행 환경을 끄면 세 경로가 `PLACE_BROWSER_AUTH_UNAVAILABLE`을 반환한다.
응답은 캐시를 금지하고 토큰·내부 주소·외부 오류 원문을 노출하지 않는다.

### `GET /v1/me`

현재 사용자의 Membership 정보를 반환한다.

반환 가능한 값:

- `membershipId`
- `authorityRole`
- `userGrade`
- `productTier`

원본 principal, token과 동의 증거는 반환하지 않는다.

### `GET /v1/membership-consents/current`

현재 가입에 필요한 동의 문서와 version을 반환한다.
회원 기본값과 내부 정책은 공개하지 않는다.

### `POST /v1/memberships/onboarding`

검증된 사용자가 현재 동의 문서를 수락하고 Membership을 만든다.

Browser 입력으로 받지 않는 값:

- principal
- role
- grade
- tier

같은 principal의 재시도는 기존 Membership을 안전하게 재사용한다.

## 관리자 권한

### `PATCH /v1/administration/memberships/{membershipId}/authority-role`

회원의 관리자 역할을 변경한다.
행위자 권한을 먼저 확인하고 나서 대상 회원을 찾는다.

마지막 Owner 보호, stale write와 중앙 관리 Owner 규칙은 Access Module이 판단한다.

## Provider 연결과 Import

### `GET /v1/provider-connections`

현재 사용자의 Provider 연결 상태를 안전한 metadata로 반환한다.
Credential, Cookie와 Browser Profile 정보는 반환하지 않는다.

### `GET /v1/imports`

현재 사용자의 Import 이력을 page 단위로 반환한다.
상태 Filter와 Cursor는 다른 사용자나 다른 조건에 재사용할 수 없다.

### `POST /v1/imports`

Provider connection과 새 command ID를 받아 Import 작업을 Queue에 넣는다.
수집을 HTTP Request 안에서 끝내려고 하지 않는다.

### `GET /v1/imports/{batchId}`

Import 진행률과 Item preview를 page 단위로 반환한다.
원본 목록 순서와 항목 순서를 보존한다.

### Cancel / Resume

취소와 재개는 별도 POST Route로 처리한다.

### `POST /v1/import-reviews`

사용자가 Import Item을 다음 중 하나로 결정한다.

- create
- link
- skip

Browser가 내부 Evidence ID, Profile과 Capture 원문을 지정하지 않는다.

## Provider 상세정보

Import Item의 개인 저장과 Provider 상세 수집은 별개다.

상세 상태는 다음처럼 표현할 수 있다.

- `pending`
- `available`
- `unavailable`

상세가 아직 없어도 최소 Snapshot 근거가 충분하면 개인 Library 저장을 진행할 수 있다.
Web이 상세 완료를 기다리며 무한 Polling하지 않는다.

### `POST /v1/providers/place-details`

지원되는 Provider 장소의 상세정보를 제한된 범위로 조회한다.

Request에는 Provider key와 Provider Place ID만 받는다.
API key, endpoint와 field mask는 서버 설정이 관리한다.

지원하지 않는 Provider를 지원되는 것처럼 보이지 않는다.

## 장소 검색

### `POST /v1/search/places`

공개 장소 검색과 로그인 사용자의 개인 Filter를 같은 API에서 처리한다.

주요 입력:

- 검색어
- 선택적 지도 bounds
- Taxonomy Filter
- Cursor
- Page limit

개인 Filter는 인증된 Membership이 있을 때만 허용한다.
member ID는 Browser 입력으로 받지 않는다.

결과는 source별 상태를 구분한다.

- complete
- partial
- unavailable

모든 source가 사용할 수 없으면 전체 요청도 안전하게 실패한다.

검색 결과의 `resultId`와 Canonical Place ID를 구분한다.
외부 Provider 결과를 Canonical Place처럼 표시하지 않는다.

### `POST /v1/search/suggestions`

입력 중 짧은 장소·지역 후보를 반환한다.

API key, Cookie, Provider Session token과 원본 응답은 계약에 없다.

외부 source가 실패해도 가능한 다른 source와 빈 결과를 안전하게 반환할 수 있다.

### Suggestion Selection / Materialization

사용자가 명시적으로 고른 후보만 저장 근거로 사용한다.

Canonical Place가 필요한 동작은
Candidate와 Resolution Decision을 거쳐 create/link한다.
브라우저가 Evidence ID와 Provider credential을 지정하지 않는다.

## Taxonomy

### `GET /v1/taxonomy/nodes`

현재 활성화된 provider-neutral Taxonomy Node만 반환한다.

## Place 상세

### `GET /v1/places/{placeId}`

익명 사용자는 공개 Place 정보만 받는다.
로그인 사용자는 공개 정보와 자기 Library/Visit 요약을 함께 받을 수 있다.

공개 Projection이 아직 준비되지 않은 경우:

- 익명 요청: retry 가능한 unavailable 응답
- 로그인 사용자: Canonical ID와 개인 상태만 담은 `pending` 응답 가능

`pending` 상태에 확인되지 않은 이름·좌표·분류를 채워 넣지 않는다.

### 공개 Collection에서 선택한 Place

Web의 `/api/public/places/{placeId}`는 Backend를 익명으로 호출한다.
개인 상태가 섞여 들어오면 그대로 전달하지 않고 실패한다.

## Library

### `POST /v1/library/commands`

Collection, Tag, 개인 Rating과 공유 상태 변경을 처리한다.

모든 Command는 검증된 Membership에서 사용자를 구한다.
Browser 입력으로 member, role, grade, tier를 받지 않는다.

### Preference 변경

개인 Preference 전체 목표 상태와 예상 revision을 함께 보낸다.
현재 revision이 다르면 값을 덮어쓰지 않고 conflict를 반환한다.

같은 command ID와 같은 payload의 재전송은 원래 결과를 재사용한다.

### 개인 Library 조회

다음 정보는 각각 제한된 page와 Cursor로 읽는다.

- Place 목록
- 지도
- Filter facet
- Collection 목록·상세
- Tag
- Place 조직 상태

회원 전체 Library를 한 번에 반환하는 무제한 API는 두지 않는다.

검색 Filter와 Cursor는 서로 묶는다.
다른 Filter에서 같은 Cursor를 사용할 수 없다.

### 지도

지도는 목록 Cursor와 별도다.
현재 조건의 장소를 Point 또는 Cluster로 보여준다.
좌표가 없는 장소 수를 숨기지 않는다.

## Visits

### `POST /v1/visits`

한 번의 방문을 불변 occurrence로 기록한다.
같은 실제 방문을 다시 보내야 하면 같은 ID와 payload를 사용한다.

### `GET /v1/places/{placeId}/visits`

현재 사용자의 방문 이력을 page 단위로 반환한다.
내부 Evidence와 member ID는 Browser 계약에 넣지 않는다.

## Writing

### `POST /v1/writing/commands`

메모와 글의 생성·수정을 처리한다.
수정에는 expected revision을 사용한다.

### `GET /v1/writing`

현재 사용자의 글 목록을 page 단위로 반환한다.
선택적으로 특정 Place에 연결된 글만 조회할 수 있다.

목록에는 짧은 Preview만 담고 전체 본문은 상세 API에서 반환한다.

## 공개 Collection

### `GET /v1/public/collections/{publicationId}`

공개 또는 unlisted로 허용된 Collection을 반환한다.

반환하지 않는 정보:

- Membership
- 개인 Rating
- Visit
- private Tag
- Import provenance
- Revision history

### 공개 Collection 지도

목록 Cursor와 별도로 지도 bounds와 zoom을 받는다.
Point와 Cluster가 실제로 몇 장소를 대표하는지 보존한다.
좌표가 없는 장소도 별도 count로 표시한다.

### 공개 Collection 복사

로그인 사용자는 공개된 Canonical Place 참조와 순서만 자기 private Collection으로 복사한다.
개인 metadata를 복사하지 않는다.

## 공개 Profile

### `GET|PUT /v1/profiles/current`

현재 사용자의 공개 Profile을 읽고 수정한다.

Public Handle은 안정된 식별자다.
삭제 뒤에도 다른 사용자에게 재할당하지 않는다.

### `GET /v1/public/profiles/{handle}`

공개 Profile과 그 사용자의 public Collection만 반환한다.
hidden, withheld와 존재하지 않는 Handle은 안전하게 같은 not-found 의미로 처리한다.

### Report / Moderation / Appeal

Profile 신고, Moderation, Notice와 Appeal은 서로 다른 작업이다.

- 신고가 바로 Profile을 숨기지 않는다.
- Reviewer 판정이 실제 Moderation 상태를 바꾼다.
- Owner Appeal은 현재 withheld 결정 하나에 연결된다.
- 내부 Operator ID와 신고자 ID는 공개 Projection에 넣지 않는다.

정확한 Route와 권한은 OpenAPI와 Profiles Module 계약을 따른다.

## Web BFF

Browser는 `/api/...` same-origin BFF를 사용한다.
BFF가 서버 Session을 해석하고 Backend용 bearer token을 내부에서만 사용한다.

BFF는 Request와 Response를 versioned schema로 다시 검사한다.
private 응답은 `no-store`로 반환한다.

Browser에 다음을 보내지 않는다.

- Backend 내부 Origin
- access token
- Provider credential
- DB 정보
- 내부 Job ID

## Health와 Readiness

### `GET /healthz`

프로세스가 살아 있는지만 확인한다.
DB와 다른 서비스 상태에 의존하지 않는다.

### `GET /readyz`

현재 요청을 처리할 준비가 됐는지 확인한다.
필수 DB나 외부 dependency가 준비되지 않으면 제한된 unavailable 상태만 반환한다.

내부 주소, credential과 exception을 노출하지 않는다.

## 정본

이 문서는 API의 의미와 안전 규칙을 설명한다.
정확한 Endpoint 목록, schema와 Problem code는 생성된 OpenAPI, versioned contract와 Source Route가 정본이다.
