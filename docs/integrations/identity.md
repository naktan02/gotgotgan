# 로그인과 서비스 권한의 경계

Identity는 로그인한 사람을 확인한다. 곳곳간은 검증된 발급자·주체 쌍 `(issuer, subject)`으로 회원을 찾고 최종 자원 권한을 판단한다.
공개 읽기는 익명으로 제공한다. 다른 제품의 게스트 계약을 재사용하지 않는다.

## 어디에서 어떤 정보를 확인하는가

| 단계 | 확인하는 값과 결과 |
|---|---|
| 로그인 시작·콜백 | [웹 클라이언트 선언](../../deploy/identity/oidc-client.json)의 공개 주소를 환경에서 정한다. `openid-client`로 Authorization Code와 PKCE S256, `state`와 `nonce`를 검증한다 |
| 웹 세션 | 로그인 요청은 DB에서 한 번만 소비한다. 여러 웹 프로세스가 [암호화된 세션](../security/credentials-and-browser-profiles.md)을 읽는다. 브라우저는 해당 호스트에서만 쓰는 식별 쿠키를 받는다 |
| 가입 | 웹 서버가 고정된 가입 경로를 호출한다. 서버가 토큰을 독립적으로 검증하고 동의한 회원을 등록한다. 브라우저가 보낸 회원·역할은 권한 근거에서 제외한다 |
| 자원 요청 | HTTPS 발급자·대상·JWKS 주소, 알고리즘 허용 목록, 필수 시각과 주체를 확인한다. 이메일·토큰 역할·선택적 `scope`로 권한을 부여하지 않는다 |
| 종료 | 로그아웃은 POST만 허용한다. 웹 프로세스가 만료 자료를 정리하고 종료 신호를 받으면 연결을 닫는다 |

웹과 가입 경로는 `source-only`다. 설정을 끄면 요청을 거부하고 내부 정보가 없는 오류와 추적 ID를 준다.
실제 활성화에는 Identity 클라이언트 등록과 보호 파일 주입, 배포 가능한 이미지와 [Gateway 검증](gateway.md)이 필요하다.
운영 설정을 읽을 때 외부 자동 탐색이나 시험 인증을 사용하지 않는다.

## Platform Owner entitlement

`identity-services` 사설망에서 선택적으로 `platform-entitlement-response.v1`을 받는다(`source-only`).
공개 Gateway 경로나 초기 사용자 배정을 만들지 않는다.

| 검사 | 처리 |
|---|---|
| 서명 | ES256과 `typ=platform-entitlement+jwt`, 서명 발급자를 확인한다 |
| 대상 | 곳곳간 수신자, `(identity_issuer, sub)`와 만료를 대조한다 |
| 변경 | 가입·인증 시 더 큰 `owner_revision`만 반영한다. `platform_owner` 한 명을 곳곳간 소유자로 반영하고 감사 기록을 같은 트랜잭션에 쓴다 |
| 다른 직급 | `platform_admin`과 `platform_operator`는 곳곳간 관리자·검토 권한을 받지 않는다 |

## 로컬 HTTP 예외

로컬 Docker 통합은 `deploy/identity/local/oidc-client.json`과
`PLACE_OIDC_ALLOW_INSECURE_LOCAL_HTTP=true`를 함께 사용할 때만 `http://localhost`,
`http://*.localhost`, loopback IP의 issuer·JWKS·callback을 허용한다. 플래그 값은 `true` 또는
`false`만 받을 수 있고, 플래그가 있어도 일반 HTTP 호스트는 거부한다. 운영 manifest는
`devMode=false`를 유지하며 HTTPS 요구를 완화하지 않는다.
