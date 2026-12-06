# Public HTTP v1

Future HTTP accepts verified Identity tokens and derives the Place member locally. Browser-supplied
member, role, tier, site, or project values are never final authorization evidence. Anonymous routes
return only public projections.

Product endpoints are added by their owning module transport and published in OpenAPI. The root HTTP
entrypoint registers them and owns lifecycle only. Architecture validation inventories every Backend
and Web route and rejects either an undocumented source route or a stale OpenAPI operation. Every
JSON success projection is versioned; every public 4xx/5xx response uses the generated Problem
contract except readiness's bounded process-status response.

연결 계정 Import는 bearer 인증과 Place 내부 `imports.read`/`imports.write` 권한을 요구한다.
`GET /v1/provider-connections`는 안전한 메타데이터만 반환한다. `GET /v1/imports`는 optional exact
state filter와 최대 50개의 불투명 keyset page로 현재 회원의 batch 이력을 반환한다. `POST /v1/imports`는
connection UUID와 idempotency UUID만 받아 batch를 큐에 넣는다. `GET /v1/imports/{batchId}`는 원본
목록·항목 순서대로 최대 200개의 preview와 진행률을 반환하며 다음 page cursor를 제공한다.
cancel/resume은 별도 POST다. `POST /v1/import-reviews`는 command UUID, item UUID,
create/link/skip 중 하나만 받는다. member, role, cookie, profile, 캡처 본문은 받지 않는다.
브라우저는 이 Backend 주소를 직접 호출하지 않는다. Web의 동일 출처 `/api/imports...`,
`/api/import-reviews`, `/api/imports/connections` BFF가 서버 세션의 access token을 내부에서만
전달하고 request·response를 생성 계약으로 다시 검증한다. 런타임이 비활성이거나 Backend 응답이
계약을 벗어나면 안전한 correlated problem으로 fail closed한다.

Import item의 `enriching`은 안정된 Provider Place ID와 Source Snapshot을 공동 Materialization Job에서
개인 Collection에 저장 중임을 뜻한다. batch progress의 `enriching`은 이 item 수를 표시한다. Worker는
Canonical link를 재사용하거나 snapshot 근거로 create/link한 뒤 Provider 상세 요청 없이 `applied`로
바꾼다. item projection은 `sourceListId`, `sourceItemId`, `providerPlaceId`를 서로 구분하고 상세 상태를
`pending`/`available`/`unavailable`로 반환한다. cookie, profile reference, 내부 job ID와 불투명 내부
item key는 공개하지 않는다.

Provider transfer의 `import-plan.v3` item은 `providerDetailStatus`로 최초 상세 작업의
`pending`/`available`/`unavailable`을 드러낸다. 이 값은 plan revision과 독립된 운영 상태이므로 상세
Worker 완료만으로 plan이 바뀌지는 않는다. 미배포 V3 계약의 수정으로 `policy-create`는 최소 snapshot
근거가 있으면 상세가 `pending`/`unavailable`이어도 승인할 수 있다. Web은 상세 대기 polling과 자동
`refresh-evidence`를 하지 않는다. 기존 명령은 명시적인 link/skip 결정과 고정 evidence를 덮어쓰지 않는다.

`POST /v1/search/places`는 익명 공개 장소 검색과 optional bearer 회원 검색을 한 계약으로
제공한다. request는 query, optional bounds, Taxonomy key filter, opaque cursor, 최대 50개 limit를
받는다. saved/wanted/visited/minimum Personal Rating filter는 검증된 membership이 없으면
401이며 member ID는 입력에 없다. response는 bounded place projection과 source별
complete/partial/unavailable outcome을 반환한다. 모든 source가 unavailable이면 안전한 503이다.
각 item의 `resultId`는 검색 선택용이고, `identity.kind=canonical`일 때만 canonical `placeId`가
있다. 외부 결과는 `identity.kind=provider`, 공급자 출처, live freshness, 문서화된 경우에만
provider Place ID와 원문 링크를 가진다.

