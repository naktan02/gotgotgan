# Canonical Place

Canonical Place는 특정 Provider에 종속되지 않는 곳곳간의 장소 identity입니다.

NAVER, Google, Kakao 같은 Provider의 값은 모두 관측 자료로 들어옵니다.
Provider 값이 바로 Canonical truth가 되지는 않습니다.

## Provider 관측

Provider에서 들어올 수 있는 정보:

- Provider Place ID
- 이름
- 분류
- 좌표
- 주소
- 영업 상태
- Media
- 관측 시각

Ingestion은 원본 관측과 출처를 보존합니다.
Places는 정규화된 typed assertion만 받습니다.

Assertion에는 최소한 다음 근거가 있어야 합니다.

- 어떤 Observation에서 왔는가
- 언제 관측했는가
- Confidence
- 사용 권리 Profile

Resolution이 장소를 link/merge/split해도 그 판단에 사용한 Evidence를 지우지 않습니다.

## Public Profile

사용자에게 공개하는 장소 정보는 versioned Canonical Place Profile입니다.

새 Profile을 발행할 때 다음을 명시합니다.

- 선택한 값
- 근거 Assertion
- Area/Taxonomy version
- Policy version
- 판단 이유
- 예상한 현재 revision

현재 revision이 달라졌으면 오래된 요청이 새 값을 덮어쓰지 못하게 합니다.

같은 operation을 같은 내용으로 다시 보내면 같은 결과를 돌려줄 수 있습니다.
같은 ID에 다른 내용을 넣으면 충돌입니다.

## Identity 상태와 영업 상태

두 상태를 섞지 않습니다.

Canonical identity 상태 예:

- `active`
- `redirected`
- `retired`

현실 장소의 영업 상태 예:

- `operating`
- `temporarily-closed`
- `permanently-closed`
- `unknown`

장소 identity가 retired라고 영업 종료를 추측하지 않습니다.
반대도 마찬가지입니다.

## Area와 Taxonomy

Area는 지역 계층과 다국어 이름을 version으로 관리합니다.
Taxonomy는 Provider와 독립된 분류/속성 Node를 소유합니다.

Provider의 Category 문자열이나 자유형 주소를 그대로 Canonical 분류로 사용하지 않습니다.
검토된 Mapping과 정확한 version을 사용합니다.

## Media

Media identity는 만료되는 Provider URL이 아니라 안정된 reference를 사용합니다.

별도 권리 판단이 다음을 결정합니다.

- 어느 화면에서 쓸 수 있는가
- 언제까지 유효한가
- 어떤 출처 표기가 필요한가

Profile에 Media가 선택됐다는 이유만으로 표시 권리가 생기지는 않습니다.
현재 권리 판단을 통과한 경우에만 Delivery Adapter가 실제 표시 URL을 만듭니다.

## Search

Search는 Canonical Catalog 변경을 받아 별도 검색 Projection을 만듭니다.

Search Projection은 늦게 갱신될 수 있고 다시 만들 수도 있습니다.
따라서 Canonical Place 사실의 정본이 아닙니다.

## 다른 제품에서 참조

다른 제품은 versioned Place reference를 저장할 수 있습니다.

하지만 다음 Table을 직접 읽지 않습니다.

- Place
- Area
- Taxonomy
- Media
- Search

필요한 정보는 공개 Contract를 사용합니다.

## Provider identity

Provider 장소의 identity는 다음 두 값으로 봅니다.

```text
(provider key, external place ID)
```

하나의 Provider identity는 동시에 여러 Canonical Place에 연결되지 않습니다.

이미 연결된 identity를 create/link 과정에서 조용히 다른 Place로 바꾸지 않습니다.

## Merge / Split / Retire

### Merge

합쳐지는 Place는 삭제하지 않고 redirect로 남깁니다.
Provider link와 lineage를 보존합니다.

### Split

검토한 Provider identity만 새 Canonical Place로 이동합니다.
기존 Place는 그대로 유지할 수 있습니다.

### Retire

Identity를 물리 삭제하지 않습니다.
더 이상 독립 장소로 쓰지 않는 terminal reference로 보존합니다.

## 동시 변경

Canonical 변경은 immutable Resolution Decision에 결속합니다.

같은 Place나 Provider identity를 동시에 바꾸려는 요청은 직렬화합니다.
서로 덮어쓰게 두지 않습니다.

정확한 DB 구조와 Command Schema는 Places source와 Migration이 정본입니다.
