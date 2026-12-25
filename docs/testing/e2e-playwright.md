# Playwright E2E 안내

곳곳간 Web은 저장소가 고정한 Playwright와 Browser 버전을 사용한다.
Desktop과 Mobile 화면을 모두 확인한다.

과거 Stage별 Test 개수와 Screenshot 이력은 Git과 Test 결과가 정본이다.
이 문서에는 현재 지켜야 할 E2E 기준만 남긴다.

## 기본 실행 원칙

테스트 주소는 `PLACE_WEB_E2E_BASE_URL`로 넣는다.

E2E가 확인하는 것:

- 실제 Web Route
- Browser 상태 변화
- Loading / Empty / Error / Recovery
- Desktop / Mobile Layout
- Keyboard와 Focus
- Browser에 민감정보가 나오지 않는지

Fixture 성공을 실제 Provider, Identity, Gateway와 지도 서비스의 운영 연결 성공으로 해석하지 않는다.

## Linux 자동 검사

Linux 전체 CI는 [검사 진입점](../../ci/check.py)이 소유하는 격리 작업 공간에서 먼저 두 운영 빌드를
검증한 다음, [E2E 실행기](../../scripts/run-e2e.mjs)가 사용이 끝난 `.next` 출력만 정리하고 개발 서버를
시작한다. 개발 전용 미리보기까지 검사하므로 운영 서버로 대체하지 않는다. 이 정리는 CI 소유 표시가
있는 작업 공간에만 적용하며 일반 개발 실행은 기존 빌드를 보존한다. 시험 Web 서버가 조기 종료되면
브라우저 검사도 실패로 중단하고 종료 코드·신호를 기록한다.