`POST /v1/search/suggestions`와 Web의 `POST /api/search/suggestions`는 입력 중 후보를 위한 별도
`place-suggestions.v1` 계약이다. request는 query, optional opaque session UUID, bounds, area text,
language, 최대 12개 limit만 받는다. response는 같은 이름의 지점을 area/category/source로 구분하고
source별 complete/partial/unavailable을 반환한다. API key, cookie, browser profile, provider session
token, raw response는 계약에 없다. 모든 source가 실패해도 안전한 source outcome과 빈 후보를
반환하여 Web이 전체 검색 fallback을 제공할 수 있다.

`POST /v1/search/suggestion-selections`와 Web의 대응 BFF는 명시적으로 고른 후보만 replay-safe
SourceObservation으로 기록한다. `POST /v1/search/suggestion-materializations`는 bearer와
`library.write` 권한을 요구하며, save/wanted/visit/rating/note/collection/share/PlaceReference 의도가
안정된 ID를 요구할 때 Candidate와 ResolutionDecision을 거쳐 Canonical Place를 create/link한다.
browser가 member, role, evidence ID, provider credential을 지정할 수 없다. selection/materialization
reference는 session과 함께 만료되며 안전한 404로 처리한다.

`POST /v1/providers/place-details`와 Web의 `POST /api/search/provider-details`는 선택한 Google
결과에 한해 bounded 상세를 지연 조회한다. request는 provider key와 provider Place ID만 받으며
endpoint, API key, field mask는 server-side composition이 결정한다. response는 provider rating,
영업 정보, 사진 URI와 provider/사진 작성자 attribution을 허용 목록으로 반환하고 `no-store`를
사용한다. NAVER/Kakao 상세를 지원하는 척하지 않으며 안정된 unsupported problem을 반환한다.

`GET /v1/taxonomy/nodes`는 현재 active provider-neutral Node만 공개한다. Web은 고정 Backend
경로를 사용하는 `POST /api/search/places`, `POST /api/search/provider-details`,
`GET /api/search/taxonomy` BFF만 browser에 노출하고
두 방향 payload를 공유 계약으로 다시 검증한다.

`GET /v1/places/{placeId}`는 익명에게 공개 Place detail만 반환하고 optional bearer가 유효하면
Library preference와 Visits summary를 결합한다. 공개 Search 문서가 아직 없으면 익명 요청은
retryable `PLACE_DETAIL_UNAVAILABLE` 503이다. 같은 Canonical Place를 인증된 회원이 읽으면
`place-detail.v1`의 `pending` 200으로 canonical identity와 개인 상태만 반환한다. `pending`에는 이름,
좌표, Taxonomy, evidence를 넣지 않으며 Web은 기본 정보 대기와 개인 controls를 함께 표시한다.

공개 Collection의 선택 상세는 Web `GET /api/public/places/{placeId}`를 사용한다. 이 BFF는 같은 Backend
route를 bearer 없이 호출하고 `PublicPlaceDetailResponse`로 다시 검증한다. 따라서 available/redirected
공개 사실만 200으로 전달하며 `personalState`나 member 전용 pending이 섞인 Backend 응답은 503으로
fail closed한다. unknown은 404, retired는 410, projection 지연은 retryable 503 의미를 보존한다.

`POST /v1/library/commands`, `POST /v1/visits`, `POST /v1/writing/commands`는 strict bearer
인증을 요구하는 Backend operation이다. member, role, grade, tier 입력을 거부하고 Access
composition에서 member를 파생한다. Library와 Writing command ID는 멱등이고 Writing 수정에는
expected version도 필요하다. Library command는 Collection 생성·이름 변경·삭제, Place
추가·이동·제거, 공유 상태 변경, 공개 Collection 복사, Tag 생성·이름 변경·부착·해제·삭제를 지원한다.
공유 상태 변경만 `library.share`, 나머지는 `library.write` 권한으로 Product Authorizer를 통과한다.
`GET /v1/library/places/{placeId}`와
`GET /v1/places/{placeId}/visit-summary`는 회원 private projection을 반환한다.

