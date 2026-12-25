# Access Module

사용자가 누구인지 확인한 결과를 곳곳간 회원과 권한으로 연결하는 Module이다.

Identity는 `(issuer, subject)`를 제공한다.
Access는 실제 곳곳간 권한을 판단한다.

## 맡는 일

- Membership
- 회원 동의
- Authority Role
- User Grade
- Product Tier
- 자원별 Grant
- 초기 Owner 생성
- 마지막 Owner 보호
- 권한 판정 기록

User Grade와 Product Tier는 관리자 권한이 아니다.

## 회원 생성

사용자가 직접 회원이 되는 공개 흐름은 `completeMembershipOnboarding` 하나로 모은다.

필수 조건:

- 서버가 요구하는 최신 동의 문서가 모두 수락됨
- 기본 역할은 권한이 없는 `member`
- 같은 `(issuer, subject)`는 같은 회원으로 처리

재시도 때문에 기존 역할이나 등급을 덮어쓰지 않는다.
로그인 성공만으로 자동 회원 생성을 하지 않는다.

초기 Owner 생성은 일반 가입과 별도 운영 흐름이다.

## 관리자 역할 변경

역할 변경은 `changeMembershipAuthorityRole`을 사용한다.

- 일반 관리자는 Owner가 아닌 역할만 관리할 수 있다.
- Owner 변경은 Owner 권한이 필요하다.
- 마지막 활성 Owner를 제거하지 않는다.
- 동시에 변경됐으면 성공으로 추측하지 않고 conflict로 처리한다.

역할 변경과 Audit 기록은 같은 DB 작업으로 처리한다.

## 코드 구조

다른 Module은 `index.ts`의 공개 Interface만 사용한다.
Domain은 HTTP와 DB 구현을 알지 않는다.

PostgreSQL Adapter는 호출자가 준비한 Pool을 사용한다.
SQL row를 다른 Module에 그대로 노출하지 않는다.

Identity Adapter는 token과 identity evidence만 확인한다.
Place 역할을 결정하지 않는다.

`administration` 같은 상위 관리 기능도 Access 공개 Interface를 사용한다.
권한 규칙을 다시 구현하지 않는다.

## HTTP

Source-only HTTP 경로가 있을 수 있지만
브라우저가 보낸 actor/role 값을 권한 근거로 사용하지 않는다.

회원 가입, 권한 변경과 동의 조회는 모두 검증된 Identity 정보에서 현재 사용자를 만든 뒤 실행한다.

## 검사

```powershell
npm test --workspace @place/backend
```

권한 변경 작업에서는 실제 PostgreSQL 통합 테스트와 저장소 구조 검사도 함께 확인한다.
