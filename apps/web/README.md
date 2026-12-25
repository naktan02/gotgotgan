# 곳곳간 Web

곳곳간의 사용자용 Next.js 앱이다.
Route 파일은 얇게 유지하고 실제 화면과 기능은 `DESIGN.md`와 저장소 구조 규칙에 따라 나눈다.

## 로그인

로그인 처리는 서버 쪽 BFF가 맡는다.

- OIDC Authorization Code + PKCE 사용
- token은 브라우저 JavaScript에 직접 노출하지 않음
- 브라우저에는 안전한 Session Cookie만 사용
- 로그인 transaction과 Session은 서버 DB에 저장
- client secret과 encryption key는 보호 파일로 주입

일부 인증 설정만 있으면 시작하지 않는다.
운영 설정이 꺼져 있으면 로그인 Route도 안전하게 비활성 상태로 둔다.

## Membership

Web은 로그인 결과를 이용해 현재 사용자의 곳곳간 Membership을 조회하고 필요한 동의 절차를 실행한다.

Membership 권한은 Backend가 판단한다.
Web이 role과 Product Tier를 임의로 만들지 않는다.

## 홈 `/`

기본 홈은 곳곳간 내부 Canonical Place를 탐색하는 지도 중심 화면이다.

- 검색어
- 조건 Chip
- 결과 목록
- 지도
- 선택 장소 상세

목록과 지도는 같은 검색 결과와 선택 상태를 공유한다.

외부 NAVER, Google, Kakao 검색을 홈 화면에서 바로 실행하지 않는다.
외부 장소 수집은 관리자 수집이나 가져오기 기능에서 별도로 처리한다.

예전 `/search`는 `/`로 이동한다.

## Library `/library`

Library는 Collection 중심으로 동작한다.

- Collection 목록
- Collection 검색
- 선택 Collection의 장소
- Tag / Rating / 지역 / 분류 Filter
- 개인 장소 상세
- 목록과 지도

즐겨찾기는 `saved` / `wanted` 상태가 아니라 Collection membership을 기준으로 한다.

지도에 문제가 있어도 Collection과 목록 기능은 계속 사용할 수 있어야 한다.

## Backend 연결

브라우저가 Backend 주소를 직접 알지 않는다.
Web 서버가 정해진 Backend 경로를 호출한다.

브라우저에 보내지 않는 값:

- Backend 내부 주소
- OIDC access token
- DB credential
- Provider credential
- Product Tier 내부 정책

응답은 Web이 예상하는 공개 필드만 검증해서 전달한다.

## UI 방향

상단에는 제목, 계정과 Theme 같은 공통 항목만 둔다.
기능별 검색과 Filter는 해당 화면 Panel 안에 둔다.

데스크톱은 지도와 목록을 같이 볼 수 있게 하고
모바일은 하단 Navigation과 Drawer/Sheet를 사용한다.

자세한 화면 규칙은 `DESIGN.md`를 따른다.

## 현재 연결 상태

소스에 기능이 있어도 실제 Identity, Gateway와 Provider 연결이 운영에서 완료됐다는 뜻은 아니다.

다음은 별도 검증이 필요하다.

- 실제 OIDC client
- Gateway 공개 Route
- 운영 Backend
- 외부 Provider Import
- 실제 지도 SDK와 key

Fixture와 단위 테스트 성공을 실제 회원 연결 성공으로 표현하지 않는다.

## 검사

정확한 명령은 저장소 루트 README와 package scripts를 따른다.
Web 변경에서는 최소한 TypeScript, Unit/Browser test와 production build를 확인한다.