Library의 `set-place-preferences`는 saved/wanted/Personal Rating 전체 목표 상태와 Place detail에서
읽은 nullable `expectedUpdatedAt`을 요구한다. 같은 command ID와 payload 재전송은 `replayed`이고,
현재 preference timestamp가 예상과 다르면 값을 쓰지 않은 채 retryable
`PLACE_LIBRARY_PREFERENCE_VERSION_CONFLICT` 409를 반환한다. 클라이언트는 최신 Place detail을 다시
읽고 사용자가 원하면 새 command ID로 재적용한다. 이는 부분 toggle 재전송이나 여러 기기의 lost
update를 피한다.
`GET /v1/library/places`, `/map`, `/place-facets`, `/places/{placeId}/organization`, `/collections`,
`/collections/{collectionId}`, `/tags`,
`GET /v1/writing`, `/v1/writing/{documentId}`, `GET /v1/places/{placeId}/visits`,
`GET /v1/imports`, `/v1/imports/{batchId}`는 bounded 인증 owner view이며 동등한 anonymous route는
없다. 사용되지 않던 unbounded `GET /v1/library` HTTP aggregate는 제거됐다. 각 bounded route와
내부 Library Interface가 기능별 책임을 나눠 가진다.

`GET /v1/writing`은 `kind` 외에 optional canonical `placeId`를 받아 그 Place에 연결된 owner Writing만
반환한다. opaque cursor는 kind와 Place ID 모두에 묶이며 filter가 다른 요청에서 재사용할 수 없다.
`writing.document_place_links`의 정규화 관계를 유지하고 Place-first index로 bounded 역조회를 지원한다.

`GET /v1/library/places`는 saved/wanted/rated state와 함께 반복 `tagIds` 최대 20개를 받는다.
`tagMatch=all`은 모든 Tag가 붙은 Place만, `tagMatch=any`는 하나 이상 붙은 Place를 반환한다.
Tag 이름이 바뀌어도 조회 identity와 기존 cursor 의미가 흔들리지 않도록 UUID만 filter에 사용한다.
반복 `areaKeys`와 `taxonomyKeys`도 축별 최대 10개를 받으며 축 안에서는 하나 이상, 축 사이에서는
모두 일치해야 한다. 응답 `library-place-list.v3`는 모든 정규화 filter를 되돌려주며 cursor도 그
전체 filter에 묶인다. facet filter가 있으면 한 요청에서 최대 500개의 authoritative preference를
검사하고 남은 후보가 있으면 결과가 비어 있어도 `nextCursor`를 줄 수 있다.

`GET /v1/library/place-facets`의 `library-place-facets.v1`은 현재 회원의 saved Place만 원천으로 삼는다.
최근 저장 순서로 최대 2,000개를 public Place summary와 조합하고 지역·primary Taxonomy 상위 50개씩을
count와 함께 반환한다. `coverage`는 saved/sample/projected Place 수와 전체 표본·facet 반환이 완전한지
밝힌다. 지역 key는 NFKC·공백·대소문자를 정규화한 현재 지역 표시명에서 결정적으로 만들지만 서로
다른 한글/영문 지역명을 임의로 합치지는 않는다. Taxonomy는 provider-neutral key만 identity로 쓴다.
이는 회원 데이터 기반 탐색 API이며 전역 master나 Provider/AI 자동 분류를 요구하지 않는다.

`GET /v1/library/map`은 목록 cursor와 별개다. `scope=state`는 saved/wanted/rated 및 같은 Tag·지역·
Taxonomy filter를, `scope=collection`은 회원 소유 Collection ID를 받는다. 두 scope 모두 필수
`west/south/east/north/zoom` viewport를 받으며 현재 bounds 안의 projected Place를 point 또는 cluster로
반환한다. 최대 500개 제한은 시각 feature에만 적용되고 cluster count가 모든 대표 Place를 보존한다.
`representedPlaceCount`는 feature가 대표하는 현재 viewport Place 수이며, `unprojectedPlaceCount`는
활성 scope 중 Search 좌표 projection이 없어 지도에 놓을 수 없는 수다. 다른 회원 Collection은 404다.

