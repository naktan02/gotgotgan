# 가져오기와 장소 판정

Provider에서 가져온 정보가 바로 Canonical Place가 되지는 않습니다.
원본 관측, 정규화 후보, 판정 근거, Canonical identity를 분리합니다.

## 현재 가져오기 흐름

회원 가져오기는 다음 순서입니다.

```text
Provider 목록 조회
-> 목록의 최소 장소 정보 조회
-> Snapshot 검토/승인
-> 개인 Collection 저장
-> 필요하면 상세 정보 보강
```

메뉴나 사진 같은 확장 상세가 끝날 때까지 개인 저장을 기다리지 않습니다.

V3 Transfer는 승인할 때 사용한 Snapshot item을 고정합니다.
재시도 중 근거를 다른 자료로 바꾸지 않습니다.

## 역할

### Provider Adapter

Provider에서 원본 자료를 가져옵니다.
Provider별 API, Parser, Browser 방식은 Adapter 안에 둡니다.

### Ingestion

다음을 소유합니다.

- 획득 흐름
- Source Observation
- Place Candidate
- 사용자가 승인한 Resolution Decision
- Import/Detail Job 상태

### Resolution

서로 다른 Provider 관측이 같은 장소일 가능성을 비교합니다.
비교 근거와 Match Assessment를 소유합니다.

### Places

Canonical Place identity를 실제로 만들고 link/merge/split/retire하는 유일한 Owner입니다.

## 세 가지 핵심 근거

### Source Observation

Provider에서 실제로 관측한 사실입니다.

대표 정보:

- Provider identity
- 획득 방식
- Checksum
- Parser version
- 관측 시각
- 정규화된 사실
- 선택적 Capture reference

보존 기간 동안 원본 근거를 다시 쓰지 않습니다.
다시 처리해야 하면 새 결과를 만듭니다.

### Place Candidate

한 Source Observation을 장소 후보로 해석한 결과입니다.
위치가 있다면 WGS84 좌표를 사용할 수 있습니다.

### Resolution Decision

검토 결과입니다.

예:

- review 필요
- 다른 장소
- create
- link
- merge
- split
- retire

Decision을 기록했다고 Canonical Place가 바로 바뀌지는 않습니다.
Places가 그 Decision을 근거로 별도 Command를 받아야 합니다.

## 개인 저장과 상세 보강

안정된 Provider Place ID가 있으면 여러 회원의 같은 장소 요청을 하나의 Materialization Job으로 묶을 수 있습니다.

먼저 Places에 이미 연결된 Provider identity가 있는지 확인합니다.

- 있으면 기존 Canonical Place를 사용
- 없으면 승인된 Source Snapshot을 근거로 한 번 create/link

그 뒤 각 회원의 Private Collection에 저장합니다.
외부 Provider 상세 호출은 이 저장의 선행 조건이 아닙니다.

Provider 상세 상태는 별도입니다.

- `pending`
- `available`
- `unavailable`

Detail Job 성공 시 새 immutable Observation/Candidate를 먼저 기록합니다.
그 뒤 상태를 `available`로 바꿉니다.

Detail 결과가 Canonical Place를 직접 수정하지 않습니다.

## Review가 필요한 경우

다음처럼 안전하게 자동 연결할 수 없을 때만 개인 Item을 review로 보냅니다.

- 안정된 Provider identity가 없음
- Snapshot 근거를 안전하게 연결할 수 없음
- 충돌한 정보가 있음

Review 전에는 Canonical Place와 Library를 임의로 바꾸지 않습니다.

## Cross-provider 비교

Resolution은 Provider Place Identity별 최신 관측을 비교용 표현으로 만들 수 있습니다.
이 표현은 검색 Index이지 새 Observation이나 Canonical record가 아닙니다.

비교에 사용할 수 있는 근거:

- 거리
- 이름
- 주소
- 전화번호
- Website host
- Category
- Branch/Floor
- 관측 시각

서로 다른 문자 체계의 이름이 다르다고 자동으로 다른 장소로 판정하지 않습니다.
같은 건물의 다른 층/지점이나 멀리 떨어진 동시 관측은 강한 반대 근거가 될 수 있습니다.

각 비교는 Match Assessment를 남깁니다.

대표 상태:

- `likely-same`
- `needs-review`
- `likely-different`

이 값은 검토 우선순위입니다.
Canonical Place를 자동으로 link/merge할 권한이 아닙니다.

## Cluster Proposal

여러 Match Assessment를 묶어 Cluster Proposal을 만들 수 있습니다.

Provider별 고정 Column을 DB에 추가하지 않습니다.
UI에서 필요한 Matrix는 읽기 시 동적으로 만듭니다.

관측되지 않은 Provider 상세를 추측해서 빈칸에 채우지 않습니다.

## 자동 Merge

자동 merge는 실제 평가 데이터로 정확도와 오합병 비용을 확인하기 전에는 사용하지 않습니다.

실제 연결된 Provider 관측이 충분히 쌓인 뒤 다음을 측정합니다.

- Precision
- False merge 비용
- 복구 가능성

그 전에는 모호한 건을 Review로 남깁니다.

세부 Stage 번호와 과거 구현 이력은 Git과 테스트가 정본입니다.
