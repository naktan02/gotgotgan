# Backend Module 경계

Backend 업무 기능은 `backend/src/modules/<module>`에 둔다.
각 Module은 자기 데이터와 규칙만 직접 관리한다.

## 기본 구조

필요한 경우 다음 폴더를 사용한다.

```text
<module>/
  domain/
  application/
  adapters/
  transport/
  tests/
```

실제 구현이 없는 빈 폴더는 만들지 않는다.

Domain은 Framework와 DB 구현을 알지 않는다.
Persistence Adapter는 해당 Module 안에 둔다.
저장소 전체가 공유하는 `repositories/` 폴더를 만들지 않는다.

Entrypoint는 Module을 조립하고 프로세스 수명을 관리한다.
업무 규칙, Canonical 판단과 권한 정책을 EntryPoint에 넣지 않는다.

## Module 사이 연결

다른 Module의 내부 파일과 table을 직접 사용하지 않는다.
필요한 기능은 상대 Module의 공개 Interface를 조립 코드가 연결한다.

```mermaid
flowchart TB
  subgraph server["서버"]
    C["조립 코드"] -->|"✅ 공개 계약 호출"| A["모듈 A"]
    C -->|"✅ 결과 전달"| B["모듈 B"]
  end
```

한 Module의 DB Row 타입을 다른 Module의 계약으로 사용하지 않는다.

## Access와 Administration

`access`가 다음 규칙을 관리한다.

- Membership
- Role
- Grade
- Tier
- Grant
- Onboarding
- Owner 보호

`administration`은 운영자 화면과 관리 작업을 조립할 수 있지만
Access 권한 규칙을 다시 만들지 않는다.

## Ingestion, Resolution, Places

세 Module의 역할을 구분한다.

### Ingestion

외부에서 관찰한 사실과 후보를 기록한다.

- Source Observation
- Place Candidate
- Resolution Decision
- Import Job

### Resolution

두 장소가 같은지 판단하기 위한 비교 근거를 관리한다.

- 비교용 현재 표현
- Match Assessment
- Cluster Proposal

비교 결과 자체가 Canonical Place 변경 권한은 아니다.

### Places

실제 Canonical Place의 변경을 관리한다.

- create
- link
- merge
- split
- retire
- redirect

조립 코드가 승인된 Ingestion/Resolution 결과를 Places 공개 Interface 호출로 바꾼다.

```mermaid
flowchart TD
  subgraph svc["곳곳간"]
    A["관측·비교 근거"] -->|"✅ 승인된 결정"| B["장소 변경 명령"]
    A -.->|"❌ 근거 충돌"| C["검토 대기"]
    B -->|"✅ places가 적용"| D["공용 장소 변경"]
  end
```

## Provider 수집

Provider별 API, HTML, Browser와 Parser 구현은 `providers`가 맡는다.

NAVER, Kakao, Google Adapter는 서로 독립적으로 둔다.
획득 방식의 차이를 공통 Ingestion 규칙에 섞지 않는다.

예:

- 공식 API
- 공유 Link
- 내보낸 File
- Browser Session

각 방식은 Provider-neutral Snapshot으로 정리한 뒤 공통 Import 흐름에 들어온다.

`apps/member-connector`는 진단·실험 경계다.
Backend Product Runtime처럼 취급하지 않는다.

## Provider 상세정보

개인 Library 저장과 Provider 상세정보 수집을 분리한다.

Ingestion은 상세 Job 수명과 Observation 기록을 관리한다.
Provider Adapter는 실제 상세정보 획득만 맡는다.

Provider 상세 수집 코드에 다음을 넘기지 않는다.

- 회원 ID
- ImportBatch 내부 정보
- 사용자 Browser Profile

상세정보 수집이 Canonical Place를 자동 변경하게 하지 않는다.

## Library, Visits, Writing

각 기능은 자기 데이터를 따로 관리한다.

### Library

- Collection
- Tag
- Personal Rating
- Import / Copy provenance

### Visits

- 방문 occurrence
- 방문 요약

### Writing

- Note
- Entry
- Revision
- Place link

Library가 Visit 상태를 저장하지 않는다.
Visits가 Rating과 Writing을 저장하지 않는다.
Writing은 Canonical Place ID만 참조한다.

## Profiles

Public Profile의 기본 정보와 신고·Moderation을 한 거대한 Store에 넣지 않는다.

다음 역할을 분리한다.

- Profile과 Handle
- 공개 Collection Directory
- Report와 Moderation
- Notice와 Appeal

Profile 공개 상태가 Library private data를 직접 읽게 하지 않는다.
공개 Collection은 Library 공개 Interface를 통해 받는다.

## Query와 Command

큰 Store 하나에 모든 Query와 Command를 넣지 않는다.

예:

- `LibraryQueries`: 제한된 읽기
- Library command writer: 상태 변경
- `ImportQueries`: Import 목록 읽기
- Import management: cancel / resume
- Import review: 사용자 결정

목록은 page와 Cursor를 사용한다.
전체 회원 데이터를 한 번에 반환하는 API를 만들지 않는다.

## Web Adapter

Web의 `platform/*` Adapter는 다음만 맡는다.

- 서버 Session 읽기
- 고정 Backend Route 호출
- Request/Response schema 검사
- 안전한 Browser Projection

업무 규칙, retry 정책과 권한 판단을 View 파일에 넣지 않는다.

## Search와 Taxonomy

`taxonomy`는 장소 분류를 관리한다.
`search`는 검색용 읽기 데이터를 관리한다.

다른 모듈의 테이블을 직접 조회하지 않는 것이 원칙이다. [현재 검색 갱신의 예외](module-layout.md)를 분리해야 한다.
각 Owner가 필요한 최소 검색 데이터를 공개 Projection으로 제공한다.

Search 데이터는 검색을 위한 복사본이다.
Canonical Place의 정본이 아니다.

## 자동 구조 검사

Architecture Test에서 다음을 잡는다.

- Module 내부 파일 cross-import
- 다른 Module table 직접 사용
- Browser/API가 Backend 내부 타입에 의존
- EntryPoint에 업무 규칙이 쌓임
- Search가 다른 Module DB를 직접 읽음
- 새 Provider가 공통 Core 분기문을 만듦

## 새 연결을 만들기 전

1. 데이터와 규칙을 누가 맡는지 정한다.
2. 상대 Module의 공개 Interface가 이미 있는지 본다.
3. 조립 코드에서 연결할 수 있는지 확인한다.
4. 다른 Module 내부 구현을 알아야 한다면 경계를 다시 설계한다.
5. DB Join이 편하다는 이유로 Module 경계를 없애지 않는다.
