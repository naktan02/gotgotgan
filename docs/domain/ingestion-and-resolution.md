# 가져오기와 장소 판정

## 지금은 목록 저장 전에 공용 반영이 일어날 수 있다

```mermaid
sequenceDiagram
  actor U as 회원
  participant T as transfers
  participant I as ingestion
  participant P as places와 search
  participant L as library
  U->>T: 목록 제출
  T->>T: 스냅샷 생성
  T->>I: 초기 확인 요청
  I-->>T: ID별 예약
  alt 선택 후 저장 승인
    U->>T: 고정된 항목 승인
    T->>P: 기존 공용 ID 확인 또는 생성
    opt 허용된 providerListedFacts
      T->>P: 최소 정보 발행 시도
    end
    T->>L: 개인 목록에 저장
  else 취소 또는 미승인
    T-->>U: 저장 없음, 예약 가능
  end
```

[공유 링크](../../backend/src/modules/transfers/adapters/persistence/provider-transfers/one-shot-source-snapshots.ts)와
[커넥터](../../backend/src/modules/transfers/adapters/persistence/connector-captures/capture-context.ts)는 네이버 목록의 확인을 예약하지 않는다. 다른 출처는
[항목의 외부 ID](../../backend/src/modules/transfers/adapters/persistence/source-snapshot-details/schedule-initial-details.ts)로 예약한다.
[가져오기 계획](../api/public-http-v1.md#웹에서-외부-목록을-승인하는-경로)을 승인한 뒤에는 재시도하더라도 원본 항목을 바꾸지 않는다.

[현재 공용 기여](../../backend/src/entrypoints/catalog/provider-listed-place-contribution.ts)는 독립 상세 확인의 성공을 기다리지 않는다.
공용 발행 근거로는 `provider-listed-facts`만 받는다. 회원의 저장 승인은 장소의 정확성을 증명하지 않는다.

| 현재 판정 | 결과 |
|---|---|
| 안정된 외부 장소 ID가 있음 | 여러 회원의 작업을 묶을 수 있다. 연결된 공용 ID를 쓰거나 승인된 스냅샷으로 한 번 생성·연결한다 |
| 외부 ID가 없거나 근거가 충돌함 | 검토로 보낸다. 판정 전에 공용 장소와 개인 소속을 바꾸지 않는다 |
| 상세 확인 중·불가 | `pending` 또는 `unavailable`이다. 개인 목록 저장은 상세 응답을 기다리지 않는다 |
| 상세 확인 성공 | 관측과 후보를 추가한 뒤 `available`로 바꾼다. 공용 정보 변경은 별도로 심사한다 |

## 저장 후 확인 작업을 선별하는 목표 흐름

개인 저장을 먼저 확정하는 설계다(`not-integrated`). [개인 저장 명령](../data/personal-places.md)은 아직 확인 요청을 발행하지 않는다.

```mermaid
sequenceDiagram
    participant L as 개인 저장소
    participant J as 확인 큐
    participant W as 격리 작업자
    participant C as 공용 장소
    opt 권한과 외부 ID가 있음
      L->>J: 확정된 요청 전달
      alt 유효한 연결
        J-->>L: 공용 ID 재사용
      else 신규 또는 기한 경과
        J->>W: 식별자와 임대 번호
        W->>W: 허용한 경로에서 확인
        alt 장소 일치와 권리 확인
          W->>C: 허용 필드만 발행
          C-->>L: 공용 ID
        else 충돌 또는 확인 불가
          W-->>J: 재시도 또는 검토
        end
      end
    end
```

저장 트랜잭션에는 외부 호출을 넣지 않는다. 후속 요청은 저장 확정 후 서버가 전달하고, 전달 도중 끊기면 같은 키로 다시 읽는다.
개인용 원본과 공용 작업 사이의 연결은 서버가 별도로 관리한다. 철회 시 남은 적격 요청이 없으면 대기 작업도 취소한다.

| 상황 | 처리 |
|---|---|
| 로그인이나 링크만 제시 | 회원 ID·권한은 서버가 결정한다. 제출한 값과 서명된 전송의 진실성은 별도로 점검한다 |
| 작업자 실행 | 출처별 허용 ID로 목적지를 조립한다. 임의 URL·쿠키·회원 메모를 받지 않는다. 가상 PC 사용 여부와 수집 허용 여부를 분리한다 |
| 차단·인증 요구·제한 초과 | 해당 출처를 멈춘다. 허용된 일시 오류만 횟수·비용 한도 안에서 재시도한다 |
| 작업자 중단 | 만료된 임대를 회수하고 이전 작업자의 완료 쓰기를 차단한다. 발행 직전에 권한과 버전을 다시 확인한다 |
| 최신 장소 | 마지막 저장 시각과 실제 확인 시각을 구분한다. 영업시간과 존재 여부의 기한은 따로 판단한다 |
| 개인 자료 삭제·공유 철회 | 삭제한 자료는 개인 조회에서 뺀다. 공유만 철회하면 개인 기록은 남긴다. 남은 공용 근거가 없으면 발행을 거두고 검색을 갱신한다 |

## 수집과 판단의 담당자

| 모듈 | 책임 |
|---|---|
| providers | 출처별 API 호출·응답 해석·브라우저 동작을 격리한다 |
| ingestion | 수집 작업과 상태, 관측과 후보, 승인한 결정을 기록한다 |
| resolution | 출처가 다른 두 관측을 비교하고 일치 판단의 근거를 남긴다 |
| places | 공용 ID를 만들거나 연결·병합·분리·폐기한다 |

## 어떤 기록을 남기는가

| 기록 | 내용 |
|---|---|
| `Source Observation` | 누가 제공했고 어떻게 언제 얻었는지 남긴다. 체크섬·변환기 버전·선택적인 파일 참조로 근거를 추적한다 |
| `Place Candidate` | 관측을 정규화한 장소 후보다. 위치를 알면 WGS84 좌표를 쓴다 |
| `Resolution Decision` | 검토 보류와 다른 장소 판정을 구분한다. 생성·연결·병합·분리·폐기 결정을 기록한다 |

재처리해도 보존 기한 안의 관측을 덮어쓰지 않는다. 판단이 기록된 뒤 실제 공용 변경은 places가 수행한다.

## 서로 다른 출처가 같은 장소를 가리키는가

출처별 마지막 관측으로 비교용 색인을 만든다. 원본 관측과 공용 장소는 따로 보존한다.

| 비교 기준 | 해석 |
|---|---|
| 이름·분류·지점 | 문자 체계가 달라도 같은 곳일 수 있다 |
| 거리·주소·관측 시각 | 같은 건물의 다른 층이나 동시에 멀리 떨어진 관측은 다른 곳일 가능성이 높다 |
| 전화번호·웹사이트 호스트 | 다른 항목과 함께 대조한다. 빠진 값을 추측하지 않는다 |

비교 결과인 `likely-same`, `needs-review`, `likely-different`는 검토 순위를 정한다.
여러 판단을 묶어 집단을 제안할 때는 조회 시 출처별 비교표를 만든다. 출처마다 DB 열을 추가하지 않는다.

자동 병합은 실제 연결 자료로 정확도와 오합병 비용, 복구 가능성을 검증한 뒤에만 검토한다.
