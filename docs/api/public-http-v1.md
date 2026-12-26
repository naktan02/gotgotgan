# 웹 요청과 서버 HTTP 계약

[계약 원본](../../packages/contracts/README.md)과 [서버 조립](../../backend/src/entrypoints/http/app.ts)에서 정확한 형식과 등록 조건을 확인한다.
각 기능이 자기 경로를 소유한다. 기능별 설정이 있어야 호출할 수 있다.

## 웹에서 외부 목록을 승인하는 경로

[웹의 전송 설정](../../apps/web/src/features/data-transfer-settings/data-transfer-settings-client.ts)은 같은 출처의 `/api/v4/transfers`를 사용한다.
아래 그림은 [서버의 계획 처리](../../backend/src/modules/transfers/transport/http/register-provider-transfer-http.ts)를 보여 준다.

```mermaid
sequenceDiagram
  participant B as 요청 도구
  participant T as 전송 API
  participant D as PostgreSQL
  B->>T: POST /v4/transfers/import-plan-commands · create
  T->>D: 원본 버전과 개인 목록의 소속·제외 기록 대조
  D-->>T: 계획과 개정 번호
  T-->>B: personalPreview와 변경 내역
  opt 바뀐 내용이 있음
    B->>B: 변경별 덮어쓰기 또는 무시 선택 필요
  end
  B->>T: approve · 계획과 개인 미리보기 버전 · 변경 선택
  alt 승인 가능
    T->>D: 승인한 근거와 작업 기록
    T-->>B: accepted와 계획 상태
    B->>T: GET /v4/transfers/import-plans/{planId}
    T-->>B: 저장 진행 상태
  else 버전 충돌
    T-->>B: rejected와 사유
  end
```

