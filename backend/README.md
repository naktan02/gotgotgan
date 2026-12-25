# 곳곳간 Backend

곳곳간의 업무 규칙, HTTP API와 수집 Worker를 담는 TypeScript package다.

HTTP 프로세스는 사용자가 보는 기능을 처리한다.
수집 Worker는 오래 걸리는 외부 수집 Job을 처리한다.
두 프로세스가 같은 업무 규칙을 사용하되 시작·종료는 따로 관리할 수 있다.

## 주요 Module

`src/modules/` 아래에 기능별 Module이 있다.

- `access`: 회원, 역할, 권한과 동의
- `places`: Canonical Place와 병합·분리·redirect
- `taxonomy`: 장소 분류
- `library`: Collection, Tag, 개인 평점
- `visits`: 방문 기록
- `writing`: 메모와 글
- `profiles`: 공개 Profile
- `search`: 검색용 읽기 데이터
- `providers`: 외부 장소 서비스 Adapter
- `ingestion`: 외부 관찰 자료와 후보 기록
- `resolution`: 같은 장소인지 판단하는 근거
- `transfers`: 가져오기·내보내기

새 기능을 만들기 전에 [Module 안내](src/modules/README.md)를 본다.

## Access

Access Module은 OIDC로 확인된 `(issuer, subject)`를 곳곳간 회원과 연결한다.

다음을 관리한다.

- Membership
- 관리자 역할
- User Grade
- Product Tier
- 동의 기록
- 자원 권한
- Owner 보호

Identity가 사용자를 확인해도 최종 Place 권한은 Access가 판단한다.
브라우저가 보낸 role 값을 믿지 않는다.

## DB

DB 준비는 애플리케이션 시작과 분리한다.

- 관리자 권한: PostGIS와 DB 준비
- `place_owner`: migration
- runtime 계정: 필요한 DML만 수행

HTTP와 Worker가 schema를 자동 생성하지 않는다.

```powershell
npm run database:prepare --workspace @place/backend
```

Migration은 `migrations/`에서 관리한다.

## 외부 Provider 수집

외부 장소 정보 수집은 Worker에서 실행한다.
Provider별 파싱과 브라우저 연결은 Adapter가 맡는다.

수집 결과는 먼저 Source Observation과 Candidate로 기록한다.
그 값이 바로 Canonical Place를 덮어쓰게 하지 않는다.

로그인, MFA와 보안 인증이 필요한 경우 자동으로 우회하지 않는다.
사용자 개입이 필요한 상태로 종료한다.

Provider 상세정보와 개인 Library 저장은 별도 흐름이다.
상세 수집 실패 때문에 이미 저장한 개인 장소를 자동으로 지우지 않는다.

## 개인 기능

Library, Visits와 Writing은 각각 자기 DB 영역만 읽고 쓴다.
다른 Module table을 직접 join하지 않는다.

공개 화면에는 공개하기로 정한 정보만 보낸다.
개인 평점 이력, 방문 기록과 비공개 글을 공개 Projection에 섞지 않는다.

## Search

Search는 검색에 필요한 별도 읽기 데이터를 관리한다.
다른 Module table을 실시간으로 직접 join하는 대신
정해진 갱신 흐름으로 Search Projection을 만든다.

텍스트, 위치, 분류와 개인 필터를 지원할 수 있다.
실제 외부 Provider 검색과 지도 credential은 별도 연결이다.

## 프로세스 시작

기본 `source-only` 모드는 독립 검증용이다.
운영 조립은 필요한 DB, OIDC와 정책 설정이 모두 있어야 켜진다.

일부 설정만 있는 경우에는 시작하지 않는다.

## 검사

```powershell
npm run check --workspace @place/backend
npm run database:prepare --workspace @place/backend
```

실제 DB나 Provider가 필요한 검사는 별도 통합 환경에서 실행한다.
README의 과거 Stage 번호보다 현재 코드, migration과 테스트를 기준으로 판단한다.