`GET /v1/library/places/{placeId}/organization`은 전역 카테고리 목록이 아니라 현재 회원이
직접 만들었거나 Provider 저장 목록에서 가져온 Collection과 Tag만 반환한다. 각 선택지는 해당
Place의 `selected` 상태를 포함하고 최대 50개씩 opaque cursor로 페이지를 나눈다. 선택되지 않은
Collection의 `position`은 `null`이며 선택된 Collection에는 실제 순서가 있다. 회원 소유권은
인증 principal에서 파생되고 다른 회원의 분류 이름이나 소속은 노출하지 않는다. Collection에
Place를 추가하는 command는 `position`을 생략할 수 있으며 이 경우 Backend가 현재 마지막 위치
뒤에 원자적으로 배치한다. 명시적 재정렬은 별도 move command가 담당한다.

Web의 Personal Library 관리 모드는 새 operation을 만들지 않고 같은 bounded Collection/Tag 조회와
`POST /v1/library/commands`를 same-origin BFF 뒤에서 조합한다. 새 Collection은 private으로 만들며,
Collection/Tag 이름 변경·삭제와 Collection Place 이동·제거는 매번 새 command ID를 사용한다. 응답을
받지 못한 동일 시도만 원래 command ID와 payload를 보존해 재전송한다. 이 operation은 Provider
즐겨찾기나 원본 목록을 수정하는 outbound sync가 아니다.

`set-collection-publication`은 `collectionId`, 목표 visibility, owner detail에서 읽은
`expectedUpdatedAt`만 받는다. Backend가 첫 publication ID를 만들고 unlisted/public 전환에는 유지한다.
private 전환은 기존 ID를 폐기하며 재공개는 새 ID를 사용한다. stale timestamp는 retryable
`PLACE_LIBRARY_COLLECTION_VERSION_CONFLICT` 409다. `copy-published-collection`은 publication ID,
새 private Collection ID와 이름만 받으며, 정렬된 Place reference와 copy provenance만 복사한다.

Web은 동일한 계약을 `/api/library/places`, `/api/library/map`, `/api/library/place-facets`, `/api/library/collections`,
`/api/library/places/{placeId}/organization`, `/api/library/collections/{collectionId}`,
`/api/library/tags`, `/api/library/commands`와
`/api/places/{placeId}`에 다시 노출한다. 이 same-origin BFF는 opaque browser session을 서버에서
해석하고 bearer token을 browser에 반환하지 않는다. query, command, identifier, success/problem을
양방향으로 다시 검증하며 private 응답은 `no-store`다. Product Tier 정책은 BFF가 아니라 기존
Backend Product Authorizer seam에 남는다.

Browser Library command는 새 Collection의 visibility/publication ID를 허용하지 않고 server Adapter가
private을 고정한다. 공유 command에도 publication ID 입력은 없다. `/share/collections/{publicationId}`의
복사 동작은 같은 `/api/library/commands` 경계를 사용하며 결과를 잃은 재시도에는 동일 command와 target
Collection ID를 보존한다.

Web은 Visit 계약을 `GET /api/places/{placeId}/visits`와 `POST /api/visits`로도 다시 노출한다. 기록
요청은 `id`, `placeId`, `visitedAt`만 허용하며 Backend의 선택적 내부 `evidence`와 member ID는
브라우저 계약에 포함하지 않는다. 같은 장소의 반복 방문은 서로 다른 ID의 불변 occurrence이고,
응답 결과가 불명확한 동일 시도만 원래 ID와 payload로 재전송한다. history query와 응답은 Backend의
bounded cursor 계약을 그대로 검증하며 private 응답은 `no-store`다.

