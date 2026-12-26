# 곳곳간 개발 순서

공용 장소가 비어 있어도 한 사람이 자기 목록에서 갈 곳을 고르면 첫 출시 목표를 충족한다.
[저장 순서 결정](../adr/0027-personal-place-first.md) · [성공 지표](../product/vision-and-scope.md)

```mermaid
flowchart TD
  subgraph verified["서버와 일회용 DB에서 확인"]
    A["1~3 · 공통 처리"] --> K["4~5 · 개인 저장"]
    K -->|"승인한 항목만 저장"| I["6 · 네이버와 Google"]
  end
  I -->|"배포 전 권한 확인"| W["운영 연동 점검"]
  I -->|"개인 기록으로 시작"| R["7 · 메뉴 검색"]
  W -->|"별도 환경에서 확인"| G["Google 지도 PC 명령"]
  I -->|"허용한 ID만 전달"| V["8 · 공용 확인"]
  V -.->|"권한 없음"| P["개인 기록 유지"]
  R -->|"공용 근거가 필요할 때"| V
  R -.->|"검색 품질 확인 후"| C["추천 보류"]
  K -.->|"재개 시 API 대조"| F["화면 보류"]
  style verified fill:#e1f4ec,stroke:#79bba4,color:#124f43
  style W fill:#e7effc,stroke:#355da5,stroke-width:2px
  style F fill:#fff2ee,stroke:#da8975
  style C fill:#fff2ee,stroke:#da8975
```

## 다음은 지도 수집 환경과 외부 메뉴의 검증이다

