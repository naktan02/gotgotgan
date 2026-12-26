# 네이버와 Google 지도의 저장 목록 연동

## 어떤 경로부터 지원하는가

네이버와 Google 목록의 개인 저장은 `source-only`다. Google 지도 브라우저 수집은 `integration-gated`다.
로그인한 환경에서 읽은 사례와 설치 없이 전체 계정을 가져올 수 있는 제품 기능을 구분한다.

| 출처와 경로 | 확인한 범위 | 제품 판단 |
|---|---|---|
| 네이버 공유 링크 | 일부 공개 이상인 특정 목록에서 비로그인 조회와 다음 페이지 확인 | 여러 링크를 미리 보고 승인하는 일회성 경로. 비공식 응답 형식 변경·차단에 대비한다 |
| 네이버 로그인 | [PC 도구](../../apps/member-connector/README.md#회원-pc에서-한-번-가져오기)가 임시 Chrome을 열고 전체 목록을 읽는다 | [비공개 포함 저장과 재승인](../testing/integration.md#네이버-실계정에서-개인-저장까지)을 확인했다. 원본 공개 범위와 무관하게 개인 비공개로 저장한다 |
| Google 지도 | [회원 PC에서 지도나 파일을 읽어](#google-지도와-파일에서-읽는-범위) 승인한다 | [개인 목록 반출](#google-지도로-보낼-때)은 지도 링크와 CSV 생성까지다. 사용자가 Google에서 저장한다 |
| 카카오맵 | 폴더 공유 화면 확인 | 구조화된 목록과 개인 즐겨찾기 읽기 범위를 확인할 때까지 비활성화한다 |

## 네이버에서 지금 가능한 범위

```mermaid
flowchart TD
  subgraph outside["네이버"]
    A["공유 링크"]
    B["비공개 목록"]
  end
  subgraph server[" "]
    C["수집 작업자"]
    D["원본 보관"]
    E["개인 저장"]
    Y["해당 목록 실패"]
    C -->|"✅ 모든 페이지 확인"| D
    C -.->|"❌ 개수 또는 ID 불일치"| Y
    D -->|"회원이 저장 승인"| E
  end
  A -->|"설정과 작업자 필요"| C
  B -->|"직접 로그인"| X["회원 PC의 임시 Chrome"]
  X -->|"모든 목록 확인 후 창 닫기"| T["전송 동의"]
  T -->|"허용한 개인 자료"| D
  style Y fill:#fff1e9,stroke:#be6739
  style E fill:#e1f4ec,stroke:#79bba4
```

| 점검 지점 | 확인한 범위 | 남은 조건 |
|---|---|---|
| [로그인 진단](../../apps/member-connector/src/entrypoints/cli/run-command.ts) | 네이버 안에서 목록을 읽은 뒤 합계만 반환한다 | [웹 일회성 가져오기 결정](../adr/0025-web-one-shot-saved-place-imports.md)에 따라 개인 PC의 쿠키를 서버로 옮기지 않는다 |
| [PC 일회성 로그인](../../apps/member-connector/src/entrypoints/cli/personal-import.ts) | [실계정 수집부터 개인 저장까지 대조](../testing/integration.md#네이버-실계정에서-개인-저장까지)했다. 두 목록까지 병렬로 읽되 페이지 순서를 지킨다. 총수나 ID가 다르면 중단한다 | 실계정 취소·만료는 따로 확인한다. [격리 서버 브라우저](../operations/remote-browser-import-beta.md)는 비활성이다 |
| [공유 목록 수집](../operations/worker-runtime.md#웹-목록-수집) | [외부 응답을 대체한 DB 검사](../testing/integration.md#가져오기에서-어디까지-확인하는가)에서 중단 후 복구와 전체 순서를 대조했다 | 기본 배포에 수집 작업자가 없다. 실제 링크에서 마지막 페이지와 총수 대조가 필요하다 |
| [재가져오기](../domain/personal-library.md#다시-가져온-내용이-다르면) | PC 도구에서 신규·기존·변경·복원 후보를 확인한다. [실제 Takeout 재처리](../testing/integration.md#한국어-google-takeout-저장-대조)도 확인했다 | 네이버 재승인 표본에는 메모나 댓글이 없었다 |
| [선택 복원](../api/public-http-v1.md#웹에서-외부-목록을-승인하는-경로) | 서버가 이번 승인 계획의 제외 항목을 돌려준다 | [기존 검토 화면](../../apps/web/src/features/data-transfer-settings/import-review/ImportReview.tsx)에서는 계획별 복원과 대상 변경을 확인할 수 없다. 화면 작업은 보류한다 |

## 어떻게 내보내는가

### 네이버 저장을 시도한 사례

| 출처 | 보고한 결과 | 확인하지 못한 점 |
|---|---|---|
| [GPTers의 기존 비공개 목록 실험](https://www.gpters.org/nocode/post/113-places-featured-whenever) | 로그인한 브라우저에서 등록 장소 108개와 주소 핀 5개를 추가하고 목록을 다시 읽어 원본과 대조했다 | 단일 계정의 화면 조작 사례다. 외부 서비스용 쓰기 권한과 안정성은 입증하지 않는다 |
| [블랙와코의 새 비공개 목록 실험](https://blackwako.com/ai에게-네이버-지도-저장을-맡겨봤다-카페·디저트·베/) | 49곳을 담았다고 보고했다. 사용자 확인이 필요했고 약 한 시간이 걸렸다 | 건수 대조만으로 지점 일치를 알 수 없다 |

두 사례는 화면에서 저장할 수 있다는 근거다. 이번 범위는 조사까지다.
[자동 접근 정책](https://policy.naver.com/rules/disclaimer.html)과 [약관](https://policy.naver.com/rules/service.html)에 따라 상용 연동 허용 범위를 먼저 확인한다.
허용된다면 기존 목록과 공개 범위를 기록하고 장소 ID와 주소 핀을 나눠 대조한다. 이미 있는 곳은 건너뛴다.
불확실한 지점은 본인이 선택한다. 저장 결과가 모호하면 해당 목록을 다시 읽고 누락 여부를 확인한 뒤에만 재시도를 검토한다.

### 회원이 직접 저장하는 방법

| 목적지 | 회원이 하는 일 | 곳곳간이 판정할 수 있는 결과 |
|---|---|---|
| 원래의 네이버 공유 목록 | [공유받은 리스트 저장](https://help.naver.com/service/5637/contents/21479?lang=ko&osType=COMMONOS)을 누른다 | 원본 링크를 다시 제공할 때만 가능하다. 곳곳간에서 편집한 구성이 반영되지는 않는다 |
| 새로 만들거나 편집한 목록 | 범위가 확인된 장소 링크를 열고 [목적지를 골라 저장](https://help.naver.com/service/5637/contents/18224?lang=ko&osType=COMMONOS)한다 | 개인 저장 항목별로 열기·직접 확인·건너뛰기를 구분한다. 링크가 없으면 검색 후 본인이 지점을 고른다 |
| Google 지도 | 아래 방법으로 후보를 열고 저장 여부를 정한다 | 링크를 만들거나 열어도 계정에 저장됐다고 표시하지 않는다 |
| 공통 파일 | 본인이 작성해 반출할 수 있는 항목을 선택한다 | 기본값에서 개인 메모·별칭과 제3자 원문을 뺀다. 파일을 만들었다는 결과까지만 기록한다 |
| 카카오맵 | 장소 링크 또는 파일을 검토한다 | 즐겨찾기 쓰기와 내보내기 계약은 미확인이다 |

[네이버 지도 API](https://guide.ncloud-docs.com/docs/application-maps-overview), [지역 검색](https://api.ncloud-docs.com/docs/naver-api-hub-search-local), [저장 도움말](https://help.naver.com/service/5637/contents/8264?lang=ko&osType=COMMONOS)에서 개인 즐겨찾기의 일괄 추가·수정용 공개 API는 확인하지 못했다.
제휴 전에는 자동 쓰기를 끈다. 제휴 시에도 [실행 권한과 결과 대조](../../backend/src/modules/transfers/README.md)를 거치고 결과 불명인 요청을 재전송하지 않는다.

[회원 전용 반출](../../backend/src/modules/library/adapters/persistence/postgres-collection-transfer-reader.ts)은 목록 소유자와 현재 소속을 함께 확인한다.
[공용 ID 전용 조회](../../backend/src/modules/library/adapters/persistence/canonical-items.ts)는 기존 공개 경로에 유지한다.

## Google 지도와 파일에서 읽는 범위

```mermaid
flowchart TD
  subgraph pc["회원 PC"]
    B["시험용 Chrome · 저장됨"] -->|"✅ 로그인과 연결 허용"| G["목록별 응답 대조"]
    G -.->|"❌ 개수 불일치 · 세션 종료"| X["전송 중지"]
    G -->|"✅ 전체 확인 후 연결 해제"| A["전송 동의"]
    T["Takeout CSV · GeoJSON"] -->|"✅ 파일 검사 후 변환"| A
  end
  subgraph server[" "]
    A -->|"✅ 개인 원본 전송"| D["곳곳간 미리보기"]
    D -->|"✅ 변경 선택과 승인"| S["개인 목록 저장"]
    D -.->|"❌ 승인 거절"| R["미리보기만 유지"]
  end
```

[개인 원본 전송](../api/public-http-v1.md#회원-도구의-개인-원본-전송)은 두 경로 모두 `POST /v1/transfers/personal-imports`를 사용한다.

| 입력 | 현재 처리 | 확인할 예외 |
|---|---|---|
| [시험용 Google 지도](../../apps/member-connector/README.md#google-지도를-zip-없이-읽는-시험) | 선택한 목록의 읽기 응답에서 지점 CID·좌표·메모를 추린다. 화면의 이름과 개수를 대조한다 | 한국어 목록 버튼과 일치하는 응답만 처리한다. 별표가 0건이면 빈 목록 문구도 확인한다. 같은 이름의 목록은 구분할 수 없어 중단한다 |
| Takeout 저장 목록 | `저장됨`만 선택해 ZIP을 만든다. 이메일 다운로드에서 500이 뜨면 전송 대상을 `Google Drive에 추가`로 바꾼 뒤 Drive의 ZIP을 받는다. [Google Takeout 도움말](https://support.google.com/accounts/answer/3024190) | 압축을 푼 Saved CSV에서 장소 제목·URL과 메모·댓글을 읽는다. 빈 행과 목록 설명을 건너뛴다. 일반 웹 링크는 제외하고 건수를 알린다. 손상된 행은 전송 전에 거절한다. [Saved CSV 형식](https://developers.google.com/data-portability/schema-reference/save) |
| [별표 표시 장소](https://developers.google.com/data-portability/schema-reference/local_actions) | GeoJSON 형식을 별도 판별한다. 좌표는 경도·위도 순이다 | `[0,0]`은 미확인이다. CSV와 같은 외부 키이면 개인 장소 하나에 양쪽 소속을 유지한다 |
| 공유 목록 URL | 목록 자체의 공식 가져오기는 미확인이다 | 단일 장소 URL 변환이 목록 전체 조회 권한을 주지는 않는다 |

[PC 변환기](../../apps/member-connector/src/adapters/providers/google/takeout.ts)는 압축을 푼 UTF-8 파일을 읽는다.
전체 파일과 태그는 전송하지 않는다. 메모와 댓글은 [개인 기록](../data/personal-places.md#어디까지-저장하는가)으로만 쓴다.
목록 키는 확장자를 뺀 파일명이다. 다른 계정이나 같은 이름의 목록은 처음부터 고유한 이름을 정해 계속 사용한다.
장소는 Google Place ID, CID, 정리한 지도 링크 순으로 구분한다. 링크가 없는 좌표 핀은 별도 키를 쓴다.
단축 링크를 서버에서 따라가지 않는다. 서로 다른 형식의 링크가 같은 지점을 가리키는지는 보장할 수 없다.

[지도 수집](../../apps/member-connector/src/adapters/providers/google/maps-capture.ts)은 제공자의 목록 식별자를 해시해 전송한다. 식별자가 없는 빈 기본 목록은 종류별로 구분한다.
비어 있던 목록에 식별자가 생기거나 파일과 지도를 번갈아 쓰면 새 목록으로 보일 수 있다. 서로 다른 계정이나 출처의 목록을 이름만으로 합치지 않는다.
[실계정 관찰과 자동화 시험의 범위](../testing/integration.md#google-지도-게스트-창에서-zip-없이-가져오기)를 구분한다.

### Google 지도로 보낼 때

- 이미 사용할 수 있는 Google Place ID가 있으면 [Maps URLs](https://developers.google.com/maps/documentation/urls/get-started)의 `map_action=shortlist`로 최대 20개씩 연다. 인코딩한 URL은 2,048자 안에서 나눈다.
- 사용자가 선택한 단일 장소 URL이나 구체적인 이름·주소는 [Resolution API](https://developers.google.com/maps/ai/maps-experience-agent-tools/resolution-api)로 최대 20건씩 대조할 수 있다. 결제 계정·용도·전송 동의를 확인하고, 성공한 장소에 대해 반환된 `saveToMapsUrl`을 그대로 쓴다. 미해결 항목은 따로 남긴다.
- [Google 내보내기](../../backend/src/modules/transfers/application/google-maps.ts)는 ID가 21개면 20개와 1개로 나눈다. 하나의 목록으로 자동 병합하지 않는다.
- 개별 확인 대상은 `needsReview`로 표시한다. [PC 명령](../../apps/member-connector/README.md#google-파일-가져오기와-내보내기)으로 CSV를 2천 행씩 받는다. 좌표 핀에는 위도·경도 열을 채우고, 이름은 기본값에서 비운다.
- [My Maps에서 CSV를 가져올 때](https://support.google.com/mymaps/answer/3024836)는 좌표가 있는 행에서 `Latitude`와 `Longitude`를 선택한다. 좌표가 빈 행의 장소는 묶음 링크나 CSV의 지도 링크에서 확인한다. 동의해 포함한 장소명을 위치 열로 쓰면 동명 지점을 확인한다.

## 어디까지 보존할 수 있는가

| 자료 | 확인한 항목 | 한계 |
|---|---|---|
| 네이버 공유 응답 | 목록 이름·순서, 장소 ID·이름, 주소·분류·좌표 | 메모와 URL도 관찰했으나 [공유 목록 변환기](../../backend/src/modules/providers/adapters/naver/shared-list-pages.ts)는 이를 전달하지 않는다. [개인 장소](../../backend/src/modules/library/adapters/persistence/personal-places/import.ts)에는 첫 표시명 최대 200자와 출처 ID를 쓴다 |
| Google Data Portability | 목록 제목·설명, 항목 제목·메모·URL, 태그·댓글 | 조사 당시 한국은 지원 지역에서 확인되지 않았다. 실제 Takeout의 ID·좌표와 필드는 표본 검증이 필요하다 |
| 카카오 공유 | 공개 목록명과 장소 표시 | ID·좌표·메모의 재사용 범위를 확정할 수 없다 |

[네이버 자동화 기준](https://policy.naver.com/rules/disclaimer.html)과 [Google Maps Platform 약관](https://cloud.google.com/maps-platform/terms)은 획득 경로별로 검토한다.
개인 파일, 공식 API 응답, 공개 링크의 저장·표시·재배포 범위를 서로 대체하지 않는다. [메뉴 검색 자료](menu-search.md)도 별도 허용 근거가 필요하다.

## NAVER 확인 근거

NAVER 공식 도움말은 목록에 비공개·일부 공개·전체 공개가 있고 일부 공개 이상은 링크로 공유할 수
있다고 설명한다. [목록 공개 범위](https://help.naver.com/service/5637/contents/21478),
[리스트 공유·저장](https://help.naver.com/service/5637/contents/21479?lang=ko&osType=COMMONOS)

2026-09-05에 허용된 단축 링크 하나로 공유 목록의 마지막 페이지까지 HTTP 200과 JSON 응답을 확인했다.
같은 환경에서 비공개 목록에는 로그인이 필요했다. 당시 확인은 해당 링크에 한정된다.

[링크 검사](../../backend/src/modules/providers/adapters/naver/shared-list-http-policy.ts)는 허용한 호스트와 경로만 따라가고 사설망·루프백·링크 로컬 주소 등을 차단한다.
[수집기](../../backend/src/modules/providers/adapters/naver/shared-list-pages.ts)는 응답 형식과 크기, 페이지와 시간 한도를 검사한다.

[네이버 로그인](https://developers.naver.com/docs/login/api/api.md)과 [공개 API 목록](https://developers.naver.com/docs/common/openapiguide/apilist.md)에서 지도 저장 목록 권한은 확인되지 않았다.

## Google 확인 근거

2026-12-25에 확인한 [Google 데이터 이전 지원 지역](https://support.google.com/accounts/answer/14452558?hl=en)에 한국은 포함되지 않았다.
계정 연동을 검토할 때는 [저장 목록과 별표 장소 권한](https://developers.google.com/data-portability/user-guide/scopes?hl=en), 개발자 확인과 제한된 권한 심사를 따로 확인한다.

[My Maps 파일 가져오기](https://support.google.com/mymaps/answer/3024836?hl=ko)는 CSV·KML·KMZ 등을 지원하며 한 파일을 2,000행 이내로 준비한다.
[지도 내보내기](https://support.google.com/mymaps/answer/3109452?co=GENIE.Platform%3DDesktop&hl=en)도 가능하다. 개인 지도에 올린 자료는 Google 지도의 저장 목록과 구분한다.

## Kakao 확인 근거

Kakao의 공식 Kakao Login·Kakao Local 문서에서 개인 즐겨찾기 목록 scope는 확인되지 않았다.
[Kakao Login REST API](https://developers.kakao.com/docs/ko/kakaologin/rest-api),
[KakaoMap REST API](https://developers.kakao.com/docs/ko/kakaomap/rest-api)
KakaoMap 공식 블로그에는 폴더 공유 기능이 소개돼 있다.
[즐겨찾기 폴더 공유](https://kakaomap.tistory.com/171?category=197647),
[공유 기능 업데이트](https://kakaomap.tistory.com/320)

2026-09-05 공개 UI는 열렸지만 추정한 내부 JSON 요청은 거부됐다. 승인된 endpoint·schema·pagination을
실제로 확인하기 전까지 공유 링크 수집은 `unavailable`이다.

## 제품 및 데이터 경계

- 화면을 재개하면 링크별 목록·항목 수와 실패 이유를 보여 주고 승인받는다. 링크를 제출해도 소유자 인증으로 표시하지 않는다.
- 공유 응답의 프로필과 메모는 개인 정보일 수 있다. 필요한 원본만 짧게 암호화해 보관하고 로그·추적·오류에는 남기지 않는다. 허용 필드 밖의 값은 버린다.
- 파일은 실제 형식과 크기를 검사하고 압축 폭탄·경로 이탈·수식 실행 위험을 차단한다. 원본과 변환한 자료의 보존 기간과 삭제 시점을 사전에 고지한다.
- 회원 제출 메모·댓글은 출처별로 구분한다. 공용 사실이나 메뉴 판매 근거로 사용하지 않는다.
- 자동 검사는 `source-only` 범위다. 실제 외부 연동은 승인된 계정·목록에서 인증, 전체 페이지, 형식 변경과 제한, 세션 폐기를 확인한 후 판정한다.