권한은 서버에서 확인한다. `imports.write` 없이는 변경할 수 없다.
공유 링크 결과의 `itemCount`, 원본과 승인 초안의 목록별 `items`는 최대 2,000건이다.
`partial`이면 [완전히 수집한 목록](../operations/worker-runtime.md#웹-목록-수집)만 검토한다.

네이버·Google 원본 목록이 이전에 연결됐다면 초안의 `target`에 실제 대상 목록과 버전을 돌려준다.
개인 가져오기 초안의 `personalPreview`에 [장소별 구분과 집계](../domain/personal-library.md#다시-가져온-내용이-다르면)를 담는다. 기존 `mappings[].preview`는 원본 행과 그 처리 상태를 담는다.
[변경 비교](../../backend/src/modules/transfers/adapters/persistence/provider-transfers/personal-review.ts)가 필요한 초안에는 `review.version`과 순서가 고정된 `review.changes`가 있다.
각 항목의 `before`와 `after`는 장소명·메모·댓글 중 한 값이다. `null`은 값 없음이다.

| 승인 요청 | 처리 |
|---|---|
| `expectedPersonalPreviewVersion` 전달 | 소속·제외·내용을 다시 대조한다. 본 미리보기보다 바뀐 상태는 409로 거절한다 |
| 변경이 있음 | `approve`에 `review.version`과 같은 순서의 `review.choices`를 보낸다. 각 선택은 `overwrite` 또는 `ignore`다 |
| 선택 생략·개수 불일치 | 422로 거절한다. 변경된 값은 클라이언트가 쓸 수 없다 |
| 계획 또는 비교 버전 불일치 | 409로 거절한다. 초안을 다시 읽고 선택해야 한다 |

[회원 PC 명령](../../apps/member-connector/README.md#다시-가져올-때-변경-선택)은 변경 선택을 지원한다. 웹 화면은 아직 연결하지 않았다.

이번 계획에서 복원할 곳은 완료 후 [개인 조회](#개인-장소를-저장하고-다시-선택하는-순서)에 `scope: review`와 `collectionId`, `importPlanId`를 보낸다.
`importPlanId`는 승인한 계획의 `planId`다. 복원 후보가 있어도 회원이 선택할 때까지 목록에 추가하지 않는다.

접수와 [저장 작업 완료](../../backend/src/modules/transfers/README.md)는 구분한다.
[네이버 계정과 공유 링크](../integrations/saved-place-web-import-feasibility.md)에서 확인한 범위도 다르다.

## 회원 도구의 개인 원본 전송

`POST /v1/transfers/personal-imports`는 회원의 `imports.write` 권한과 [요청 계약](../../packages/contracts/src/transfers/personal-files.ts)을 검사한다.
브라우저 중계 경로는 없다. `member-capture`는 본인이 제출한 미검증 자료다. 제공자 인증이나 공용 장소 근거로 쓰지 않는다.

| 입력 | 결과 |
|---|---|
| 네이버 목록 또는 Google 지도·파일의 장소 | 32 MiB 이내, 목록 400개, 목록당 2천 항목, 총 5만 소속까지 검증한다 |
| Google의 `source` | `maps-browser`는 회원 PC에서 읽은 지도 응답, 생략하면 Takeout 파일로 기록한다. 두 경우 모두 미검증 회원 제출이다 |
| 같은 회원·명령·내용 | 같은 미리보기를 돌려준다. 내용이 바뀌면 409로 거절한다 |
| 정상 원본 | 목록을 쪼개지 않고 50개·1만 항목 이내씩 한 트랜잭션에서 보관한다. 각 `snapshotId`와 `snapshotVersion`으로 위의 v4 계획을 만들고 승인한다 |

`POST /v1/transfers/google-exports`는 `library.read`와 목록 소유권을 확인한다.
`collectionId`로 현재 목록을 읽는다. 선택값 `expectedVersion`이 현재 버전과 다르면 409로 거절한다.
이름은 `includeNames`, Google 원본 참조가 없는 장소의 좌표는 `includeLocations`로 각각 허용한다. 두 기본값은 거짓이다.
Google 원본 핀은 좌표로 유지한다. 결과에 목록 버전·[지도 링크와 CSV](../integrations/saved-place-web-import-feasibility.md#google-지도로-보낼-때)·확인할 개인 ID를 담는다. `POST /api/library/google-exports`는 웹 세션으로 같은 요청을 중계한다. 외부 계정에는 쓰지 않는다.

## 인증과 회원

| 웹 경로 | 서버가 확인하는 동작 |
|---|---|
| `GET /api/auth/oidc/start` | 선택 값 `returnTo`는 서비스 안의 사용자 화면만 허용한다. 설정 화면은 허용한 탭만 받는다 |
| `GET /api/auth/oidc/callback` | 로그인 성공 후 요청한 곳으로 돌아간다. 유효한 대상이 없으면 설정된 기본 경로를 쓴다 |
| `POST /api/auth/logout` | 세션을 종료한다. GET은 허용하지 않는다 |

인증 실행 환경을 끄면 세 경로가 `PLACE_BROWSER_AUTH_UNAVAILABLE`을 반환한다.
응답은 캐시를 금지하고 토큰·내부 주소·외부 오류 원문을 노출하지 않는다.

| 서버 경로 | 동작과 경계 |
|---|---|
| `GET /v1/me` | 회원 ID, 역할, 등급과 이용권을 준다. 원본 주체·토큰·동의 근거는 숨긴다 |
| `GET /v1/membership-consents/current` | 가입 문서와 버전만 반환한다. 회원 기본값과 정책은 숨긴다 |
| `POST /v1/memberships/onboarding` | [검증된 주체](../integrations/identity.md)와 현재 동의로 가입한다. 같은 주체면 기존 회원을 쓴다 |
| `PATCH /v1/administration/memberships/{membershipId}/authority-role` | 행위자 권한을 확인한 뒤 대상 회원을 찾는다. 마지막 소유자 보호와 전역 소유자 규칙, 변경 충돌을 확인한다 |

## 계정 연결과 수집 작업 v1

| 서버 경로 | 제공 범위 |
|---|---|
| `GET /v1/provider-connections` | 본인의 연결 상태만 반환한다. 쿠키·비밀·프로필은 제외한다 |
| `POST /v1/imports` | 연결과 명령 ID로 작업을 예약한다 |
| `GET /v1/imports`, `GET /v1/imports/{batchId}` | 회원과 필터에 묶인 페이지로 이력·진행률·미리보기를 읽는다. 원본 순서를 보존한다 |
| `POST /v1/imports/{batchId}/cancel`, `POST /v1/imports/{batchId}/resume` | 취소와 재개를 각각 처리한다 |
| `POST /v1/import-reviews` | 회원이 `create`·`link`·`skip`을 선택한다. 내부 근거 ID와 원문을 지정하지 않는다 |
| `POST /v1/providers/place-details` | 제공자가 구성된 경우 출처와 장소 ID만 받는다. 주소·키·조회 필드는 서버가 정한다 |

[상세 상태](../domain/ingestion-and-resolution.md)는 개인 저장과 독립적이다. 화면에서 응답을 무기한 기다리지 않는다.

## 검색과 상세

| 서버 경로 | 처리 |
|---|---|
| `POST /v1/search/places` | 검색어·영역·분류와 페이지 크기·커서를 받는다. 개인 필터는 회원만 사용한다 |
| `POST /v1/search/suggestions` | 장소·지역 후보를 반환한다. 외부 결과 ID는 공용 ID와 구분한다. 선택한 후보만 관측과 장소 판정에 쓴다 |
| `GET /v1/taxonomy/nodes` | 현재 활성화한 분류를 반환한다 |
| `GET /v1/places/{placeId}` | [상세 응답](../../backend/src/modules/places/README.md)은 권한과 공용 정보 지연에 따라 달라진다 |
| 웹 `GET /api/public/places/{placeId}` | 서버에 익명으로 요청한다. 개인 정보가 섞이면 응답을 거절한다 |

출처별 `complete`·`partial`·`unavailable`과 빈 결과를 구분한다. 모든 출처가 실패하면 오류를 반환한다.
[장소 출처 계약](../../packages/contracts/src/search/index.ts) · [선택 근거 검사](../../backend/tests/integration/catalog-attributions.test.mjs) · [이용 조건](../../apps/web/src/features/data-licenses/DataLicenses.tsx)

## 개인 보관함과 기록

### 개인 장소에 방문을 기록하는 방법

| HTTP | 개인 장소를 지정하는 위치 |
|---|---|
| `POST /v1/visits` | 본문의 `placeKind`에 `personal`을 쓰고 `placeId`에 내 개인 장소 ID를 보낸다 |
| `GET /v1/places/{placeId}/visits` | `?placeKind=personal`로 본인 방문만 이어 읽는다 |
| `GET /v1/places/{placeId}/visit-summary` | 같은 조건으로 횟수와 처음·마지막 방문을 확인한다 |

종류를 생략하면 공용 ID를 사용한다. 목록을 나누거나 이동해도 개인 장소 ID는 바뀌지 않는다.

### 개인 장소를 저장하고 다시 선택하는 순서

```mermaid
sequenceDiagram
    actor U as 회원
    participant H as 개인 저장 API
    participant L as 내 목록
    U->>H: query · list
    H->>L: 회원과 목록 소유자 대조
    L-->>H: 항목과 목록 버전
    H-->>U: 첫 페이지와 목록 버전
    U->>H: commands · save 또는 remove
    H->>L: 명령 ID와 버전 확인
    alt 버전 충돌
        H-->>U: 409 · 목록을 다시 읽고 선택
    else 성공
        L-->>H: 변경 결과
        H-->>U: 변경한 개인 ID와 새 버전
        U->>H: query · review
        H-->>U: 이 목록에서 제외한 곳과 현재 버전
        U->>H: commands · restore로 선택한 ID만 전송
        H-->>U: 복원한 ID와 새 버전
    end
```

[서버 계약](../../packages/contracts/src/library/personal-places.ts)에는 회원 인증이 필요하다.
두 경로 모두 `POST /v1/library/personal-places/` 뒤에 붙인다. [웹과 가져오기 연결](../plans/personal-library.md)은 별도 단계다.

| 경로와 권한 | 본문에서 선택할 값 | 결과 |
|---|---|---|
| `query` · `library.read` | `scope`가 `list` 또는 `review`면 `collectionId`를 보낸다. `reviewIds`는 복원 후보를 좁힐 때만 쓴다 | 활성 목록 또는 제외한 곳과 `collectionRevision`을 받는다 |
| `query` · `library.read` | `history` 또는 `recommendations`에서 `query`로 이름과 메모를 찾는다 | 기록은 마지막 목록에서 뺀 곳도 포함한다. 추천 후보는 활성 소속이 있는 곳만 포함한다 |
| `query` · `library.read` | `scope: menu`와 확인한 메뉴명을 담은 `query`를 보낸다. `inCollectionId`로 한 목록을 고를 수 있다 | 내 활성 목록의 일치 장소를 한 번씩 돌려준다. `matchedMenu`에 기록한 표기와 확인일을 담는다 |
| `commands` · `library.write` | `kind=save`이면 `items`에 이름과 선택 메모를 담는다 | 같은 이름도 각각 저장한다. 출처 ID나 회원 ID를 직접 지정하면 거절한다 |
| `commands` · `library.write` | `remove`와 `restore`, `include`는 `placeIds`로 개인 ID를 보낸다 | 하나라도 선택할 수 없으면 전부 거절한다. 제외한 곳은 `restore`로만 복원한다 |
| `commands` · `library.write` | `confirm-menu`와 `remove-menu`는 현재 내 목록에 있는 `placeId`와 `label`을 보낸다 | 한 메뉴를 기록하거나 지우고 명령 영수증을 반환한다. 확인일은 서버가 기록한다 |
| `commands` · `library.write` | `save` 항목에 주소 `address`·분류 `category`·좌표 `location`을 추가할 수 있다 | 본인의 장소에만 저장한다 |
| `commands` · `library.write` | `edit`는 개인 장소의 이름·메모·주소·분류·좌표를 한 번에 교체한다 | 이름 외에 비울 값은 null로 명시한다. 가져온 원문과 공유용 이름은 유지한다 |
| `commands` · `library.write` | `classify`는 공용 미연결 장소의 `placeId`, 보유한 `tagIds` 전체와 `rating`을 받는다 | 빈 배열과 null로 해제한다. 다른 회원의 태그는 거절한다 |
| `query` · `library.read` | `scope=find`와 `filters`에 선택 조건을 담는다. `collectionIds`의 `matchLists`는 합집합 `any` 또는 교집합 `all`이다 | [검색 근거](../data/personal-places.md#여러-조건을-함께-검색할-때)를 조합한다. 등록 순서는 `newest` 또는 `oldest`다 |

검색 조건은 `text`, `region`, `category`, `menu`, `tagIds` 전체, `visited`, `minVisits`, `minRating`을 함께 적용한다.
반경은 `near`에 `latitude`, `longitude`, `meters`를 보낸다. 좌표가 없으면 반경 검색에서 빠진다.

공용 ID가 없는 장소를 `edit`나 `classify`로 바꾸려면 `placeId`와 `expectedCollectionRevision`을 보낸다.
`expectedPlaceRevision`에는 `list` 또는 `find`에서 읽은 `privateRevision`을 넣는다.
다른 목록에서 먼저 수정한 경우 409를 받고 다시 읽는다.

[합치기와 분리](../domain/personal-library.md#내-목록-합치기와-분리)는 `commands`에서 `kind=compose`로 처리한다.
새 `collectionId`와 `name`을 정하고 `sources`에 각 원본의 `collectionId`와 `expectedCollectionRevision`을 보낸다.
원본은 최대 100개, 결과는 1만 곳까지다. 한도를 넘으면 잘라서 저장하지 않는다.

| mode | 선택 범위 |
|---|---|
| `copy` | 전체 또는 `find`의 `filters`와 `placeIds`를 함께 만족한 장소 |
| `move` | 원본 하나와 명시한 `placeIds`가 필요하다. 메뉴 조건을 추가하면 이동 시에도 다시 확인한다 |

#### 회원 사이에서 링크로 장소를 복사하는 순서

| 호출 | 입력과 결과 |
|---|---|
| 소유자의 `commands` · `library.share` | `kind=share-labels`에 현재 `publicationId`와 `labels` 전체를 보낸다. 각 항목은 개인 `placeId`와 공개할 `label`이다. 빈 배열로 모두 회수한다 |
| 받는 회원의 `query` | `scope=shared`와 `publicationId`로 [공유한 항목](../domain/personal-library.md#공용-id가-없는-장소도-공유할-수-있는가)을 읽는다. 항목의 `id`는 복사 선택에만 쓴다 |
| `POST /v1/library/publication-copy-commands` | `sourcePublicationId`, 조회한 `expectedPublicationVersion`, 새 `target`과 `selection`을 보낸다. 전체는 `kind=all`, 일부는 `kind=places`와 `placeIds`를 쓴다. 원본이 바뀌면 다시 조회한다 |

- 조회의 `schemaVersion`은 `personal-place-query.v1`이다. 기본 20건, 최대 50건이다. 같은 조건에서 `nextCursor`를 다음 `cursor`로 보낸다. 토큰이 잘못됐거나 목록이 바뀌면 400을 받고 첫 페이지부터 읽는다.
- 변경의 `schemaVersion`은 `personal-place-command.v1`이다. 본문은 최대 16 MiB다. 직접 저장·포함·제외·복원은 한 번에 1~1,000건이다.
- 목록 합치기·분리·공유용 이름·공유 목록 복사는 최대 10,000건이다. 전체 복사는 미리보기 페이지 수와 무관하다. 한도를 넘기면 일부만 저장하지 않고 요청을 거절한다.
- 처음 적용하면 201, 같은 명령의 재전송은 원래 결과와 200을 받는다. 다른 회원의 목록은 404, 버전 충돌과 명령 ID 재사용은 409, 선택 오류는 422다.
- 회원이 쓴 `note`와 가져온 `importedNotes`를 구분한다. 가져온 메모와 댓글은 `history`에서 본문으로 검색할 수 있다.
- [개인 장소](../data/personal-places.md)의 이름과 메모는 소유자에게만 준다. 공용 ID가 있는 항목도 목록에서 읽을 수 있다. 공용 항목 변경은 기존 목록 명령을 쓴다.

### 목록과 방문 및 글

| 경로 | 처리 |
|---|---|
| `POST /v1/library/commands` | 목록·태그·평가와 공유 변경을 처리한다. 개인 설정은 전체 목표 상태와 예상 버전을 보낸다 |
| 보관함 조회 | 목록·장소·태그·조건별 집계와 정리 상태를 제한된 페이지로 읽는다. 필터가 바뀌면 새 커서를 사용한다 |
| `POST /v1/visits` | 방문 한 건을 불변 기록으로 남긴다. 재전송 시 같은 ID와 내용을 쓴다 |
| `GET /v1/places/{placeId}/visits` | 본인 방문만 페이지로 반환한다. 회원 ID와 내부 근거를 숨긴다 |
| `POST /v1/writing/commands` | 메모와 글을 만든다. 수정 시 예상 버전을 확인한다 |
| `GET /v1/writing` | 본인 글을 장소별로 좁힐 수 있다. 목록에는 미리보기만 담고 본문은 상세에서 준다 |

## 공유와 복사

| 경로 | 처리 |
|---|---|
| `GET /v1/public/collections/{publicationId}` | `public`·`unlisted`만 읽는다. [허용된 공용 참조와 순서](../domain/personal-library.md)만 새 비공개 목록에 복사한다 |
| 개인·공개 지도 | 목록 커서와 별도로 영역과 확대 수준을 받는다. 점과 묶음이 나타내는 장소 수, 좌표 누락 수를 보존한다 |
| `GET`·`PUT /v1/profiles/current` | 본인 공개 프로필을 읽거나 변경한다. 삭제해도 공개 이름은 재할당하지 않는다 |
| `GET /v1/public/profiles/{handle}` | 공개 프로필과 전체 공개 목록만 반환한다. 숨김·검토 차단·미등록은 같은 결과를 준다 |

[신고와 이의 처리](../../backend/src/modules/profiles/README.md) · [비공개 필드와 공유 권한](../security/privacy-and-sharing.md)

## 브라우저와 실행 상태

브라우저는 같은 출처의 `/api/...`를 호출한다. 웹 서버는 세션을 해석하고 요청과 응답을 [버전이 있는 계약](errors-and-versioning.md)으로 검사한다.
회원과 역할은 서버가 결정한다. 개인 응답은 `no-store`다. 내부 주소·비밀·DB 정보와 내부 작업 식별자는 숨긴다.

| 경로 | 확인하는 것 |
|---|---|
| `GET /healthz` | 프로세스 생존만 확인한다 |
| `GET /readyz` | 필요한 DB와 의존성이 요청을 처리할 준비가 됐는지 확인한다. 실패 시 내부 오류 내용을 숨긴다 |