Web Writing은 `GET /api/writing`, `GET /api/writing/{documentId}`와
`POST /api/writing/commands`로 owner 목록·상세와 private Note mutation을 노출한다. Browser command는
create/update Note의 ID, Place, body, expected version만 허용한다. Entry, visibility, publication ID는
거부하고 server Adapter가 Backend command에 `visibility: private`을 추가한다. 적용은 `201`, 동일
command replay는 `200`, stale expected version은 retryable `409`로 보존한다. `writing-list.v2`는
서버가 정한 불변 `createdAt`과 마지막 저장 시각 `updatedAt`을 모두 반환하며, 브라우저가 두 시각을
command로 제출하거나 덮어쓸 수 없다.

`GET /v1/public/collections/{publicationId}`, 그 하위 `/map`,
`GET /v1/public/writing/{publicationId}`는
공유 콘텐츠를 위한 anonymous Backend projection이다. Web은 고정된 내부 Backend origin을 통해
대응하는 `/api/public/...` BFF 조회와 `/share/...` page를 제공한다. 알 수 없는 identifier와
private identifier는 동일하고 안전한 not-found 응답을 반환한다. public projection에는
membership, Rating, Visit, Tag, provenance, revision history가 포함되지 않는다.
`place-published-collection.v3`은 `placeCount`, 최대 50개의 정렬 행과 `nextCursor`를 반환한다. cursor는
publication ID와 Collection 수정 버전, 마지막 위치·Place ID에 묶이므로 다른 공개본이나 수정된
공개본에 재사용하면 400이다. 각 행은 `placeId`, `position`, 공개 `place` summary만 가진다.
summary 허용 목록은 이름, 지역 표시, 좌표, Taxonomy, 공개 evidence이며 Search projection이 아직
준비되지 않았으면 `place`는 `null`이다. Library query는 Search schema를 join하지 않고 조립된 batch
reader Interface를 한 번 사용한다. Web도 같은 strict schema를 검증해 개인 field가 섞인 응답을
거부한다.

`GET /v1/public/collections/{publicationId}/map`은 list cursor를 받지 않고 필수
`west/south/east/north/zoom`을 받는다. `place-published-collection-map.v1`은 publication membership 중
현재 bounds에 projected된 Place를 최대 500개의 point 또는 count-bearing cluster로 표현하며 feature
count 합을 `representedPlaceCount`로 보존한다. `unprojectedPlaceCount`는 publication에는 있지만 공개
좌표 projection이 준비되지 않은 Place 수다. Web 지도 요청과 목록 이어 읽기는 서로 독립이다.
공개 Collection 화면은 인증된 viewer가 이 projection의 Place ID·순서만 자기 private Collection으로
복사할 수 있는 동작을 제공한다. 공유가 해제된 ID는 공개 조회와 후속 복사 모두 동일한 404가 된다.
현재 공개 projection 응답은 별도 purge infrastructure 없이 revocation을 보장하기 위해 `no-store`다.

`GET`과 `PUT /v1/profiles/current`는 bearer 인증과 `library.share` 권한으로 현재 회원의 Public Profile을
읽고 설정한다. request는 command UUID와 Public Handle, 표시 이름, hidden/public 상태,
nullable `expectedUpdatedAt`만 받는다. Handle은 소문자 영문·숫자·하이픈 3~30자이고 예약어를 거부하며
첫 생성 뒤 바꿀 수 없다. 브라우저는 같은 origin의 `/api/profile`만 호출하고 member, role, tier나
access token을 제출하지 않는다.

Handle claim은 Public Profile row와 별도 reservation에 같은 transaction으로 기록한다. Profile 또는
Membership 삭제 뒤 reservation은 retired 상태로 남고 다른 회원의 동일 Handle 요청은 기존 활성 Handle과
같은 conflict다. retired Handle의 익명 조회는 unknown Handle과 같은 404이며 현재 API에는 rename이나
recovery operation이 없다.

