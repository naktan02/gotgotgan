# Place 배포 안내

현재 배포 설정은 실제 운영 활성화 전 단계다.
이미지, Gateway Route, Identity client와 운영 credential이 모두 준비됐다는 뜻은 아니다.

## 기본 구조

`compose.yml`은 공통 서비스 구성을 가진다.

- `web`: 사용자 Web
- `admin-web`: 선택형 관리자 Web
- `backend`: Place HTTP Backend
- `worker-check`: Worker 검증용 선택 프로필
- `worker-capture-sweep`: 제한된 유지보수 작업

`compose.local.yml`은 로컬 build와 host port를 추가한다.
`compose.production.yml`은 운영용 Backend와 사용자 Web 기능을 켠다.
`compose.admin.production.yml`은 관리자 OIDC와 Backend 연결을 켠다.

Backend host port를 기본 공개하지 않는다.
브라우저가 Backend에 직접 연결하지 않는다.

## 이미지

운영 입력은 mutable tag가 아니라 digest를 사용한다.

```text
<registry>/<repository>@sha256:<digest>
```

Web, Admin Web와 Backend 세 이미지는 하나의 Place release revision으로 관리한다.
되돌릴 때도 세 이미지를 같은 검증된 revision으로 복원한다.

DB migration을 애플리케이션 rollback과 자동으로 같이 되돌리지 않는다.

## Release

`release-source.v1.json`은 Place release 구성의 정본이다.

현재 release에는 다음 역할이 있다.

- Web
- Admin Web
- Backend
- Worker / migration entrypoint

[Jenkins 검사와 게시](../ci/README.md)는 신뢰한 `main`의 검사 결과와 수집한 이미지를 사용한다.
수동 게시 도구는 [세 이미지 정책](../ci/publication-policy.json)에 따라 해시·구성 명세서·출처 증명을 확인한다.
같은 태그를 덮어쓰지 않는다. 일부 게시 후 실패하면 [같은 자료로 재개](../docs/operations/incident-and-rollback.md)한다.

게시된 해시로 기동 시험을 통과하고 전달 기록과 영수증을 보존해야 한다.
과거 Actions의 `release-record.v1` 생성기는 이전 기록 확인용이다. 게시가 실제 배포를 시작하지 않는다.

로컬 검증은 실제 publication이 아니다.

```powershell
node scripts/prepare-application-release.mjs verify-source --repository-root .
npm run test:deployment
```

## 로컬 통합

로컬 전체 연결은 `compose.local.integration.yml`을 사용한다.

이 파일은 다음만 로컬에 맞게 연결한다.

- `identity.localhost`
- 로컬 HTTP OIDC 허용
- PostGIS 준비 순서
- 일회성 database preparation

운영 설정을 우회하는 가짜 인증 경로를 만들지 않는다.

정확한 실행 순서는 [로컬 개발 문서](../docs/operations/local-development.md)를 따른다.

## Admin Web

Admin Web은 기본 Stack에 자동으로 포함되지 않는다.
별도 `admin` profile을 켜야 한다.

인증된 Admin을 쓰려면 사용자 Web과 다른 값이 필요하다.

- 별도 Identity client
- 별도 client secret
- 별도 OIDC keyring
- 별도 Session DB 설정

사용자 Web의 credential을 Admin에 재사용하지 않는다.

## 비밀값

OIDC client secret, DB URL과 encryption key는 파일로 주입한다.
실제 값을 Compose나 Git에 직접 넣지 않는다.

주요 파일 입력 예:

- `PLACE_DATABASE_URL_FILE`
- `PLACE_OIDC_CLIENT_SECRET_FILE`
- `PLACE_OIDC_ENCRYPTION_KEYRING_FILE`
- Admin 전용 대응 파일들

필수 값이 일부만 있으면 시작하지 않는다.

## Backend 실행 모드

기본 Backend는 `source-only` 모드다.
운영 overlay에서만 `production`으로 바꾼다.

운영 모드에서는 다음을 실제로 확인한다.

- DB 준비
- Membership 정책
- OIDC token 검증
- 필요한 private Identity 연결

DB가 준비되지 않으면 readiness를 실패로 표시한다.

## Identity

Place 사용자 Web과 Admin Web은 서로 다른 OIDC client manifest를 가진다.

manifest에는 실제 secret을 넣지 않는다.
Provisioner가 승인된 공개 Origin과 secret 저장 위치를 받아 실제 client를 만든다.

manifest 파일이 있다는 이유만으로 Identity 연결이 끝났다고 보지 않는다.

## Gateway

공개 Route는 마지막에 활성화한다.

그 전에 확인할 것:

- immutable image digest
- health/readiness
- OIDC callback
- 실제 내부 upstream
- Header 제한
- unknown Route 거절
- rollback

Gateway가 Backend DB나 내부 credential을 알게 하지 않는다.

## PostGIS DB

`database-runtime.json`과 `compose.database.yml`은 Place 전용 PostGIS 후보를 설명한다.
기본적으로 host port를 공개하지 않는다.

운영 DB를 활성화하기 전에 확인한다.

- DB 관리자·migration·runtime 계정 분리
- backup / restore
- volume 소유권
- 암호화된 capture 저장
- migration 적용
- runtime DDL 거절

## Compose 설정 검사

프로세스를 시작하지 않고 먼저 설정을 확인할 수 있다.

```powershell
docker compose -f deploy/compose.yml -f deploy/compose.local.yml config
docker compose -f deploy/compose.yml -f deploy/compose.production.yml config
docker compose -f deploy/compose.database.yml config
```

실제 비밀값 대신 테스트용 placeholder 파일을 사용한다.

## 이미지 build

```powershell
docker build --target web-runtime --tag place-web-source .
docker build --target admin-web-runtime --tag place-admin-web-source .
docker build --target backend-runtime --tag place-backend-source .
```

이 명령이 성공했다고 운영 배포가 완료된 것은 아니다.

## 운영 활성화 전 최종 확인

- 실제 Release가 발행됐는가
- 세 이미지 digest가 검증됐는가
- DB backup/restore가 됐는가
- Identity client가 실제로 준비됐는가
- Gateway Route가 실제 환경에서 통과하는가
- rollback이 검증됐는가

하나라도 남아 있으면 운영 활성 상태로 표시하지 않는다.