고정 Next 16.3의 Webpack은 [instrumentation](../../apps/web/src/instrumentation.ts)의 조기 반환 뒤에
남은 Node 전용 import도 Edge 번들로 탐색했다. 명시적인 Node 런타임 조건문 안에 import를 두어
DB 모듈이 Edge로 들어가지 않게 한다. [Next의 런타임별 import 안내](https://nextjs.org/docs/app/guides/instrumentation)도
이 조건문 형태를 사용한다. E2E 시작 시 실제 서버의 상태 확인이 이 컴파일 경계를 검증한다.

## Screenshot 기준

Windows 기준 이미지는 Windows Chromium에서 만든다.
Linux 기준 이미지는 고정된 Linux Chromium 환경에서 따로 만든다.

다른 OS Screenshot을 복사해 이름만 바꾸지 않는다.

기준 이미지를 갱신할 때 먼저 실제 화면을 검토한다.
그 뒤 `--update-snapshots` 없이 다시 실행해 같은 결과가 나오는지 확인한다.

주요 화면 크기:

- 1440 × 900
- 1280 × 800
- 390 × 844
- 360 × 800

모든 화면에 모든 크기를 강제하기보다
해당 기능의 Desktop/Mobile 동작을 확인할 수 있는 대표 크기를 사용한다.

## 현재 Shell 기준

Desktop:

- 왼쪽 고정 Navigation
- 지도와 작업 Panel
- 필요한 곳의 내부 Scroll

Mobile:

- 하단 Navigation
- Drawer / Sheet
- 지도와 목록을 작은 폭에 억지로 동시에 압축하지 않음

공통 Header에 기능별 검색창을 무조건 넣지 않는다.
검색과 Filter는 해당 작업 Panel이 관리한다.

## Linux에서 Windows 개발 서버를 볼 때

Windows 개발 서버를 Container/Linux Browser에서 직접 열면
개발용 Script와 Secure Context가 다르게 동작할 수 있다.

제품 보안 설정을 완화해서 해결하지 않는다.
필요하면 Test Container 안에서 loopback proxy를 사용해
Browser가 `127.0.0.1` Origin으로 보게 한다.

개발 서버 HMR을 쓰는 경우 Proxy는 HTTP뿐 아니라 WebSocket upgrade도 전달해야 한다.

확인할 것:

- HTML 200
- JS chunk 로드
- WebSocket upgrade
- 필요한 Secure Context
- hydration 완료

Production standalone 검증에는 HMR 연결이 필요하지 않다.

## 로그인과 Membership

Source-only 상태에서는 인증 Runtime이 꺼졌을 때 안전하게 거절되는지 확인한다.

실제 Identity/Gateway 연결이 준비된 뒤에는 별도 E2E에서 확인한다.

- 로그인 성공
- callback
- Session refresh / expiry
- 재사용된 transaction 거절
- Membership 없음
- 정지된 Membership
- 안전한 Provider 오류
- Browser에 token과 내부 endpoint가 없는지

Unit Test의 fake token 성공을 실제 OIDC 성공으로 보지 않는다.

## 홈 Search

Search E2E에서 확인할 것:

- debounce
- 이전 요청 취소
- 목록과 Marker 선택 동기화
- `이 지역 검색` 같은 명시적 bounds 검색
- Taxonomy Filter
- Cursor pagination
- Mobile 목록/지도 전환
- partial / loading / empty / error / retry
- 개인 정보 비노출

Provider 결과가 섞이면 다음도 확인한다.

- 외부 결과를 Canonical Place처럼 표시하지 않음
- Provider 출처 표시
- 선택하기 전에는 상세 요청하지 않음
- Provider Rating과 개인 Rating 구분
- 사진 출처 표시
- Browser에 Provider credential이 없음

실제 Provider 호출은 기본 E2E와 Screenshot Test에서 사용하지 않는다.
Opt-in live smoke로 따로 둔다.

## Suggestion

입력 중 Suggestion과 제출 검색을 구분한다.

확인할 것:

- 빠른 입력에서 오래된 요청 취소
- 같은 이름의 다른 지역 후보 구분
- Keyboard 이동과 선택
- 일부 Provider 장애
- 후보 없음 뒤 전체 검색 fallback
- 반복 선택 기록

Suggestion Browser payload에 API key, Cookie, Profile과 Membership 내부 정보가 들어가면 안 된다.

## Library

Library E2E는 Collection-first 동작을 확인한다.

- Collection 목록과 검색
- Collection 생성·이름 변경·삭제
- Place 추가·이동·제거
- Tag 생성·이름 변경·삭제
- Personal Rating
- 목록과 지도
- Marker 선택과 같은 상세 상태
- Mobile에서 목록/지도/상세 전환
- 목록으로 돌아왔을 때 Focus 복원

응답을 잃은 멱등 Command는 같은 ID와 같은 payload로 재시도한다.

Revision conflict에서는 사용자 변경을 자동으로 다시 적용하지 않는다.
최신 상태를 읽고 선택하게 한다.

## 가져온 Place와 Import

Provider Import E2E에서 확인할 것:

```mermaid
sequenceDiagram
  participant B as 시험 브라우저
  participant S as 시험 서버
  B->>S: 출처 상태와 권한 확인
  B->>S: 시험용 스냅샷 제출
  S-->>B: 가져오기 진행 상태
  alt 검토 완료
    B->>S: 저장 승인
    S-->>B: 개인 목록 반영
  else 취소
    S-->>B: 중단 상태 확인
  end
```

다음 상태를 구분한다.

- 진행 중
- 일부 완료
- 취소
- 재개
- 상세정보 대기
- 사용자 검토 필요
- 완료

Provider 상세정보가 아직 `pending`이어도
이미 저장한 개인 상태와 Visit/Note 기능을 일반 오류로 바꾸지 않는다.

실제 Extension 설치와 Provider 로그인 성공은 별도 live gate다.
가짜 Extension E2E가 실제 Chrome/Edge/Whale 지원을 증명하지 않는다.

## Visit

같은 Place를 여러 번 방문하면 서로 다른 occurrence가 생겨야 한다.

첫 요청 응답을 잃은 경우 새 Visit ID를 만들지 않고 같은 요청을 재사용한다.

Browser Request에 내부 Evidence와 Membership ID를 직접 넣지 않는다.

## Writing

Note/Entry E2E에서 확인한다.

- 목록
- 생성
- 수정
- 저장하지 않은 변경 상태
- 응답 유실 뒤 같은 Command 재사용
- Revision conflict에서 Draft 보존
- 명시적인 최신 내용 교체

Browser가 내부 Authority와 Member ID를 직접 보내지 않는다.

## 공개 Collection

공개 화면에는 허용된 정보만 보여야 한다.

확인할 것:

- private / unlisted / public 전환
- 공유 링크 생성과 해제
- Place 순서
- 공개 Place 상세
- Pagination
- 지도 Marker
- 공개 Collection 복사

나오면 안 되는 정보:

- Personal Rating
- Tag
- Visit
- private Writing
- Membership ID

목록 첫 Page에 없는 Place도
지도 Projection에 포함돼 있다면 Marker와 전체 count가 유지되는지 확인한다.

## Public Profile

공개 Profile E2E에서 확인할 것:

- Profile 생성
- Handle 고정
- 공개 Collection만 표시
- Pagination
- unlisted/private 정보 비노출
- robots/noindex 정책
- 익명 Request에 Authorization Header가 붙지 않음

Notice와 Appeal E2E에서는
응답 유실 뒤 같은 ID와 payload로 재시도하는지 확인한다.

Browser가 role, operator ID와 자유 형식 내부 사유를 보내지 않는다.

Moderator 운영 Queue는 일반 사용자 E2E와 분리한다.

## 공개 Place 상세

공개 Place 상세은 로그인 없이 읽는 별도 경계다.

확인할 것:

- 선택 전 상세 요청 없음
- 선택 뒤 필요한 정보만 조회
- Personal Library 정보 없음
- Backend가 실수로 `personalState`를 포함하면 Web에서 거절

로그인 사용자 상세와 공개 상세을 같은 Response로 섞지 않는다.

## E2E Fixture 원칙

Fixture는 실제 계약을 따라야 한다.
하지만 Fixture 자체가 운영 연결을 증명하지 않는다.

하지 않는 것:

- 실제 Provider credential 사용
- 실제 개인 계정 데이터 사용
- 운영 DB 공유
- 테스트를 위해 Browser 권한 우회
- Screenshot만 보고 기능 성공 판단

실제 Provider, OIDC, 지도와 Extension은 별도 opt-in 검증으로 둔다.

## 실패 Artifact

CI가 실패하면 필요한 범위에서 다음을 보존할 수 있다.

- Playwright report
- Screenshot
- diff image
- Trace

Token, Cookie, 원본 Provider payload와 개인 데이터가 Artifact에 들어가지 않는지 확인한다.

## 완료 판단

새 사용자 기능은 최소한 다음 상태 중 실제로 생기는 것을 검증한다.

- success
- loading
- empty
- denial
- error
- retry / recovery

UI Screenshot, DOM 동작, 권한 Test와 Backend 계약이 함께 맞아야 한다.
Test 개수 자체를 완료 기준으로 사용하지 않는다.
