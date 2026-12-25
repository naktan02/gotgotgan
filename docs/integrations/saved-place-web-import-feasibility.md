# 저장 장소 웹 가져오기 가능성

## 어떤 경로부터 지원하는가

2026-09-05 조사와 후속 점검을 구분한다. 로그인한 환경에서 네이버 저장 목록을 읽은 사례가 있다.
같은 브라우저의 다른 웹사이트가 네이버 쿠키를 읽거나 서버가 그 세션을 가져갈 수 있다는 뜻은 아니다.

| 출처와 경로 | 확인한 범위 | 제품 판단 |
|---|---|---|
| 네이버 공유 링크 | 일부 공개 이상인 특정 목록에서 비로그인 조회와 다음 페이지 확인 | 여러 링크를 미리 보고 승인하는 일회성 경로. 비공식 응답 형식 변경·차단에 대비한다 |
| 네이버 로그인 | 로그인한 환경의 목록·장소 수집 성공 사례. [개인 저장 당시 기록](../operations/import-catalog-gap.md)은 별도다 | 계정 전체는 [격리 브라우저 실험](../operations/remote-browser-import-beta.md)으로 분리한다. 재로그인과 별도 허용이 필요하다 |
| Google 지도 | Takeout에서 사용자가 파일을 내려받을 수 있다 | 파일 미리보기와 선택 저장이 첫 후보이며 미구현이다. 한국에서 계정 연동을 전제하지 않는다 |
| 카카오맵 | 폴더 공유 화면 확인 | 구조화된 목록과 개인 즐겨찾기 읽기 범위를 확인할 때까지 비활성화한다 |

[저장 서버](../domain/ingestion-and-resolution.md)는 수집이 끝난 네이버 목록을 승인한 뒤 개인 보관함으로 보낸다.
[연결 검사](../../backend/tests/integration/transfer-operations/naver-personal-import.test.mjs)는 합성 원본과 실제 DB를 쓴다. 로그인이나 공유 링크 실계정 검증과 화면 연결은 별도다.

## 어떻게 내보내는가