`GET /v1/public/profiles/{handle}`과 Web `/api/public/profiles/{handle}`는 bearer 없는 익명 route다.
hidden과 unknown Handle은 같은 404이며 성공은 Handle, 표시 이름, owner의 `public` Collection만 최대
50개 opaque cursor page로 반환한다. `unlisted`와 private Collection, owner membership ID, 개인 field는
계약에 없다. Profiles module은 Library table을 조회하지 않고 주입된 public Collection directory를
사용하며 cursor는 owner에 묶인다. JSON 응답은 `X-Robots-Tag: noindex, nofollow`, HTML
`/people/{handle}`과 `/share/...`는 robots noindex/nofollow를 사용한다. 이 API는 외부·내부 사람 검색
index가 아니며 직접 링크 접근만 제공한다.

`POST /v1/public/profiles/{handle}/reports`는 bearer와 `profiles.report`를 요구하고 UUID `reportId`와
categorical `reason`만 받는다. 자유 서술·member·role은 거부한다. 최초 기록은 201, 동일 receipt replay나
같은 reporter/Handle의 기존 신고는 200이며 self-report와 receipt conflict는 409다. 응답에는 reporter
identity가 없다.

`GET /v1/administration/public-profile-reports`와
`GET|PUT /v1/administration/public-profiles/{handle}/moderation`은 `profiles.moderate`를 요구한다.
대기열은 최대 50개의 opaque cursor page이고 reporter identity를 포함하지 않는다. 현재 moderation이
없으면 `allowed`, null reason/version으로 읽는다. PUT은 decision UUID와 state에 맞는 categorical reason,
nullable `expectedUpdatedAt`을 요구하고 판정 후 해당 Handle의 pending 신고를 종료한다. `withheld`인
Handle은 owner가 public이어도 익명 Profile route에서 unknown과 같은 404다. pending appeal이 있으면
일반 moderation PUT은 409이며 `appeal-accepted` reason은 appeal resolution만 만들 수 있다.

`GET /v1/profiles/current/moderation-notices`는 bearer와 `profiles.appeal`을 요구하며 현재 회원에게
withheld/restored/appeal-rejected Notice를 최대 50개 owner-fingerprint-bound cursor page로 반환한다.
operator/owner Membership ID는 계약에 없고 optional nested appeal summary로 pending/accepted/rejected/
superseded 결과를 보여준다. `PUT /v1/profiles/current/moderation-notices/{noticeId}/acknowledgement`는
서버 시각으로 해당 owner Notice를 멱등 acknowledge한다.

`POST /v1/profiles/current/moderation-appeals`는 appeal UUID, owner Notice UUID와 mistaken-identity,
issue-corrected, decision-context 중 하나만 받는다. member·role·operator·자유 서술은 거부한다. Notice의
withheld Decision이 현재 moderation과 일치할 때만 최초 201이며 같은 payload replay와 이미 appeal한
Decision은 200, 바뀐 target은 409다. Decision당 하나와 Handle당 pending 하나를 DB에서도 강제한다.

Web은 같은 origin의 `GET /api/profile/moderation-notices`,
`PUT /api/profile/moderation-notices/{noticeId}/acknowledgement`,
`POST /api/profile/moderation-appeals`만 browser에 노출한다. BFF가 opaque session을 server-side bearer로
바꾸고 Backend 성공 응답을 동일 strict owner schema로 다시 검증한다. browser는 member, role, operator,
token이나 자유 서술을 제출하지 않는다.

`GET /v1/administration/public-profile-appeals`와
`PUT /v1/administration/public-profile-appeals/{appealId}`는 `profiles.moderate`를 요구한다. Queue는 owner
identity 없이 appeal/Handle/category와 target moderation category/time만 반환한다. Resolution은 UUID와
accepted 또는 categorized rejected만 받는다. accepted는 immutable Appeal Resolution, allowed
`appeal-accepted` Moderation Decision, current state, owner Notice를 같은 transaction으로 기록한다.
rejected는 immutable Resolution과 Notice만 만들고 withheld를 유지한다. reviewer operations Web UI,
active email/push와 내부 people search는 제공하지 않는다.

