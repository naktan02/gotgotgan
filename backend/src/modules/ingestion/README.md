# Ingestion Module

현재 예약 시점과 목표 순서의 차이는 [가져오기와 판정](../../../../docs/domain/ingestion-and-resolution.md)을 따른다.

외부 서비스에서 가져온 장소 정보를 **관찰 자료**로 기록하는 Module이다.

외부 값이 들어왔다고 Canonical Place를 바로 바꾸지 않는다.
먼저 원본 근거, 정규화 후보와 판단 기록을 남긴다.

## 맡는 일

- Source Observation
- Place Candidate
- Resolution Decision
- ImportBatch / ImportItem
- 수집 Job과 lease
- 암호화 Capture metadata
- Provider 상세정보 Job
- 사용자 검토 결과

다음을 저장하지 않는다.

- Provider 비밀번호
- Cookie
- MFA seed
- 실제 Browser Profile 경로

## 기본 흐름

```mermaid
flowchart TB
  subgraph svc["곳곳간"]
    O["Source Observation"] -->|"✅ 정규화"| C["Place Candidate"]
    C -->|"✅ 승인할 근거 확보"| D["Resolution Decision"]
    C -.->|"❌ 동일성 불명확"| R["검토 대기"]
    D -->|"✅ 허용한 명령"| P["places 호출"]
  end
```

Ingestion 자체가 Canonical Place table을 직접 수정하지 않는다.
조립 코드가 Places 공개 Interface를 연결한다.

같은 요청을 재시도할 때는 처음 만든 stable ID와 관찰 시점을 유지한다.
같은 ID에 다른 내용을 넣으려 하면 conflict로 처리한다.

## DB

관찰 자료와 판단 기록은 가능한 한 append-only로 유지한다.
일반 Runtime 계정이 evidence를 임의로 update/delete하지 못하게 한다.

PostgreSQL Adapter는 `ingestion` 영역만 직접 사용한다.
Places, Library와 다른 Module table을 직접 조회하지 않는다.

## Provider 연결 가져오기

외부 계정 가져오기는 HTTP 요청 안에서 모두 처리하지 않는다.
HTTP는 작업을 만들고 Worker가 별도 프로세스에서 수집한다.

회원 Browser Connector를 쓰는 경우에도
Ingestion은 Provider 내부 구현을 직접 알지 않는다.

큰 흐름:

```mermaid
sequenceDiagram
  participant B as 커넥터
  participant S as 기존 파일 수신 경로
  participant F as 암호화 저장소
  S-->>B: 짧은 수집 권한
  B->>S: 승인된 조각 제출
  S->>F: 암호화 파일 저장
  alt 저장 성공
    F-->>S: 파일 참조
    S-->>B: 항목 기록 후 접수 결과
  else 쓰기 중단
    S-->>B: 같은 순번과 체크섬으로 재전송
  end
```

수집 결과가 불완전하거나 충돌하면 preview 상태로 남긴다.
사용자 결정 없이 Canonical Place를 만들거나 기존 장소에 연결하지 않는다.

## Capture 보관

파일 경로에서는 DB에 메타데이터와 참조를 둔다. [전송 v2의 본문과 삭제](../../../../docs/data/captures-and-retention.md)는 별도다.
실제 암호화 파일은 별도 저장 Adapter가 관리한다.

보관 기간이 끝난 파일은 제한된 cleanup 흐름으로 지운다.
DB와 파일 저장 구현이 서로 내부 경로를 직접 알지 않게 한다.

## 개인 Library 저장

안정적인 Provider Place ID가 있으면
개인 Library 저장과 Provider 상세정보 수집을 분리한다.

사용자가 장소를 저장하는 데 상세정보 완료를 필수 조건으로 만들지 않는다.
상세 수집이 실패해도 이미 저장한 개인 Library를 되돌리지 않는다.

## Provider 상세정보

Provider 상세정보는 별도 Job으로 수집한다.

성공 시:

- `provider-detail` Source Observation 기록
- 정규화 Candidate 기록
- 상세 상태를 `available`로 변경

최종 실패 시:

- 개인 저장 상태는 유지
- 상세 상태만 `unavailable`로 표시

로그인이나 보안 확인이 필요한 Provider는 자동으로 우회하지 않는다.
`provider-interaction-required` 같은 사용자 개입 상태로 남긴다.

같은 Provider 장소의 상세 Job은 실행 이력을 보존한다.
오래된 성공 정보는 새 수집 실패 때문에 바로 지우지 않는다.

## Freshness 갱신

마지막 성공·실패 시각이 오래됐고 현재 실행 중인 Job이 없을 때만 새 상세 Job을 만든다.

결과는 이전 정상 관찰과 비교해 다음처럼 구분할 수 있다.

- 처음 수집
- 변경 없음
- 변경 있음

자동 재시도가 안전하지 않은 실패는 운영자 확인 전까지 다시 Queue에 넣지 않는다.

## Import 조회

사용자 Import 이력과 Item 목록은 page 단위로 읽는다.
Cursor는 사용자와 필터 조건에 묶는다.
다른 사용자의 Cursor나 다른 조건에서 재사용하지 못하게 한다.

조회, 취소·재개와 사용자 Review를 각각 분리된 Interface로 둔다.

## 현재 제품 흐름

기본 가져오기는 다음 순서다.

```mermaid
flowchart TB
  subgraph svc["개인 저장 우선 목표"]
    L["원본 목록"] -->|"✅ 필요한 정보만 추출"| S["미리보기"]
    S -->|"✅ 회원이 선택하고 승인"| C["개인 목록"]
    S -.->|"❌ 취소"| N["저장하지 않음"]
    C -->|"✅ 신규·만료 ID"| D["상세 확인"]
  end
```

메뉴나 확장 상세정보가 개인 저장의 선행 조건은 아니다.

정확한 schema와 최신 수집 상태는 migration, 테스트와 Transfers/Providers 문서를 확인한다.
README에 각 Stage와 migration 이력을 계속 누적하지 않는다.
