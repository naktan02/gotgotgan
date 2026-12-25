# 곳곳간 개발 순서

공용 장소가 비어 있어도 한 사람이 자기 목록에서 갈 곳을 고르면 첫 출시 목표를 충족한다.
[결정과 이전 범위](../adr/0027-personal-place-first.md) · [성공 지표](../product/vision-and-scope.md)

```mermaid
flowchart TD
  subgraph B["서버 · 계획"]
    A["1 · DB 공통 처리"] -->|"✅ 연결과 오류 처리 검증"| J["2 · 작업자 실행"]
    J -->|"✅ 중단과 종료 검증"| T["3 · SQL 분리"]
    T -->|"✅ 의존 검사"| D["4 · 개인 장소 DB"]
    D -->|"✅ 소유권과 복원 검증"| K["5 · 저장 API"]
    K -->|"✅ 선택한 항목만 저장"| I["6 · 통합 저장"]
    I -->|"✅ 내 목록에서 후보 선택"| R["7 · 검색과 추천"]
    I -->|"✅ 허용한 ID만 전달"| V["8 · 공용 확인"]
    V -.->|"❌ 권한 없음"| P["개인 기록 유지"]
    R -->|"✅ 추천 효과 검증"| C["9 · 참여자 추천"]
    V -->|"✅ 발행 근거 확보"| C
  end
  K -->|"✅ 응답 규칙 확정"| F["화면 설계"]
  F -->|"✅ 실제 API로 대조"| R
```

## 다음은 5단계 저장 API다

1~4단계는 서버 내부에서 검증했다(`source-only`). 현재 HTTP와 네이버 가져오기는 [기존 순서](../domain/ingestion-and-resolution.md)를 사용한다.
개발 DB를 삭제한 뒤 [빈 DB 준비](../operations/local-development.md)와 재실행은 일회용 DB에서 확인했다. 개발용 볼륨과 전국 자료는 복구하지 않았다.

### 확인한 범위

- [x] 1. [공통 트랜잭션](../../backend/tests/database-transaction.test.ts)으로 연결을 반환하고 롤백 실패 시 원래 오류를 보존한다.
- [x] 2. [작업자 실행](../../backend/tests/run-jobs.test.ts)에서 단발 한도와 유휴 중단을 확인했다.
- [x] 3. [가져오기 업무와 SQL](../architecture/module-layout.md)을 분리하고 [임대 만료와 취소](../../backend/tests/integration/transfer-operations/import-lease-cancel.test.mjs)를 검증했다.
- [x] 4. [개인 장소 DB](../data/personal-places.md)에서 [소유권·선택 복원·기록 유지](../../backend/tests/integration/library-queries/personal-places.test.mjs)와 [기존 자료 이전](../../backend/tests/integration/transfer-operations/migration-legacy-upgrade.test.mjs)을 검증했다.

### 남은 단계

| 단계 | 변경 단위 | 완료를 판단할 검사 |
|---|---|---|
| 5 | 목록·기록·[복원](../domain/personal-library.md#다시-가져올-때-누가-복원을-결정하는가) API | [일괄 저장 실측](../data/2026-12-25-database-review.md#새-개인-장소-db에서-확인한-범위)을 여러 회원으로 확대한다. 권한·페이지 경계·버전 충돌을 실제 응답으로 검증한다 |
| 6 | 직접 등록과 승인한 가져오기 통합 | [기존 순서](../domain/ingestion-and-resolution.md)에서 미리보기 예약과 자동 발행을 떼어 낸다. 미승인·취소·변조 시 공용 변경과 작업이 0건이다 |
| 7 | 개인 검색과 [AI 추천](../integrations/ai-orchestrator.md) | 목록·태그·지역·분류·별칭으로 중복 없이 이어 읽는다. 빈 결과·시간 초과·허용 밖 ID에서도 필터 검색을 유지한다 |
| 8 | 확인 큐와 공용 발행 | 같은 ID 동시 요청과 중단 복구를 검증한다. 폐업·이전·권리 만료와 [변경 순서](../data/2026-12-25-database-review.md)를 대량 재생한다 |
| 9 | [참여와 철회](../domain/sharing-and-recommendation.md) | 소수 집단 비노출, 반복 저장 중복 제거, 탈퇴 후 재계산을 확인한 뒤 별도 출시를 판단한다 |

## 언제 병행하고 언제 멈추는가

| 시점 | 판단 |
|---|---|
| 1~4단계 | 프론트는 유지한다. 기존 설치에서 소유자나 원본 대응이 불확실하면 자동 변환을 멈춘다 |
| 5단계 통과 | 화면을 시작할 수 있다. 선택 복원·기록 검색·추천 제외를 모의 응답으로 먼저 확인한다. AI와 공용 검증 완성은 기다리지 않는다 |
| 6단계 | [출처별 허용 범위](../integrations/saved-place-web-import-feasibility.md)에 따라 네이버부터 연결한다. Google은 파일 가져오기를 우선 검토한다. 자동 외부 쓰기는 보류한다 |
| 부분 실패 | 확정된 묶음은 보존한다. 실패한 묶음만 같은 키로 재시도한다. 공용 조회·추천 장애가 개인 저장을 막으면 해당 연동을 끈다 |

기존 수집 파일은 [정리 기준](../operations/development-storage.md)으로 선별한다.
설치별 이용 약관, 저장 기한과 비용이 정해지기 전에는 실제 계정 순회나 공용 발행을 켜지 않는다.