1~6단계는 서버 코드와 일회용 DB에서 확인했다(`source-only`).
[서비스 흐름](../product/vision-and-scope.md)에서 네이버는 공유 링크와 회원 PC의 일회성 로그인 모두 [승인 후 개인 저장](../domain/ingestion-and-resolution.md)으로 이어진다.
[실계정 자료의 저장](../testing/integration.md#네이버-실계정에서-개인-저장까지)은 격리 DB에서 확인했다. 운영 배포, 추천과 화면 구현은 보류한다.

### 확인한 범위

- [x] 1~2. [DB 연결 반환](../../backend/tests/database-transaction.test.ts)과 [작업자 종료](../../backend/tests/run-jobs.test.ts)를 공통 처리한다.
- [x] 3. [전송 업무와 SQL](../architecture/module-layout.md)을 분리하고 [임대 회수·취소](../../backend/tests/integration/transfer-operations/import-lease-cancel.test.mjs)를 검사한다.
- [x] 4. [개인 저장·선택 복원·목록 순서](../../backend/tests/integration/library-queries/personal-places.test.mjs)와 [공개 복사 범위](../../backend/tests/integration/public-collection-discovery.test.mjs)를 검증한다.
- [x] 5. [개인 저장 API](../../backend/tests/integration/library-queries/personal-places-http.test.mjs)에서 회원 권한, 동시 수정, 페이지 경계, 제외와 선택 복원을 검증했다.
- [x] 5. [두 회원 동시 저장](../data/2026-12-25-database-review.md#새-개인-장소-db에서-확인한-범위)에서 태그·평가·글·공개 복사·내보내기를 대조했다. [검색과 전송 설정](../architecture/module-layout.md)을 분리하고 [서버 시작과 종료](../../backend/tests/integration/database-migrations.test.mjs)를 확인했다.
- [x] 6. [네이버 승인과 저장](../../backend/tests/integration/transfer-operations/naver-personal-import.test.mjs)에서 미승인·취소·변조를 차단하고 공용 변경과 확인 예약이 0건임을 확인했다.
- [x] 6. [여러 목록과 원본 ID](../../backend/tests/integration/transfer-operations/one-shot-import-materialization.test.mjs)를 구분하고 [2,000건 순서와 SQL 호출 수](../data/2026-12-25-database-review.md#네이버-목록을-미리-보는-데-필요한-sql)를 대조했다.
- [x] 6. [공유 링크 수집](../testing/integration.md#가져오기에서-어디까지-확인하는가)에서 짧은 페이지와 목록 ID 불일치, 2,000건의 복구·승인·저장 순서를 검증했다.

### 목록 연동에서 먼저 확인할 것

- [x] [회원 PC 일회성 수집](../../apps/member-connector/README.md#회원-pc에서-한-번-가져오기)과 승인 후 개인 저장을 모의 응답과 임시 DB로 확인했다.
- [x] [네이버 실계정](../testing/integration.md#네이버-실계정에서-개인-저장까지)에서 로그인 후 전체 목록을 수집하고 승인한 소속과 저장 결과를 대조했다.
- [x] [재가져오기 변경 선택](../domain/personal-library.md#다시-가져온-내용이-다르면)을 회원 PC와 서버에서 검사한다. 웹에서 변경·복원 후보를 선택하는 화면은 보류한다.
- [x] [승인 전 미리보기](../domain/personal-library.md#다시-가져온-내용이-다르면)의 신규·기존·변경·복원 후보를 실제 저장과 대조했다.
- [x] [두 회원 동시 처리](../data/2026-12-25-database-review.md#두-회원이-각-20개-목록을-동시에-가져온-결과)에서 2,000건씩 저장하고 초안 SQL 호출 수를 줄였다.
- [x] [네이버 후속 검사](../testing/integration.md#네이버-실계정에서-개인-저장까지)에서 비공개 목록과 재승인 결과를 대조했다.

### Google 지도 연동

- [x] [Google 목록과 댓글](../integrations/saved-place-web-import-feasibility.md#google-지도와-파일에서-읽는-범위)은 합성 파일과 DB로 검증했다. [링크와 CSV](../../backend/src/modules/transfers/tests/google-maps.test.ts)는 크기와 누락을 검사한다.
- [x] [한국어 Google Takeout 표본](../testing/integration.md#한국어-google-takeout-저장-대조)으로 장소·목록·메모와 반출을 대조했다.
- [x] [Google 지도 게스트 창](../testing/integration.md#google-지도-게스트-창에서-zip-없이-가져오기)에서 목록과 메모를 읽어 개인 저장까지 대조했다.
- [x] [Google 지도 개별 저장](../testing/integration.md#한국어-google-takeout-저장-대조)은 반출한 장소 한 곳을 비공개 목록에 저장한 뒤 다시 열어 대조했다.
- [x] [Google 지도 PC 명령](../../apps/member-connector/README.md#google-지도를-zip-없이-읽는-시험)을 기존 승인 경로에 연결하고 격리된 시험에서 확인했다.

### 실계정과 운영 환경에서 남은 확인

- [ ] [일반 Chrome 연결](../testing/integration.md#google-지도-pc-명령의-검증-범위)은 배포 전에 별도 시험 환경에서 실계정으로 검증한다.
- [ ] [네이버 메모·댓글](../testing/integration.md#네이버-실계정에서-개인-저장까지)이 있는 실계정 표본을 확보하면 원문과 항목별 연결을 대조한다.
- [ ] [네이버 공유 링크](../integrations/saved-place-web-import-feasibility.md#네이버에서-지금-가능한-범위)는 허용 범위를 확인하고 [수집 작업자](../operations/worker-runtime.md#웹-목록-수집)와 API로 전체 수·순서·개인 저장 결과를 대조한다.
- [ ] [네이버 내보내기](../integrations/saved-place-web-import-feasibility.md#어떻게-내보내는가)는 개인 전용 목록에서 허용된 장소 링크만 내보내고 링크 열기와 외부 저장 확인을 분리한다.

### 7~8단계에서 검색과 공용 검증을 분리한다

- [x] 7. [개인 메뉴](../integrations/menu-search.md)는 회원 확인만 기록하고, 메뉴 검색의 중복·메모 오탐·다른 회원 노출을 검사한다.
- [x] 7. [실제 식당 100곳](../data/2026-12-26-menu-coverage.md)의 과거 메뉴 후보를 PostgreSQL에서 집계했다.
- [ ] 7. [외부 메뉴](../integrations/menu-search.md#어떤-출처부터-쓰는가)는 허용된 지점별 자료로 별칭·현재 판매·유효 기한을 대조한다.
- [x] 7. [개인 검색](../data/personal-places.md)에서 목록·태그·지역·분류·메뉴·방문·평점을 조합하고 중복 없이 이어 읽는다.
- [ ] 메뉴 상세 수집과 다국어 별칭은 첫 출시 이후로 미룬다.
- [ ] 8. [확인 작업](../domain/ingestion-and-resolution.md#저장-후-확인-작업을-선별하는-목표-흐름)을 출처·장소 ID별 하나로 제한하고 임대 중단·권리 만료를 재현한다.
- [ ] 8. [공용 연결](../domain/canonical-place.md)을 식별자별 하나로 제한하고 이전·폐업·ID 재사용과 [변경 순서](../data/2026-12-25-database-review.md)를 대량 재생한다.

### 추천 재개 후 확인할 것

- [ ] [AI 추천](../integrations/ai-orchestrator.md)이 비거나 늦거나 허용 밖 ID를 주면 같은 조건의 검색으로 돌아간다.
- [ ] 9. [참여자 추천](../domain/sharing-and-recommendation.md)의 소수 집단 비노출, 반복 저장 중복 제거, 철회 후 재계산을 확인하고 출시를 결정한다.

## 언제 병행하고 언제 멈추는가

| 시점 | 판단 |
|---|---|
| 화면 작업 | 보류한다. 재개할 때 [가져오기 화면의 출처 타입](../../apps/web/src/features/data-transfer-settings/data-transfer-settings-model.ts)에 `member-capture`를 대조한 뒤 선택 복원과 기록 검색을 연결한다 |
| 외부 연동 | [수집 허용 범위](../integrations/saved-place-web-import-feasibility.md)와 운영 연결은 실계정 시험과 별도로 확인한다. 외부 자동 쓰기는 보류한다 |
| 원본 키 부족 | 이름만으로 합치지 않는다. 미리보기에서 회원이 중복을 확인한다 |
| 부분 실패 | 확정된 묶음은 보존한다. 실패한 묶음만 같은 키로 재시도한다. 공용 조회나 추천이 개인 저장을 막으면 해당 연동을 끈다 |
| 실제 계정·공용 발행 | 이용 조건, 저장 기간과 비용을 정하기 전에는 켜지 않는다. [기존 수집 자료](../operations/development-storage.md)는 별도 판단한다 |

## 각 단계에서 함께 점검할 코드

| 단계 | 변경할 경계 | 통과 기준 |
|---|---|---|
| 7 | [검색 갱신](../../backend/src/modules/search/adapters/persistence/postgres-canonical-catalog-projection.ts)의 장소·지역·분류 직접 조회를 소유 모듈로 옮긴다 | 같은 버전 재생 결과가 같다. 다른 스키마 직접 조회를 검사로 막는다 |
| 7 | 회원·목록·순서·개인 ID와 회원·태그·개인 ID 순의 [인덱스](../data/postgresql-postgis.md)를 시험한다 | 페이지 토큰을 회원과 조건에 묶고 마지막 키에서 이어 읽는다 |
| 8 | [수집 업무와 계약](../../backend/src/modules/ingestion/application/)을 수집·확인·재처리 단위로 검토한다 | 작업별 임대와 복구 담당자가 하나다. 확인 시각과 유효 기한, 다음 시도와 실패 사유를 구분한다 |
