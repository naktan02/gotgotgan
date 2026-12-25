# 웹 요청과 서버 HTTP 계약

[계약 원본](../../packages/contracts/README.md)과 [서버 조립](../../backend/src/entrypoints/http/app.ts)에서 정확한 형식과 등록 조건을 확인한다.
각 기능이 자기 경로를 소유한다. 기능별 설정이 있어야 호출할 수 있다.

## 웹에서 외부 목록을 승인하는 경로

[웹의 전송 설정](../../apps/web/src/features/data-transfer-settings/data-transfer-settings-client.ts)은 같은 출처의 `/api/v4/transfers`를 사용한다.
아래 그림은 [서버의 계획 처리](../../backend/src/modules/transfers/transport/http/register-provider-transfer-http.ts)를 보여 준다.

```mermaid
sequenceDiagram
  participant B as 웹 서버
  participant T as 전송 API
  participant D as PostgreSQL
  B->>T: POST /v4/transfers/import-plan-commands · create
  T->>D: 원본 버전과 선택한 목록 대조
  D-->>T: 계획과 개정 번호
  T-->>B: 미리보기
  B->>T: 같은 경로 · approve와 expectedPlanRevision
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
접수와 [저장 작업 완료](../../backend/src/modules/transfers/README.md)는 구분한다.
[네이버 계정과 공유 링크](../integrations/saved-place-web-import-feasibility.md)에서 확인한 범위도 다르다.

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

[공용 ID 없이 저장하는 명령](../data/personal-places.md)은 서버 내부 기능이다. 아래 공개 계약에서 [선택 복원](../plans/personal-library.md)을 제공한다고 가정하지 않는다.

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
