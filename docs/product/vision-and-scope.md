# 곳곳간 서비스 전체 흐름

네이버·Google 지도와 개인 메모에 흩어진 장소를 모아 **내 목록에서 지금 갈 곳을 고른다**.
공용 장소가 비어 있어도 이름만으로 저장하고 다시 찾을 수 있어야 한다.

아래는 첫 출시를 위한 서버 흐름이다. 화면과 추천은 보류했다. [구현 범위와 순서](../plans/personal-library.md) · [서버 실행 구조](../architecture/overview.md)

```mermaid
flowchart TD
  N["네이버 지도<br/>로그인 · 공유 링크"] -->|"✅ 전체 목록 대조"| P
  G["Google 지도<br/>시험용 Chrome<br/>또는 Takeout"] -->|"✅ 원본 구분"| P
  subgraph svc[" "]
    P["가져오기 미리보기"] -->|"✅ 신규 저장 · 기존 유지"| L["내 보관함"]
    P -->|"✅ 변경 · 복원 후보"| R["회원 선택"]
    R -->|"✅ 덮어쓰기 · 무시 · 선택 복원"| L
    A["직접 등록"] -->|"✅ 이름으로 저장"| L
    B["다른 회원의<br/>공유 목록"] -->|"✅ 전체 · 일부 복사"| L
    B -.->|"❌ 링크 철회"| X["새 복사 차단"]
    L -->|"✅ 여러 목록 합치기"| M["새 비공개 목록"]
    L -->|"✅ 지역 · 태그 · 메뉴 · 방문"| S["내 장소 검색"]
    S -->|"✅ 조건별 복사 · 선택 이동"| M
    S -->|"✅ 장소 선택"| H["메모 · 방문 기록"]
    H -->|"✅ 목록에서 뺀 뒤에도 조회"| K["기록 검색"]
    L -->|"✅ 지정한 공개 항목"| T["공유 링크"]
    L -->|"✅ 선택한 목록"| O["Google 링크 · CSV"]
  end
  O -->|"✅ 직접 확인"| D["Google 지도<br/>저장 확인"]
  classDef focus fill:#a5ebd3,color:#14243b,stroke:#0b6359,stroke-width:2px
  classDef personal fill:#e1f4ec,stroke:#79bba4,color:#124f43
  classDef stop fill:#fff2ee,stroke:#da8975,color:#82341f
  class L focus
  class S,M,K,H personal
  class X stop
  style svc fill:#f8fafc,stroke:#cbd5e1
```

| 경로 | 지켜야 할 기준 |
|---|---|
| [등록과 재가져오기](user-journeys.md) | [출처별로 허용한 방식](../integrations/saved-place-web-import-feasibility.md)으로 읽는다. 직접 뺀 장소는 회원이 고른 것만 복원한다 |
| [개인 보관함](../domain/personal-library.md) | 마지막 목록에서 빼도 기록은 검색할 수 있다. 기본 추천에서는 제외한다 |
| [목록 편집](../domain/personal-library.md#내-목록-합치기와-분리) | 예를 들어 여행 목록 둘을 합친 뒤 시오라멘을 확인한 곳만 새 목록으로 나눌 수 있다 |
| [공유 사본](../domain/personal-library.md#공용-id가-없는-장소도-공유할-수-있는가) | 링크를 철회하면 새 복사를 막는다. 이미 받은 목록은 받는 회원에게 남는다 |
| 후속 [공용 장소 확인](../adr/0027-personal-place-first.md) | 확인이 막혀도 개인 저장은 유지한다. 메모와 로그인 정보는 작업자에게 넘기지 않는다 |
| 보류한 [내 목록 밖 추천](../domain/sharing-and-recommendation.md) | 별도로 참여에 동의한 경우에만 집계한다. 소수 집단과 조작이 의심되는 결과는 노출하지 않는다 |

## 첫 출시에서 확인할 가치

| 질문 | 판단할 지표 |
|---|---|
| 처음 보는 가게도 남길 수 있는가 | 공용 정보가 없는 항목 중 저장 직후 다시 찾은 비율 |
| 목록을 합쳐 결정하기 쉬운가 | 검색부터 장소 선택까지 걸린 시간과 선택률 |
| 복사할 때 선택을 지키는가 | 원본 순서와 선택한 장소가 일치하는 비율 |
| 불확실한 정보가 섞이는가 | 회원이 무시한 변경의 반영 수와 다른 회원의 비공개 항목 노출 수. 둘 다 0이어야 한다. |

공용 장소 수와 수집량은 운영 비용을 판단할 때 쓴다. 전국 수집과 자동 양방향 동기화는 첫 출시 범위에서 뺀다.
기존 공개 검색·공유·글·관리 기능은 독립적으로 유지한다. 화면 재설계는 별도 작업이다.

로그인과 외부 진입점은 각각 Identity와 Gateway가 맡는다. 회원 권한과 장소 기록은 곳곳간이 판단한다.
[사용 예](user-journeys.md) · [구현 순서](../plans/personal-library.md)
