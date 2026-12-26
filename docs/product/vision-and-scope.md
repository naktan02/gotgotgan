# 곳곳간 서비스 전체 흐름

네이버·Google 지도와 개인 메모에 흩어진 장소를 모아 **내 목록에서 지금 갈 곳을 고른다**.
공용 장소가 비어 있어도 이름만으로 저장하고 다시 찾을 수 있어야 한다.

아래 그림은 서비스의 목표다. [구현 범위와 순서](../plans/personal-library.md) · [서버 실행 구조](../architecture/overview.md)

```mermaid
flowchart TD
  A["직접 등록"] -->|"✅ 이름과 목록 지정"| L
  N["네이버 저장 목록"] -->|"✅ 로그인 또는 공유 링크"| P
  G["Google 지도"] -->|"✅ Takeout 또는 시험용 Chrome"| P
  subgraph svc[" "]
    P["가져오기 미리보기"] -->|"✅ 새 항목 선택"| L["내 보관함"]
    P -->|"✅ 직접 뺀 곳 분리"| B["복원 후보"]
    B -->|"✅ 고른 곳만 복원"| L
    L -->|"✅ 목록 · 태그 · 지역 조건"| S["내 장소 검색"]
    S -->|"✅ 현재 목록의 후보만"| AI["개인 AI 추천"]
    S -->|"✅ 직접 선택"| U["갈 곳 결정"]
    AI -->|"✅ 추천 이유 확인"| U
    U -->|"✅ 메모 · 방문 기록"| H["개인 기록 검색"]
    L -->|"✅ 허용한 외부 ID만"| Q["공용 ID 대조"]
    Q -->|"✅ 신규 · 기한 경과"| W["검증 큐와 작업자"]
    Q -->|"✅ 유효한 ID 재사용"| C["공용 장소"]
    W -->|"✅ 사실과 발행 권한 확인"| C
    W -.->|"❌ 불일치 · 차단"| X["공용 반영 보류"]
    C -->|"✅ 후속 · 참여자 집계"| F["내 목록 밖 추천"]
    L -->|"✅ 선택한 링크·파일"| O["내보내기 검토"]
  end
  classDef focus fill:#a5ebd3,color:#14243b,stroke:#0b6359,stroke-width:2px
  classDef personal fill:#e1f4ec,stroke:#79bba4,color:#124f43
  classDef public fill:#e7effc,stroke:#85a6dd,color:#1d4475
  classDef stop fill:#fff2ee,stroke:#da8975,color:#82341f
  class L focus
  class S,AI,U,H personal
  class Q,W,C,F public
  class X stop
  style svc fill:#f8fafc,stroke:#cbd5e1
```

| 경로 | 지켜야 할 기준 |
|---|---|
| [등록과 재가져오기](user-journeys.md) | [출처별로 허용한 방식](../integrations/saved-place-web-import-feasibility.md)으로 읽는다. 직접 뺀 장소는 회원이 고른 것만 복원한다 |
| [개인 보관함](../domain/personal-library.md) | 마지막 목록에서 빼도 기록은 검색할 수 있다. 기본 추천에서는 제외한다 |
| [검색과 AI 추천](../integrations/ai-orchestrator.md) | AI가 응답하지 않아도 같은 조건으로 검색하고 직접 고를 수 있다. 결과가 없으면 조건 완화를 제안한다 |
| [공용 장소 확인](../adr/0027-personal-place-first.md) | 확인이 막혀도 개인 저장은 유지한다. 메모와 로그인 정보는 작업자에게 넘기지 않는다 |
| [내 목록 밖 추천](../domain/sharing-and-recommendation.md) | 별도로 참여에 동의한 경우에만 집계한다. 소수 집단과 조작이 의심되는 결과는 노출하지 않는다 |

## 첫 출시에서 확인할 가치

| 질문 | 판단할 지표 |
|---|---|
| 처음 보는 가게도 남길 수 있는가 | 공용 정보가 없는 항목 중 저장 직후 다시 찾은 비율 |
| 목록을 합쳐 결정하기 쉬운가 | 검색부터 장소 선택까지 걸린 시간과 선택률 |
| AI가 도움이 되는가 | 같은 후보에서 필터만 쓸 때와 추천을 받을 때의 선택률 차이 |
| 불확실한 정보가 섞이는가 | 근거 없는 추천 수와 다른 회원의 비공개 항목 노출 수. 둘 다 0이어야 한다. |

공용 장소 수와 수집량은 운영 비용을 판단할 때 쓴다. 전국 수집과 자동 양방향 동기화는 첫 출시 범위에서 뺀다.
기존 공개 검색·공유·글·관리 기능은 독립적으로 유지한다. 화면 재설계는 별도 작업이다.

로그인과 외부 진입점은 각각 Identity와 Gateway가 맡는다. 회원 권한과 장소 기록은 곳곳간이 판단한다.
[사용 예](user-journeys.md) · [구현 순서](../plans/personal-library.md)