| 목적지 | 먼저 제공할 방법 | 제한 |
|---|---|---|
| 공통 | 본인이 작성했고 반출할 수 있는 필드만 파일로 제공하는 방안 | 원문 재배포 권리와 개인 메모 포함 여부를 별도로 확인한다 |
| 네이버 지도 | 기존 장소 링크를 열고 사용자가 직접 저장하는 방안 | 개인 목록 일괄 쓰기 API는 미확인이다. [공유 목록 저장](https://help.naver.com/service/5637/contents/21479?lang=ko&osType=COMMONOS)과 구분한다 |
| Google 지도 | [Maps URLs](https://developers.google.com/maps/documentation/urls/get-started?hl=ko)의 `map_action=shortlist` 후보를 검토한다 | 허용된 Place ID 최대 20개를 연다. 사용자 저장과 기존 목록 쓰기 성공을 가정하지 않는다 |
| 카카오맵 | 장소 링크 또는 파일을 검토한다 | 즐겨찾기 쓰기와 내보내기 계약은 미확인이다 |

자동 쓰기는 제공하지 않는다. [전송 모듈](../../backend/src/modules/transfers/README.md)의 계획 승인·실행 기록과 외부 서비스의 실제 저장은 따로 확인한다.

## 어디까지 보존할 수 있는가

| 자료 | 확인한 항목 | 한계 |
|---|---|---|
| 네이버 공유 응답 | 목록 이름·순서, 장소 ID·이름, 주소·분류·좌표 | 메모와 URL도 관찰했으나 기존 v1 변환기는 항목 메모·URL과 목록 메모를 버린다 |
| Google Data Portability | 목록 제목·설명, 항목 제목·메모·URL, 태그·댓글 | 조사 당시 한국은 지원 지역에서 확인되지 않았다. 실제 Takeout의 ID·좌표와 필드는 표본 검증이 필요하다 |
| 카카오 공유 | 공개 목록명과 장소 표시 | ID·좌표·메모의 재사용 범위를 확정할 수 없다 |

[네이버 이용 조건](https://policy.naver.com/rules/disclaimer.html)과 [Google Maps Platform 약관](https://cloud.google.com/maps-platform/terms)은 획득 경로별로 검토한다.
개인 파일, 공식 API 응답, 공개 링크의 저장·표시·재배포 범위를 서로 대체하지 않는다.

## NAVER 확인 근거

NAVER 공식 도움말은 목록에 비공개·일부 공개·전체 공개가 있고 일부 공개 이상은 링크로 공유할 수
있다고 설명한다. [목록 공개 범위](https://help.naver.com/service/5637/contents/21478),
[리스트 공유·저장](https://help.naver.com/service/5637/contents/21479?lang=ko&osType=COMMONOS)

2026-09-05 허용된 비로그인 서버 probe에서 사용자가 허용한 예시 단축 링크는 공유 폴더로
redirect됐고, 해당 공유 식별자의 bookmark endpoint는 HTTP 200 JSON과 마지막 page까지의 pagination을
반환했다. 같은 환경에서 비공개 account folder endpoint는 로그인 필요 응답이었다. 이는 **이 링크로
공개된 특정 목록**의 현재 실관찰 근거이지, 문서화된 외부 API·계정 전체 접근·지속 호환성의 증거가
아니다. URL 수신은 redirect 횟수, exact host/path, DNS 재확인, private·loopback·link-local·metadata
주소 차단, timeout, 응답 크기, content type, item/page 상한을 적용해야 한다.

NAVER Login은 프로필 회원정보 API이며 지도 저장목록 scope를 문서화하지 않는다.
[NAVER 로그인 API](https://developers.naver.com/docs/login/api/api.md),
[NAVER 공개 API 목록](https://developers.naver.com/docs/common/openapiguide/apilist.md)

## Google 확인 근거

Google Maps 도움말은 Saved places를 Google Takeout으로 내보내는 절차를 안내한다.
[Google Maps 데이터 다운로드](https://support.google.com/maps/answer/7280933?hl=en-AU)
Google Data Portability는 Saved collections scope와 export schema를 문서화하지만, 지역 가용성과
개발자 verification·restricted scope 심사를 통과해야 한다.
[Data Portability scopes](https://developers.google.com/data-portability/user-guide/scopes?hl=en),
[Saved schema](https://developers.google.com/data-portability/schema-reference/save),
[지역 가용성](https://support.google.com/accounts/answer/14452558?hl=en)

My Maps는 CSV·KML·KMZ의 import/export를 지원하지만 Google Maps Saved Lists와 다른 데이터 모델이다.
[My Maps 가져오기](https://support.google.com/mymaps/answer/3024836?co=GENIE.Platform%3DDesktop&hl=en-GB),
[My Maps 내보내기](https://support.google.com/mymaps/answer/3109452?co=GENIE.Platform%3DDesktop&hl=en)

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

- 기본 UI는 NAVER 공유 링크를 여러 개 붙여넣고 링크별 발견 목록·항목 수와 실패 이유를 확인한 뒤
  가져올 항목을 검토·승인한다. 링크 소유자나 Provider 계정 소유를 인증했다고 표시하지 않는다.
- 공유 응답의 profile 설명과 목록·item 메모에는 개인정보가 있을 수 있다. raw response는 처리에 필요한
  짧은 기간만 암호화 보관하고, 로그·trace·오류에는 넣지 않는다. 계약에 allowlist되지 않은 필드는
  버린다.
- 파일 입력은 확장자보다 magic/content를 확인하고 압축폭탄·CSV formula·경로 traversal·대형 파일을
  거부한다. 원본 보존 기간과 삭제 시점, 파생 snapshot 보존을 업로드 전에 고지한다.
- Provider 메모는 별도 provenance 필드다. 개인 Note로 자동 변환하거나 장소 유형·세부 음식 분류·Tag와
  섞지 않는다.
- fixture·unit·synthetic 브라우저 테스트는 source-only 구현 성공이다. 실제 외부 성공은 승인된 live
  계정/공유본에서 인증, pagination, schema, drift, 제한, session 폐기까지 증거가 남았을 때만 보고한다.