`GET /healthz` reports process liveness and does not depend on PostgreSQL, Identity, or another
process. `GET /readyz` reports 503 with a bounded `unavailable` projection when an explicitly required
dependency cannot serve traffic. Backend production readiness checks its Pool; Web production
readiness checks its OIDC Pool and internal Backend. Neither response exposes a dependency address,
credential, or exception. Both responses use `place-process-status.v1`.

The Web process owns reviewed browser-auth handlers at `GET /api/auth/oidc/start`,
`GET /api/auth/oidc/callback`, and `POST /api/auth/logout`. They delegate to the confidential BFF,
set no-store and browser hardening headers, return correlated safe problems, and never expose tokens,
provider errors, credentials, or internal endpoints. With the source-only runtime disabled, all
three return the stable `PLACE_BROWSER_AUTH_UNAVAILABLE` problem; no active Identity or Gateway flow
is implied. `GET /api/auth/oidc/start` accepts an optional `returnTo` with a local user-facing page
and, for Settings, an allowlisted tab. The callback uses that page on successful login and defaults
to the configured local destination when no valid page was requested. Logout has no GET handler.

The Web process also owns `GET /api/membership-consents/current` and
`POST /api/memberships/onboarding`. These are browser-facing BFF operations, not aliases exposed by
the backend. The consent projection is public and contains only current document/version pairs. The
onboarding operation resolves the opaque server-side session, validates the strict consent request,
and forwards its access token only over the fixed server-to-server backend client. Backend response
shapes are revalidated before a safe membership projection reaches the browser. Unexpected status,
payload, redirect, timeout, or missing runtime fails closed as a correlated problem.

`GET /v1/me` is the first authenticated contract. It returns only `membershipId`, `authorityRole`,
`userGrade`, and `productTier`; it never returns the raw principal, consent evidence, or token.
Missing/invalid evidence returns a stable 401 problem, an unmapped principal returns 403, and a
suspended or unauthorized membership returns an audited 403. The route is source-only until
production composition supplies the verifier, Place membership persistence, and audit sink.

`POST /v1/memberships/onboarding` is a source-only bearer-authenticated transport registered only
when its verifier, current consent policy, ID source, and transactional store are injected. Login
never invokes it implicitly. The strict request accepts only bounded `acceptedConsents`; principal,
Authority Role, User Grade, and Product Tier are rejected as browser input. The handler verifies the
principal, compares consent versions with server-selected current policy, and calls the single
transactional onboarding interface. It returns 201 for a new membership (non-elevated unless a
server-verified Platform Owner assertion is present), 200 for an
idempotently resolved existing membership, and safe correlated problems for malformed requests,
invalid evidence, stale consent, or unavailable persistence. Production composition, Web BFF
forwarding activation, Identity provisioning, and Gateway routing remain absent.

`GET /v1/membership-consents/current` is registered with the same optional onboarding composition.
It publishes the validated server-selected document/version set and never exposes membership
defaults or policy internals.

`PATCH /v1/administration/memberships/{membershipId}/authority-role` is registered only with the
authority-management store. It derives the acting member from bearer evidence, accepts only a UUID
path identifier and `member`, `reviewer`, or `administrator` as `nextRole`, and delegates stale-role
and centrally-managed-owner decisions to the access use case. Unauthorized callers receive 403 before target lookup. Outcomes
are safe projections or stable 404/409/503 problems; raw principal and audit details are excluded.

The backend production composition registers these reviewed access transports together only after
protected configuration, OIDC verifier construction, and an initial PostgreSQL readiness query
succeed. `source-only` mode registers none of them. This is deployable source, not evidence of an
active Identity client or Gateway route.
