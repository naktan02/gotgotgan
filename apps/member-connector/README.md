# 회원 장소 가져오기 도구

## 회원 PC에서 한 번 가져오기

`source-only` · 네이버는 임시 Chrome을 연다. Google은 파일이나 [별도 시험용 Chrome](#google-지도를-zip-없이-읽는-시험)을 쓴다. 두 경로 모두 확장 프로그램은 필요 없다.
일반 웹에서 연 다른 사이트의 팝업은 [동일 출처 정책](https://developer.mozilla.org/ko/docs/Web/Security/Defenses/Same-origin_policy)의 적용을 받는다.

1. 실제 사용 전 제공자 허용 범위를 확인한다. [DB와 저장 작업자](../../docs/operations/worker-runtime.md#승인한-항목-저장)를 준비한다.
2. `PLACE_MEMBER_API_ORIGIN`에 신뢰하는 곳곳간 백엔드 원점만 지정한다. HTTPS 또는 개발용 로컬 주소를 사용한다.
   `PLACE_MEMBER_ACCESS_TOKEN_FILE`에는 저장소 밖의 본인 전용 파일 절대 경로를 지정한다. 내용은 해당 회원의 유효한 곳곳간 Bearer 토큰 값이다.
   네이버 비밀번호나 쿠키를 입력하지 않는다.
3. 저장소 루트에서 `npm run build:contracts` 후 `npm run import:naver --workspace @place/member-connector`를 실행한다.
   임시 Chrome에서 5분 안에 네이버에 직접 로그인한다. 실패·취소 시 창을 닫고 처음부터 다시 시작한다.
4. 브라우저가 닫힌 뒤 대상 서버와 목록 수를 보고 전송을 선택한다. 이름·주소·분류·좌표와 목록·장소 식별자를 보낸다.
   개인 메모와 댓글도 보낸다. 방문 시각과 로그인 정보는 제외한다. 두 번째 질문은 개인 저장 승인이다. 거절하면 미리보기 원본만 남는다.
5. 접수된 계획별로 [저장 결과](../../docs/api/public-http-v1.md#웹에서-외부-목록을-승인하는-경로)를 확인한다.
   여러 계획 중 일부만 승인된 경우 이미 접수된 계획부터 확인한다. 접수는 저장 완료를 뜻하지 않는다.

기존 `collect:naver`는 전용 프로필의 합계만 보여 주는 진단 명령이다.
로그인·수집·관찰은 [같은 Chrome 설정](src/adapters/browser/member-chrome.ts)으로 샌드박스를 켠다. 시작에 실패해도 샌드박스를 끄고 재시도하지 않는다.

## 다시 가져올 때 변경 선택

같은 원본을 다시 가져오면 [달라진 내용](../../docs/domain/personal-library.md#다시-가져온-내용이-다르면)만 번호로 보여 준다.
개인 메모가 표시되므로 본인의 대화형 터미널에서 확인한다.

| 입력 | 최종 승인 시 적용 |
|---|---|
| `1,3-5` | 1·3·4·5번만 덮어쓰고 나머지는 무시한다 |
| `all` | 삭제 후보도 포함해 모두 덮어쓴다 |
| `none` | 바뀐 내용은 모두 무시한다. 새 장소는 계속 저장할 수 있다 |
| `q` | 모든 묶음의 승인을 취소한다. 전송한 미리보기는 남는다 |

마지막에 신규·기존·변경·복원 후보 수와 반영할 변경 건수를 확인한다.
복원 후보는 제외 상태로 남는다. [복원 규칙](../../docs/domain/personal-library.md#다시-가져올-때-누가-복원을-결정하는가)을 확인한다.

## Google 지도를 ZIP 없이 읽는 시험

`integration-gated` · [Chrome의 원격 디버깅 허용](https://developer.chrome.com/docs/devtools/agents/get-started/configuration/)은 브라우저 전체에 적용된다.
다른 계정·탭이 없는 별도 시험 환경에서만 진행한다. 일상용 Chrome, 같은 브라우저의 새 창이나 게스트 창은 사용하지 않는다.

1. 위의 곳곳간 회원 인증과 서버 설정을 준비한다. 별도 환경의 일반 Chrome에서 Google 지도에 직접 로그인한 뒤 한국어 **저장됨**에서 빈 목록을 포함해 전체 목록 수를 센다.
2. Chrome 144 이상에서 `chrome://inspect/#remote-debugging`의 원격 디버깅을 직접 허용한다. 설정 탭을 닫고 `https://www.google.com/maps`의 저장 목록 화면만 남긴다.
3. `PLACE_GOOGLE_TEST_ACTIVE_PORT_FILE`에 해당 시험 환경의 Chrome 사용자 데이터 폴더에 생성된 `DevToolsActivePort` 파일 절대 경로를 지정한다. 이 파일을 복사하거나 내용을 보내지 않는다.
4. 저장소 루트에서 `npm run import:google-maps --workspace @place/member-connector -- <전체목록수>`를 실행한다. Chrome에서 이번 연결 요청만 직접 승인한다.
5. 도구가 목록을 하나씩 열고 처음과 끝의 건수를 대조한다. 연결이 끝나면 전송 대상과 건수를 확인한다. 미리보기 전송과 저장 승인은 따로 선택한다.
6. 성공·실패·취소 후 원격 디버깅을 끄고 시험 계정에서 로그아웃한다. 도구는 Chrome을 종료하지 않는다.

| 중단 상황 | 확인할 조건 |
|---|---|
| 추가 탭 또는 로그인 만료 | 도구가 연결을 끊는다. 로그인과 본인 확인을 마친 후 저장 목록부터 다시 시작한다 |
| 목록 이름 중복, 개수 불일치, 응답 해석 실패 | 부분 결과를 보내지 않는다. 전체 목록과 표시 언어를 확인한다. 진단을 위해 쿠키나 원본 응답을 보내지 않는다 |
| 취소 | Ctrl+C로 중단한다. 이미 접수한 미리보기나 승인 작업은 [서버에서 확인](../../docs/api/public-http-v1.md#웹에서-외부-목록을-승인하는-경로)한다 |

## Google 파일 가져오기와 내보내기

위와 같은 곳곳간 회원 인증 파일과 서버 설정을 사용한다. [파일 형식과 지점 대조](../../docs/integrations/saved-place-web-import-feasibility.md#google-지도와-파일에서-읽는-범위)를 먼저 확인한다.

| 명령 | 준비할 값과 결과 |
|---|---|
| `npm run import:google --workspace @place/member-connector -- <CSV경로> <GeoJSON경로>` | Takeout 압축을 풀고 필요한 파일을 한 개 이상 절대 경로로 지정한다. 목록명은 확장자를 제외한 파일명이다. 파일 합계는 32 MiB까지다. 메모·댓글도 승인하면 개인 기록에 남는다 |
| `npm run export:google --workspace @place/member-connector -- <목록ID> <새폴더>` | 저장소 밖에 새로 만들 절대 경로를 쓴다. `maps-links.json`에 묶음 링크와 개별 확인할 ID를 기록한다. CSV의 좌표 핀은 [위도·경도 열](../../docs/integrations/saved-place-web-import-feasibility.md#google-지도로-보낼-때)로 옮긴다 |
| 내보내기 끝에 `--include-names` 추가 | 표시명을 CSV와 장소 검색 링크에 포함한다. 동명 장소는 확인해야 한다 |
| 내보내기 끝에 `--include-locations` 추가 | Google 원본 링크나 ID가 없는 장소도 좌표로 찾는다. 이름 포함 여부는 따로 선택한다. Google 원본 핀은 이 옵션과 무관하게 좌표로 내보낸다 |

명령은 Google 지도에 쓰지 않는다. 개인 자료가 담긴 파일은 공유 폴더에 두지 않는다.
[실계정 검증 결과](../../docs/testing/integration.md#한국어-google-takeout-저장-대조)에서 한국어 Takeout과 지도에 직접 저장한 범위를 확인한다.

## 현재 가능한 것

- NAVER 저장 목록 응답 형식 확인
- 목록과 장소 수집 규칙 시험
- Chrome 계열 Extension 빌드 시험
- 전용 브라우저 프로필을 이용한 로그인·수집 시험
- 수집 결과를 일정한 snapshot 형식으로 만드는 코드
- 가져오기와 내보내기 흐름의 기본 코드

아직 실제 제품 기능으로 완료되지 않은 것:

- 신뢰할 수 있는 계정 식별
- 운영용 Connector 주소
- 외부 서비스에 실제로 다시 쓰는 기능
- 일반 사용자용 설치·업데이트 흐름

지원되지 않는 기능을 자동으로 다른 방식으로 우회하지 않는다.

## 폴더 구성

```text
src/
  application/   수집·snapshot·전달·내보내기 흐름
  adapters/      브라우저, NAVER, 곳곳간 연결 코드
  acquisition/   Playwright 기반 진단 수집
  observation/   값은 버리고 구조만 보는 진단
  entrypoints/   실행 명령과 조립 코드
```

외부 서비스별 URL, 응답 형식과 페이지 이동은
각 서비스 연결 코드 안에서만 관리한다.

## Desktop 진단

실제 로그인 상태를 확인할 때는 전용 Electron 창을 사용할 수 있다.
사용자의 평소 브라우저 프로필을 재사용하지 않는다.

```powershell
npm run desktop:naver --workspace @place/member-connector
```

로그인, 2차 인증, 보안 확인은 사용자가 직접 처리한다.
로그인 정보를 우회하거나 자동 입력하지 않는다.

현재 Desktop 흐름은 목록과 장소 수만 확인한다.
개인 장소 내용이나 로그인 정보는 화면과 일반 로그에 내보내지 않는다.

Desktop 코드 검사:

```powershell
npm run check:desktop --workspace @place/member-connector
```

## Extension 빌드

Chromium과 Firefox용 Extension을 만들 수 있다.
필요한 외부 주소는 빌드 설정으로 넣는다.

```powershell
npm run check:extension --workspace @place/member-connector
```

실제 Chrome, Edge, Whale, Firefox 설치와 로그인 상태는 별도 확인이 필요하다.

## Playwright 진단

Playwright 기반 로그인·관찰·수집 명령도 남아 있다.
이 경로는 제품 기본 흐름이 아니라 문제 확인과 회귀 시험용이다.

전용 프로필과 보고서 폴더는 저장소 밖에 둔다.
외부 서비스 주소도 로컬 설정으로 넣는다.

## 안전 규칙

- 평소 사용하는 Chrome 프로필을 자동화에 사용하지 않는다.
- 비밀번호, cookie, token과 원본 응답을 Git에 저장하지 않는다.
- 개인 데이터가 들어간 보고서는 저장소 밖에 둔다.
- 요청 시간, 응답 크기, 요청 수에는 상한을 둔다.
- 계정이 누구인지 확실하지 않으면 수집이나 전송을 진행하지 않는다.
- 외부 서비스에 값을 쓴 결과가 불확실하면 자동으로 다시 실행하지 않는다.
- 실제로 지원하지 않는 서비스를 다른 서비스처럼 처리하지 않는다.

## 검증

전체 Connector 검사는 다음 명령으로 실행한다.

```powershell
npm run check:member-connector
```

제품의 현재 가져오기 방향은
[웹 일회성 가져오기 결정](../../docs/adr/0025-web-one-shot-saved-place-imports.md)을 따른다.
