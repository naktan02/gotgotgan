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
[커넥터](../../backend/src/modules/transfers/adapters/persistence/connector-captures/capture-context.ts)는
[항목의 외부 ID](../../backend/src/modules/transfers/adapters/persistence/source-snapshot-details/schedule-initial-details.ts)로 예약한다.
V3 승인 뒤에는 재시도하더라도 원본 항목을 바꾸지 않는다.

[현재 공용 기여](../../backend/src/entrypoints/catalog/provider-listed-place-contribution.ts)는 독립 상세 확인의 성공을 기다리지 않는다.
[목표 순서](../data/personal-places.md)는 개인 저장을 먼저 확정하고 확인 작업을 선별한다.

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

## 개인 저장과 상세 보강

안정된 Provider Place ID가 있으면 여러 회원의 같은 장소 요청을 하나의 Materialization Job으로 묶을 수 있다.

먼저 Places에 이미 연결된 Provider identity가 있는지 확인한다.

- 있으면 기존 Canonical Place를 사용
- 없으면 승인된 Source Snapshot을 근거로 한 번 create/link

그 뒤 각 회원의 Private Collection에 저장한다.
외부 Provider 상세 호출은 이 저장의 선행 조건이 아니다.

Provider 상세 상태는 별도이다.

- `pending`
- `available`
- `unavailable`

Detail Job 성공 시 새 immutable Observation/Candidate를 먼저 기록한다.
그 뒤 상태를 `available`로 바꾼다.

Detail 결과가 Canonical Place를 직접 수정하지 않는다.

## Review가 필요한 경우

다음처럼 안전하게 자동 연결할 수 없을 때만 개인 Item을 review로 보낸다.

- 안정된 Provider identity가 없음
- Snapshot 근거를 안전하게 연결할 수 없음
- 충돌한 정보가 있음

Review 전에는 Canonical Place와 Library를 임의로 바꾸지 않는다.

## Cross-provider 비교

Resolution은 Provider Place Identity별 최신 관측을 비교용 표현으로 만들 수 있다.
이 표현은 검색 Index이지 새 Observation이나 Canonical record가 아니다.

비교에 사용할 수 있는 근거:

- 거리
- 이름
- 주소
- 전화번호
- Website host
- Category
- Branch/Floor
- 관측 시각

서로 다른 문자 체계의 이름이 다르다고 자동으로 다른 장소로 판정하지 않는다.
같은 건물의 다른 층/지점이나 멀리 떨어진 동시 관측은 강한 반대 근거가 될 수 있다.

각 비교는 Match Assessment를 남긴다.

대표 상태:

- `likely-same`
- `needs-review`
- `likely-different`

이 값은 검토 우선순위이다.
Canonical Place를 자동으로 link/merge할 권한이 아니다.

## Cluster Proposal

여러 Match Assessment를 묶어 Cluster Proposal을 만들 수 있다.

Provider별 고정 Column을 DB에 추가하지 않는다.
UI에서 필요한 Matrix는 읽기 시 동적으로 만든다.

관측되지 않은 Provider 상세를 추측해서 빈칸에 채우지 않는다.

## 자동 Merge

자동 merge는 실제 평가 데이터로 정확도와 오합병 비용을 확인하기 전에는 사용하지 않는다.

실제 연결된 Provider 관측이 충분히 쌓인 뒤 다음을 측정한다.

- Precision
- False merge 비용
- 복구 가능성

그 전에는 모호한 건을 Review로 남긴다.

세부 Stage 번호와 과거 구현 이력은 Git과 테스트가 정본이다.
