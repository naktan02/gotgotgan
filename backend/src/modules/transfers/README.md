# 외부 목록 전송

전송 모듈은 출처와 승인 근거, 외부 적용 결과를 관리한다.
[출처별 지원 범위](../../../../docs/integrations/saved-place-web-import-feasibility.md) · [웹 호출](../../../../docs/api/public-http-v1.md) · [목표 순서](../../../../docs/domain/ingestion-and-resolution.md#저장-후-확인-작업을-선별하는-목표-흐름)

## 어떤 자료를 승인하는가

| 경계 | 판단 |
|---|---|
| 획득 | 계정·공유 링크·파일·격리 브라우저 중 허용한 수단을 쓴다. 일회성 입력을 계정 연결로 기록하지 않는다 |
| 스냅샷 | 출처와 목록·장소 ID, 이름과 순서, 획득 방식과 해석기 버전을 남긴다. 좌표·분류는 출처가 준 값만 쓰고 개인 별칭을 구분한다 |
| [계획](adapters/persistence/provider-transfers/import-plan-drafts.ts) | 생성·연결 후보와 건너뛸 곳, 사용자 판단이 필요한 곳을 나눈다. 화면·계획·원본의 상한은 서로 다르다. 일부 처리와 전체 성공을 구분한다 |
| [근거 갱신](adapters/persistence/provider-transfers/import-plan-evidence-refresh.ts) | `refresh-evidence`는 결정하지 않은 초안 항목만 바꾼다. [승인](adapters/persistence/provider-transfers/import-plan-approval.ts) 뒤에는 고정한 근거로 재시도한다 |

## 저장 작업자는 언제 목록을 바꾸는가

```mermaid
sequenceDiagram
  participant U as 회원
  participant T as 전송 모듈
  participant L as 개인 보관함
  U->>T: 개인 목록 미리보기
  T-->>U: 원본과 대상 목록의 버전
  U->>T: 건너뛸 항목 지정 후 승인
  T->>T: 원본·승인 항목·임대 확인
  alt 취소 또는 승인과 불일치
    T-->>U: 해당 묶음 중단
  else 일치
    T->>L: 원본 순서대로 개인 저장
    L-->>T: 목록 버전과 제외 기록
    T->>T: 같은 트랜잭션에서 진행 상태 확정
    T-->>U: 처리 결과
  end
```

[저장 작업자](application/import-materialization/)가 승인한 목록을 하나씩 처리한다.
네이버와 Google은 [개인 저장](../library/adapters/persistence/personal-places/import.ts)으로 보낸다.
[미리보기 단계의 상세 예약](adapters/persistence/source-snapshot-details/schedule-initial-details.ts)과 공용 장소 생성은 건너뛴다.
개인 목록을 저장하면 [별도 작업자](../../../../docs/operations/worker-runtime.md#개인-저장-뒤-어떤-장소를-확인하는가)가 출처와 장소 ID를 대조한다.

- [승인](adapters/persistence/provider-transfers/import-plan-approval.ts)과 [적용](adapters/persistence/import-materialization/approved-items.ts)에서 같은 원본과 대상을 대조한다. 재실행하면 이미 확정한 목록은 유지한다.
- 같은 원본 목록을 다시 가져오면 이전 목적지를 초안에 표시한다. 직접 뺀 항목은 [회원이 선택해 복원](../../../../docs/api/public-http-v1.md#개인-장소를-저장하고-다시-선택하는-순서)한다.
- [다른 출처와 별도 수집 경로](../../../../docs/domain/ingestion-and-resolution.md)는 공용 ID를 먼저 확인할 수 있다.

## 외부에 쓰는 요청은 언제 반복할 수 있는가

```mermaid
flowchart TB
  subgraph service["외부 쓰기 판단"]
    X["전송 결과"] -->|"✅ 실행 전 실패 확인"| R["같은 요청으로 재시도 가능"]
    X -.->|"❌ 외부 반영 여부 불명"| V["외부 상태 확인"]
    V -->|"✅ 실제 결과 대조"| C["불일치 조정"]
  end
```

미리보기 승인은 외부 적용 성공을 보장하지 않는다. [실행 권한과 확인 경로](transport/http/register-outbound-execution-http.ts)를 구분한다.

## 연결 해제와 삭제

- 수집 권한은 연결·계정 지문, 설치·출처, 기한·허용량에 묶어 짧게 한 번만 쓴다. 암호·쿠키·토큰 원문과 프로필 경로는 저장하지 않는다.
- 연결 해제·계정 변경 시 권한을 폐기한다. 재연결해도 되살리지 않는다. 이미 승인한 스냅샷과 이력은 별도다.
- 회원 비활성화와 실제 삭제를 분리한다. 감사와 복구에 필요한 원본·승인 기록은 [보존 규칙](../../../../docs/data/captures-and-retention.md)에 따라 정리한다.
