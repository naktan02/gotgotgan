# 로그인과 권한

Identity는 사용자가 누구인지 확인한다.
곳곳간은 그 사용자가 무엇을 할 수 있는지 직접 판단한다.

## 사용자 식별

Access token의 다음 값을 확인한다.

- 서명
- 발급자
- 대상
- 만료 시간
- `subject`

사용자를 구분하는 기본 값은 `(issuer, subject)`다.
이메일과 표시 이름을 권한 ID로 사용하지 않는다.

로그인 요청에 `openid` scope가 있었다고
Access token에 같은 scope가 반드시 있어야 한다고 다시 요구하지 않는다.

## Membership

로그인 성공만으로 Membership을 자동 생성하지 않는다.

처음 가입할 때는 서버가 요구하는 현재 서비스 문서에 동의해야 한다.
Membership 생성과 동의 기록은 한 transaction에서 처리한다.

같은 요청을 다시 보내도 기존 Membership의 상태, 역할, Grade와 Tier를 임의로 바꾸지 않는다.

일반 사용자가 직접 가입하면 기본 Authority Role은 `member`다.

## 역할과 등급은 다르다

Authority Role:

- `member`
- `reviewer`
- `administrator`
- `owner`

이 값은 관리 권한에 사용한다.

User Grade는 참여·평판·혜택 분류다.
Product Tier는 제품 기능과 할당량 분류다.

Grade와 Tier가 높다고 관리자 권한이 생기지 않는다.

## 익명 사용자

Credential이 없으면 anonymous visitor다.
별도 Guest 회원을 자동으로 만들지 않는다.

익명 사용자는 공개하기로 정한 정보만 읽을 수 있다.

Token은 정상인데 아직 Membership이 없는 사용자를
익명 사용자로 낮춰 처리하지 않는다.
필요한 Onboarding을 거치거나 접근을 거절한다.

## 전역 Platform Owner

Identity가 선택적으로 `platform_owner` 정보를 제공할 수 있다.

이 기능을 켰을 때도 다음을 확인한다.

- 정확한 principal
- Place 대상 audience
- 서명
- 만료
- authority revision
- owner revision

더 최신 Owner 정보가 오면
기존 Place Owner를 보존된 이전 역할로 내리고 새 Owner를 올리는 작업을 한 transaction으로 처리한다.

Access token 자체는 DB와 Audit에 저장하지 않는다.

이 기능이 꺼져 있거나 실제 Identity 연결이 없으면
로컬 Place 권한만 사용한다.

## 권한 판단 기록

허용과 거절 결과는 Audit에 남길 수 있다.

남기지 않는 것:

- raw token
- Cookie
- client secret
- DB credential

Audit는 append-only로 유지한다.

## Web 로그인 BFF

Browser 로그인은 Confidential BFF를 사용한다.

BFF가 맡는 것:

- Authorization Code + PKCE
- state / nonce
- callback 검증
- 서버 Session
- logout
- token 보관

Browser Cookie에는 opaque Session ID만 둔다.

Cookie 기본 조건:

- Secure
- HttpOnly
- SameSite=Lax
- `__Host-` prefix 사용 가능 환경에서는 사용

Token과 Login transaction은 서버 DB에서 암호화해 저장한다.

보호 파일로 전달하는 값:

- DB URL
- OIDC client secret
- encryption keyring

실제 값을 일반 환경변수, 로그와 Browser에 보내지 않는다.

운영에서는 Memory-only Session Store를 사용하지 않는다.

## Onboarding HTTP

Browser가 보내는 것은 현재 동의 문서와 version 선택뿐이다.

Browser 입력으로 받지 않는 값:

- principal
- Authority Role
- User Grade
- Product Tier

Backend가 검증된 token과 정책에서 이 값을 정한다.

잘못된 JSON, 오래된 동의 문서와 저장 실패는 안전한 오류로 반환한다.
내부 DB와 verifier 오류를 그대로 Browser에 보여주지 않는다.

## Web에서 Backend 호출

Web Server가 opaque Session을 읽고
그 Session의 access token으로 고정된 Backend Route를 호출한다.

Browser가 token, principal, role, grade와 tier를 Request body로 넘기지 않는다.

Backend 성공 응답도 Web에서 공개 schema로 다시 확인한 뒤 Browser에 전달한다.

## 관리자 역할 변경

Authority Role 변경은 Access Module의 한 공개 Command를 사용한다.

일반 Administrator가 관리할 수 있는 역할:

- `member`
- `reviewer`
- `administrator`

`owner`는 더 강한 보호 규칙을 따른다.
중앙에서 Project된 Owner는 일반 역할 변경 Route로 수정하지 않는다.

역할 변경은 다음을 같은 transaction에서 확인한다.

- 현재 actor 권한
- 대상 현재 역할
- expected role / revision
- 마지막 Owner 보호
- 변경
- Audit

동시에 다른 변경이 있었다면 덮어쓰지 않고 conflict를 반환한다.

Target 정보를 읽기 전에 actor 권한을 먼저 확인해
권한 없는 사용자가 Membership 존재 여부를 알아내지 못하게 한다.

## Public Profile 권한

일반 활성 회원은 자기 Profile에 필요한 기능만 가진다.

예:

- Profile 신고
- 자기 Notice 확인
- 자기 Appeal 제출

Moderation Queue와 allowed/withheld 결정은
`reviewer`, `administrator`, `owner`만 수행할 수 있다.

Browser가 reporter ID와 role을 직접 보내지 않는다.
Backend가 검증된 Membership에서 actor를 정한다.

Appeal 수락·기각도 Moderator 권한을 사용하고
누가 결정했는지는 내부 immutable 기록에 남긴다.
공개 응답에는 Operator ID를 넣지 않는다.

## 현재 연결 상태

Source에 인증 코드가 있다는 것과 실제 Identity/Gateway 연결이 끝난 것은 다르다.

운영 활성화 전에 확인한다.

- 실제 Identity client
- 정확한 callback Origin
- Secret 파일
- Session DB
- Gateway Route
- token 검증
- Membership Onboarding
- 권한 거절
- logout
- key rotation

Fixture와 Unit Test 성공을 실제 로그인 연결 성공으로 쓰지 않는다.
