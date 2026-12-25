# 로컬 관리자 연결

```mermaid
sequenceDiagram
    participant B as 관리자 브라우저
    participant A as 관리자 Web
    participant I as Identity
    participant P as 곳곳간 Backend
    B->>A: 관리자 로그인
    A->>I: 관리자 전용 client로 OIDC
    I-->>A: 관리자 client용 token
    A->>A: 별도 키·세션 저장소에 보관
    A->>P: 현재 사용자 권한 조회
    P->>I: 해당 client audience로 통합 역할 검증
    I-->>P: 서명된 통합 역할 증거
    P->>P: 곳곳간 역할·접근 정책 판단
    P-->>A: 현재 권한
    A-->>B: 필요한 관리 정보만 반환
```

관리자 Web은 사용자 Web의 client secret과 세션 키를 재사용하지 않는다. Backend가 명시적으로
등록한 두 client만 받아들이며, 다른 프로젝트 token을 허용하려고 공통 project audience로
검증 범위를 넓히지 않는다. Identity의 통합 역할을 곳곳간 권한으로 적용하는 기존 정책은 유지한다.

## 준비와 재시작

관리자 client는 [로컬 관리자 manifest](../../deploy/identity/local-admin/oidc-client.json)를
Identity의 정식 provisioner 또는 권한 있는 관리자 화면으로 등록한다. 생성·설정 권한이 없는
로그인 지원용 PAT를 확장하거나 bootstrap을 다시 실행하지 않는다.
발급 비밀은 `.runtime/local/secrets/place_admin_oidc_client_secret`에만 저장한다.
명령 인자, 도구 content, 채팅으로 전달하지 않는다.

`PLACE_LOCAL_ADMIN_OIDC_CLIENT_ID`를 지정하고
[관리자 설정 준비](../../scripts/prepare-local-admin-runtime.mjs)를 실행한다.
이 스크립트는 기존 사용자 설정에서 공개 연결 값을 가져오고 관리자 DB 로그인·키링을
한 번만 만든다. 재실행은 기존 비밀을 보존한다.

[세션 DB 준비 CLI](../../backend/src/entrypoints/cli/prepare-admin-sessions.ts)는 곳곳간
DB 관리자 연결과 새 관리자 세션 URL 파일을 입력받는다. 별도 로그인에는 `browser_auth`의
두 세션 테이블 접근만 부여한다. 일반 제품 데이터 권한이나 사용자 역할을 부여하지 않는다.

[관리자 Compose](../../deploy/compose.admin.production.yml)와
[로컬 오버레이](../../deploy/compose.admin.local.yml)는 `npm run compose:admin`으로 조립한다.
재기동은 `npm run compose:admin -- up -d --wait backend admin-web`을 사용한다.
전체 서비스명을 생략해 수집 worker까지 시작하지 않는다.

## 실패 위치 찾기

미로그인 세션 API의 401은 정상이다. `/readyz`와 로그인된 세션 응답은 별도로 확인한다.
새 관리자 client만 실패하면
[token 검증](../../backend/src/modules/access/adapters/identity/oidc-principal-verifier.ts)과
[통합 역할 요청](../../backend/src/modules/access/adapters/entitlements/remote-platform-entitlement-source.ts)의
audience 전달을 함께 확인한다. 토큰의 audience는 전달 대상을 고르는 데만 사용하며 Identity의
서명 검증과 서명된 응답의 audience·사용자 검증을 생략하지 않는다.

[인증 검사](../../backend/src/modules/access/tests/identity-adapters.test.ts)와
[역할 조회 검사](../../backend/src/modules/access/adapters/entitlements/platform-entitlement-source.test.ts)는
사용자·관리자 client를 각각 확인한다. 관리자 BFF의 접근 거절과 공개 응답 범위는
[세션 검사](../../apps/admin-web/src/platform/membership/admin-session-http.test.ts)가 소유한다.

## 로컬 연결에서 확인한 실패와 재발 검사

2026-10-21에는 관리자 audience를 받아들이는 JWT 검증뿐 아니라 통합 역할 요청에도 같은
audience를 전달하도록 수정했다. 기존 사용자 client와 제품의 역할 정책은 유지했다.

로그인 후 남아 있던 503은 회원 미등록에 대한 Backend의 403을 관리자 BFF가 장애로 바꿔
표시한 결과였다. 회원 등록이 없음을 곳곳간 DB에서 읽어 확인했고, BFF는 이제 403을 그대로
분류한다. 실제 장애는 토큰·원문 예외 없이 실패 단계, 상태 코드, correlationRef만 기록한다.

사용자가 로컬 이용 동의와 Owner 연결을 승인한 뒤, 기존 가입 API가 201과 `owner`를
반환했다. 관리자 세션 200과 관리 화면의 공개 장소 20건 표시를 확인했다.
통합 소유자도 곳곳간의 회원 등록·동의 절차가 필요하며, DB에 역할을 직접 넣어 우회하지 않는다.

장소 검색의 출처 검사는 내부 listen URL과 공개 주소가 달라 정상 요청을 거절했다.
이미 등록된 관리자 OIDC callback의 origin을 기준으로 비교한다. 임의 Host나 전달 헤더로
허용 출처를 바꾸지 않는다. 재발 검사는
[관리자 카탈로그 테스트](../../apps/admin-web/src/platform/catalog/catalog-http.test.ts)의
공개·내부 주소 불일치, 외부 출처 거절 사례를 사용한다.

같은 환경에서 `서울` 검색은 공개 API 단독 호출에도 약 7초가 걸렸고 관리자 중계의 5초 제한을
넘겼다. 기본 목록은 정상 조회됐다. 검색 지연은 인증 장애와 별개인 남은 성능 관찰이며,
시간 제한을 늘려 숨기지 않았다. 검색 실행 계획·자료량 조사는 검색 기능의 소유 범위에서 진행한다.
