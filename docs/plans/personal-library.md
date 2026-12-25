# 곳곳간 개발 순서

공용 장소가 비어 있어도 한 사람이 자기 목록에서 갈 곳을 고르면 첫 출시 목표를 충족한다.
[저장 순서 결정](../adr/0027-personal-place-first.md) · [성공 지표](../product/vision-and-scope.md)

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

1~4단계는 서버 코드와 일회용 DB에서 검증했다(`source-only`).
[서비스 전체 흐름](../product/vision-and-scope.md) 중 HTTP와 네이버 가져오기는 아직 [공용 ID를 먼저 찾는 경로](../domain/ingestion-and-resolution.md)를 쓴다.

### 확인한 범위

- [x] 1~2. [DB 연결 반환](../../backend/tests/database-transaction.test.ts)과 [작업자 종료](../../backend/tests/run-jobs.test.ts)를 공통 처리한다.
- [x] 3. [전송 업무와 SQL](../architecture/module-layout.md)을 분리하고 [임대 회수·취소](../../backend/tests/integration/transfer-operations/import-lease-cancel.test.mjs)를 검사한다.
- [x] 4. [개인 저장·선택 복원·목록 순서](../../backend/tests/integration/library-queries/personal-places.test.mjs)와 [공개 복사 범위](../../backend/tests/integration/public-collection-discovery.test.mjs)를 검증한다.

### 5~6단계에서 개인 저장을 연결한다

- [ ] 5. [목록·기록·일괄 복원](../domain/personal-library.md) API에서 소유권, 버전 충돌, 페이지 경계를 실제 응답으로 검증한다.
- [ ] 5. [일괄 저장 실측](../data/2026-12-25-database-review.md#새-개인-장소-db에서-확인한-범위)을 여러 회원으로 넓히고 태그·평가·글과 공개 복사·내보내기를 대조한다.
- [ ] 6. [승인한 항목만 개인 저장](../domain/ingestion-and-resolution.md)하고 미승인·취소·변조 시 확인 예약과 공용 변경이 모두 0건인지 확인한다.
- [ ] 6. [전송 모듈](../../backend/src/modules/transfers/README.md)이 일회성 입력도 같은 회원의 원본 목록과 항목으로 식별하고 출처·순서·스냅샷 버전을 보존한다.

### 7~9단계에서 검색과 공용 검증을 분리한다

- [ ] 7. [개인 검색](../data/personal-places.md)에서 목록·태그·지역·분류·별칭을 조합하고 중복 없이 이어 읽는다.
- [ ] 7. [AI 추천](../integrations/ai-orchestrator.md)이 비거나 늦거나 허용 밖 ID를 주면 같은 조건의 검색으로 돌아간다.
- [ ] 8. [확인 작업](../domain/ingestion-and-resolution.md#저장-후-확인-작업을-선별하는-목표-흐름)을 출처·장소 ID별 하나로 제한하고 임대 중단·권리 만료를 재현한다.
- [ ] 8. [공용 연결](../domain/canonical-place.md)을 식별자별 하나로 제한하고 이전·폐업·ID 재사용과 [변경 순서](../data/2026-12-25-database-review.md)를 대량 재생한다.
- [ ] 9. [참여자 추천](../domain/sharing-and-recommendation.md)의 소수 집단 비노출, 반복 저장 중복 제거, 철회 후 재계산을 확인하고 출시를 결정한다.

## 언제 병행하고 언제 멈추는가

| 시점 | 판단 |
|---|---|
| 5단계 통과 전 | 화면 변경을 보류한다. 계약이 정해지면 복원·기록 검색·추천 제외를 모의 응답과 실제 API에서 대조한다 |
| 6단계 | [허용 범위](../integrations/saved-place-web-import-feasibility.md)에 따라 네이버부터 연결한다. Google은 파일을 우선 검토한다. 외부 자동 쓰기는 보류한다 |
| 원본 키 부족 | 이름만으로 합치지 않는다. 미리보기에서 회원이 중복을 확인한다 |
| 부분 실패 | 확정된 묶음은 보존한다. 실패한 묶음만 같은 키로 재시도한다. 공용 조회나 추천이 개인 저장을 막으면 해당 연동을 끈다 |
| 실제 계정·공용 발행 | 이용 조건, 저장 기간과 비용을 정하기 전에는 켜지 않는다. [기존 수집 자료](../operations/development-storage.md)는 별도 판단한다 |

## 각 단계에서 함께 점검할 코드

| 단계 | 변경할 경계 | 통과 기준 |
|---|---|---|
| 5 | [HTTP 조립](../../backend/src/entrypoints/http/production-runtime.ts)에서 검색과 전송 설정·종료를 분리한다 | 연결별 해제 주체와 실패 시 종료 순서를 보존한다 |
| 5 | [개인 명령](../../backend/src/modules/library/application/personal-places/)과 공개 복사를 구분한다 | 개인 조회 권한이 공개 응답으로 확대되지 않는다 |
| 7 | [검색 갱신](../../backend/src/modules/search/adapters/persistence/postgres-canonical-catalog-projection.ts)의 장소·지역·분류 직접 조회를 소유 모듈로 옮긴다 | 같은 버전 재생 결과가 같다. 다른 스키마 직접 조회를 검사로 막는다 |
| 7 | 회원·목록·순서·개인 ID와 회원·태그·개인 ID 순의 [인덱스](../data/postgresql-postgis.md)를 시험한다 | 페이지 토큰을 회원과 조건에 묶고 마지막 키에서 이어 읽는다 |
| 8 | [수집 업무와 계약](../../backend/src/modules/ingestion/application/)을 수집·확인·재처리 단위로 검토한다 | 작업별 임대와 복구 담당자가 하나다. 확인 시각과 유효 기한, 다음 시도와 실패 사유를 구분한다 |
