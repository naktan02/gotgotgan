# 수집과 장소 판정 근거

관측과 후보, 판정 근거를 기록한다. [공용 장소](../places/README.md)는 조립 코드가 승인한 명령으로만 변경한다.

```mermaid
flowchart TB
  subgraph svc["곳곳간"]
    O["Source Observation"] -->|"✅ 정규화"| C["Place Candidate"]
    C -->|"✅ 승인할 근거 확보"| D["Resolution Decision"]
    C -.->|"❌ 동일성 불명확"| R["검토 대기"]
    D -->|"✅ 허용한 명령"| P["places 호출"]
  end
```

| 경계 | 지키는 규칙 |
|---|---|
| [저장소](adapters/persistence/README.md) | `ingestion`에서 관측과 결정을 추가한다. 실행 계정에 이력 전체를 고치거나 삭제할 권한을 주지 않는다 |
| 재전송 | 처음 만든 ID와 관측 시각을 유지한다. 같은 ID와 다른 내용은 충돌이다 |
| 가져오기 | HTTP가 작업을 만들고 작업자가 임대한다. 불완전하거나 충돌하는 항목은 사용자 결정 전까지 미리보기에 둔다 |
| 이력 | 회원과 조건에 묶인 커서를 쓴다. 조회·취소와 재개·사용자 검토를 분리한다 |

## 암호화 파일에는 무엇을 남기는가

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

DB에는 메타데이터와 참조를 남긴다. 암호·쿠키·다중 인증 키와 실제 프로필 경로는 저장하지 않는다.
저장 어댑터가 파일과 기한이 지난 자료의 정리를 맡는다. [전송 v2와의 차이](../../../../docs/data/captures-and-retention.md)를 확인한다.

## 상세 확인을 언제 다시 실행하는가

| 상태 | 처리 |
|---|---|
| 네이버 상세 확인 성공 | `provider-detail` 관측과 후보를 추가한 뒤 `available`로 바꾼다. 첫 관측·같음·변경을 구분한다 |
| Google ID 일치 | `verified_at`만 갱신한다. 상세 자료의 제공 여부와 ID 확인 여부를 구분한다 |
| 최종 실패 | `unavailable`로 표시한다. 이전 성공 자료와 개인 소속은 유지한다 |
| 로그인·인증 필요 | `provider-interaction-required`로 중단한다. 확인 전에는 다시 예약하지 않는다 |
| 기한 경과 | 최근 성공·실패 시각을 대조하고 실행 중인 작업이 없을 때만 예약한다 |

## 개인 저장과 공용 확인의 순서

[저장부터 확인까지](../../../../docs/domain/ingestion-and-resolution.md#저장-후-확인-작업을-선별하는-목표-흐름) · [예약 SQL](adapters/persistence/personal-verification.ts) · [출처별 확인 기록](../../../migrations/000078_provider_verification_evidence.ts)

개인 저장에서 온 작업은 유효한 출처 권한과 활성 소속을 확인한다. 권한이나 마지막 소속이 사라지면 `cancelled`로 끝난다.
Google은 ID가 일치한 시각만 기록한다. 상세 자료나 장소 후보를 만들지 않는다.
