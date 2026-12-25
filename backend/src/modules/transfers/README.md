# Transfers Module

아래는 기존 코드의 처리 순서다. [개인 저장 우선 전환](../../../../docs/domain/ingestion-and-resolution.md#저장-후-확인-작업을-선별하는-목표-흐름)에서 공용 ID 의존을 없앤다.

외부 장소 서비스에서 목록을 가져오거나
곳곳간 Collection을 외부로 내보내는 작업을 관리한다.

credential 자체를 저장하는 Module이 아니다.

## 맡는 일

- Provider 연결 상태
- 가져온 Saved Place Snapshot
- Import Plan
- 사용자 승인
- Outbound Preview
- 외부 적용 결과와 재확인 기록

저장하지 않는 것:

- 비밀번호
- Cookie
- token 원문
- Browser Profile 경로

## 가져오기 방식

외부 장소는 여러 방식으로 들어올 수 있다.

- 연결된 계정
- 공유 링크
- 내보낸 파일
- 선택형 원격 Browser Session

획득 방식이 달라도 결과는 공통 Snapshot과 Import Plan으로 정리한다.

실제 지원되지 않는 Provider를 가짜 connection으로 만들지 않는다.
테스트용 fixture가 성공했다고 실제 Provider 연결이 된 것은 아니다.

## Snapshot

Snapshot은 외부에서 관찰한 장소 목록을 변경 없이 보존하는 기준이다.

보존할 수 있는 정보:

- Provider와 목록 ID
- Provider Place ID
- 원본 장소명
- 원본 순서
- Provider가 직접 준 좌표·분류
- 획득 방식과 Parser version

개인 별칭과 외부 Provider의 공식 장소명을 섞지 않는다.
원본 값이 없으면 다른 개인 값을 끌어와 채우지 않는다.

## Import Plan

Snapshot을 바로 Library에 적용하지 않는다.
먼저 Import Plan을 만든다.

각 Item은 다음 중 하나가 될 수 있다.

- 새 Place 생성 후보
- 기존 Place 연결 후보
- 건너뜀
- 사용자 결정 필요

승인된 Plan의 근거를 나중에 조용히 바꾸지 않는다.
재시도는 처음 승인한 근거를 그대로 사용한다.

`refresh-evidence` 같은 명령은 아직 결정하지 않은 Draft Item에만 새 근거를 연결한다.
이미 사용자가 결정한 Item은 바꾸지 않는다.

## 실제 Library 반영

Import 승인 요청 안에서 모든 변경을 한꺼번에 하지 않는다.
승인되면 durable operation을 만들고 Worker가 처리한다.

Worker는 다음을 수행한다.

```mermaid
sequenceDiagram
  participant T as 저장 작업자
  participant P as places
  participant L as library
  T->>T: 승인한 원본 목록 확인
  T->>P: 공용 ID 조회 또는 생성
  P-->>T: 공용 ID
  T->>L: 개인 목록 생성 또는 재사용
  L->>L: 장소 소속과 출처 저장
  L-->>T: 저장 결과
```

중간에 실패하면 완료로 표시하지 않는다.
남은 작업은 명시적 resume 뒤 이어간다.

사용자가 Collection 이름을 바꾼 뒤에는 재가져오기가 그 이름을 덮어쓰지 않는다.

## Provider 상세정보와의 관계

가져오기와 Provider 상세 수집은 별개다.

Import Plan에는 현재 상세 상태를 보여줄 수 있지만
상세 수집 완료를 기다려야만 저장할 수 있는 것은 아니다.

스냅샷 생성 시 [초기 확인 예약](adapters/persistence/source-snapshot-details/schedule-initial-details.ts)이 수집 모듈의 DB 함수를 호출한다. 최종 승인보다 앞설 수 있다.

## Capture 권한

Browser Connector Capture는 짧은 1회용 권한을 사용한다.

권한은 다음 정보와 연결한다.

- Provider connection
- account fingerprint
- installation
- Origin
- 만료 시각
- 허용된 양

연결이 해제되거나 다른 계정으로 바뀌면 기존 Capture 권한을 폐기한다.
재연결했다고 폐기된 token을 다시 살리지 않는다.

이미 저장된 Snapshot과 승인 이력은 연결 해제 때문에 자동 삭제하지 않는다.

## 결과가 불확실한 외부 쓰기

외부 Provider로 쓰는 작업은 결과가 불확실하면 자동으로 다시 보내지 않는다.

```mermaid
flowchart TB
  subgraph service["외부 쓰기 판단"]
    X["전송 결과"] -->|"✅ 실행 전 실패 확인"| R["같은 요청으로 재시도 가능"]
    X -.->|"❌ 외부 반영 여부 불명"| V["외부 상태 확인"]
    V -->|"✅ 실제 결과 대조"| C["불일치 조정"]
  end
```

Preview 승인만으로 외부 적용 성공으로 표시하지 않는다.

## 크기 제한

큰 Snapshot은 저장할 수 있어도
현재 UI와 Plan이 한 번에 처리할 수 있는 양에는 별도 제한이 있다.

일부만 처리했는데 전체 성공처럼 보이게 하지 않는다.
필요하면 pagination을 추가한다.

정확한 현재 상한은 schema와 코드의 validation을 정본으로 본다.
README에 특정 숫자를 반복해서 복사하지 않는다.

## 회원 삭제

Import Source와 승인 기록은 감사·복구에 필요한 자료일 수 있다.
회원 삭제 요청이 들어왔다고 raw DB row를 바로 연쇄 삭제하지 않는다.

실제 물리 삭제는 보존 기간과 법적·운영 기준이 정해진 별도 Workflow로 처리한다.
그 전에는 논리적 비활성 상태와 실제 물리 삭제를 구분한다.

## 관련 문서

- [ADR 0025: Web one-shot import](../../../../docs/adr/0025-web-one-shot-saved-place-imports.md)
- [Ingestion Module](../ingestion/README.md)
- [Library Module](../library/README.md)

정확한 DB lock, revision과 receipt 규칙은 코드·migration·integration test를 확인한다.
README에 장애 기록과 migration 세부를 계속 쌓지 않는다.
