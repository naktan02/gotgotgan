# Integration Test 안내

곳곳간은 Unit Test만으로 DB 권한, migration, 동시 수정과 실제 Module 연결을 판단하지 않는다.
실제 PostgreSQL/PostGIS와 프로세스 경계를 확인하는 통합 테스트를 별도로 둔다.

정확한 현재 Test 파일과 명령은 package scripts가 정본이다.
README에는 과거 Test 개수와 Stage별 이력을 누적하지 않는다.

## DB 기본 통합 테스트

테스트 환경이 `PLACE_DATABASE_TEST_HOST`를 제공하면
일회용 PostGIS를 만들어 전체 migration과 runtime 권한을 확인한다.

주요 확인:

- migration 계정과 runtime 계정 분리
- PostGIS extension
- 필요한 Index 사용
- runtime의 DDL 거절
- migration history 변경 거절
- Access Membership 생성·조회
- Owner 보호
- 권한 변경과 Audit의 원자성
- 잘못된 ID에서 정보 노출이 없는지

```powershell
npm run test:database
```

## DB 복구

별도 일회용 DB 두 개로 backup과 restore를 확인한다.

확인할 것:

- custom-format dump
- 다른 DB에 격리 복원
- credential 교체
- PostGIS / Index 복원
- runtime DDL 거절
- 암호화 Session 자료 복원

```powershell
npm run test:database-recovery
```

## OIDC Session

같은 테스트 DB에서 서로 다른 Web 프로세스가 같은 Session 저장소를 사용할 수 있는지 확인한다.

- 1회용 login transaction
- 암호화된 token 저장
- 다른 프로세스에서 Session 복원
- replay 거절
- logout 삭제
- runtime 계정의 Session 변조 거절

Fake OIDC 테스트와 실제 DB Session 테스트를 구분한다.

## Import와 외부 수집

Import 통합 테스트는 실제 runtime DB 권한으로 다음 흐름을 확인한다.

```mermaid
flowchart TD
  subgraph server["기존 가져오기 통합 시험"]
    P["Provider connection"] -->|"✅ ImportBatch 생성"| B["수집 또는 스냅샷"]
    B -->|"✅ 항목 기록"| I["ImportItem"]
    I -->|"✅ 검토 또는 저장 처리"| O["관측·후보·판정"]
    O -->|"✅ 공용 ID 결정"| C["공용 장소"]
    C -->|"✅ 승인한 소속 기록"| L["개인 목록"]
  end
```

확인할 것:

- 다른 회원 데이터 격리
- 같은 command 재전송
- cancel / resume
- 원본 목록·항목 순서
- Browser Profile과 Secret 비노출
- Capture 보관 기간 뒤 파일과 DB metadata 정리
- Import Query Cursor가 사용자·상태·Batch에 묶이는지

좁은 반복 명령은 package script에서 확인한다.

## Provider 상세정보

Provider 상세 전용 테스트는
같은 Provider Place의 여러 수집 이력을 append-only로 보존하는지 확인한다.

- 첫 수집
- 같은 내용 재수집
- 변경된 내용 재수집
- parser 변경
- 사용자 개입 필요 상태
- 일시적 Provider 장애
- freshness 이후 재수집

상세 수집이 Canonical Place를 직접 변경하지 않는지도 확인한다.

## Library

Library 통합 테스트는 다음을 실제 DB에서 확인한다.

- Collection 생성·이름 변경·삭제
- Place 추가·이동·제거
- Tag 생성·이름 변경·삭제
- 여러 Tag Filter
- Rating 변경 이력
- 같은 command replay
- stale revision 거절
- 동시에 같은 Place를 수정하는 경우
- 개인 데이터의 회원 격리
- 목록·지도·Filter Cursor
- Import provenance 유지

공개 Collection 테스트에서는
private metadata가 익명 응답에 섞이지 않는지 확인한다.

## Visits와 Writing

Visits:

- 반복 방문을 별도 occurrence로 저장
- 최초·최근·횟수 계산
- 다른 회원 데이터 격리
- Cursor 재사용 제한

Writing:

- Note/Entry 생성과 수정
- revision 충돌
- Place 연결
- 목록 Preview와 상세 본문 분리
- 공개 Projection 허용 목록

Runtime 계정이 과거 revision과 occurrence를 임의 수정하지 못하게 한다.

## Public Profile

Public Profile 테스트에서 확인할 것:

- Handle 유일성
- Handle 재할당 금지
- hidden/public 상태
- 공개 Collection만 노출
- 다른 회원 Cursor 거절
- 신고 중복 처리
- self-report 거절
- Moderation 상태
- Appeal 한도와 결과
- Operator/Reporter ID 비노출

Profile 삭제 뒤 Handle 예약과 미완료 Appeal 정리도 실제 DB Trigger와 함께 확인한다.

## Search

Search 통합 테스트는 독립 PostGIS에서 실행한다.

- Text 검색
- Taxonomy Filter
- Bounds
- 개인 Signal Filter
- Cursor
- 익명 결과의 개인 상태 비노출
- 회원 격리
- 대표 데이터에서 GIN/GiST Index 사용

Search가 다른 Module table을 직접 Join하지 않는 구조 검사도 같이 본다.

## Place 상세

Place 상세 테스트는 여러 Module의 공개 Interface를 조립한다.

```text
Places
  + Search 공개 정보
  + Library 개인 상태
  + Visits 요약
```

확인 상태:

- 익명 공개 상세
- 로그인 사용자 개인 상태
- 잘못된 token
- retired Place
- 공개 Projection 지연
- redirected Place

각 Adapter가 다른 Module table을 직접 Join하지 않는지 확인한다.

## Suggestion과 Canonical Materialization

입력 중 Suggestion은 Candidate일 뿐이다.

테스트는 다음을 확인한다.

- 같은 Session에서 동일 후보 ID 재사용
- 선택한 후보만 Observation 기록
- 명시적 Materialization 뒤 Candidate / Decision / Canonical Place가 중복 생성되지 않음
- Session 만료 뒤 오래된 참조 거절

## Release Smoke

로컬 tag 이미지가 실행된다고 공개 Release 검증을 대신하지 않는다.

수동 Release Workflow에서는 정확한 immutable image digest를 다시 pull해서 확인한다.

- non-root
- source revision label
- `/readyz`
- Worker check
- SBOM / provenance

Remote Workflow가 실제로 통과하기 전에는 공개 Release가 검증됐다고 쓰지 않는다.

## 테스트 작성 원칙

- Unit Fake가 실제 DB·프로토콜 Test를 대신하지 않는다.
- 한 Test가 너무 많은 Module 내부를 직접 조립하지 않는다.
- 제품 기능은 공개 Interface를 통해 검증한다.
- Test 전용 관리자 권한으로 Runtime 제약을 우회하지 않는다.
- 실제 Provider와 지도 API Test는 opt-in으로 분리한다.
- Test 성공을 운영 Gateway/Identity 연결 성공으로 확대하지 않는다.
