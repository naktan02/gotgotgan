# 곳곳간 개발 순서

공용 장소가 비어 있어도 한 사람이 자기 목록에서 갈 곳을 고르면 첫 출시 목표를 충족한다.
[저장 순서 결정](../adr/0027-personal-place-first.md) · [성공 지표](../product/vision-and-scope.md)

```mermaid
flowchart TD
  subgraph verified["서버 코드와 일회용 DB에서 확인"]
    A["1~3 · 공통 처리<br/>작업자와 DB"] -->|"✅ 권한 · 재시도"| B["4~5 · 개인 저장<br/>방문 기록"]
    B -->|"✅ 선택 승인"| C["6 · 지도 가져오기"]
    C -->|"✅ 개인 ID와 원본 소속 유지"| D["7 · 개인 검색<br/>목록 편집"]
    D -->|"✅ 공개 항목 선택"| E["공유와 비공개 복사"]
    D -->|"✅ 이름과 좌표 별도 선택"| F["Google 반출"]
    C -->|"✅ 신규 · 기한 경과 ID"| Q["8 · 공용 확인"]
  end
  C -->|"✅ 배포 전에 재점검"| G["운영 권한 확인"]
  Q -.->|"❌ 허용 기간 밖"| P["개인 저장만 유지"]
  D -.->|"❌ 재개 결정 전"| H["화면 · 추천 보류<br/>메뉴 상세 보류"]
  style verified fill:#e1f4ec,stroke:#79bba4,color:#124f43
  style P fill:#fff2ee,stroke:#da8975
  style H fill:#fff2ee,stroke:#da8975
```

## 첫 출시 서버에서 어디까지 동작하는가

1~8단계는 서버 코드와 일회용 DB에서 확인했다(`source-only`).
[서비스 흐름](../product/vision-and-scope.md)에서 네이버는 공유 링크와 회원 PC의 일회성 로그인 모두 [승인 후 개인 저장](../domain/ingestion-and-resolution.md)으로 이어진다.
[실계정 자료의 저장](../testing/integration.md#네이버-실계정에서-개인-저장까지)은 격리 DB에서 확인했다. 운영 배포와 화면·추천·메뉴 상세 수집은 보류한다.

### 확인한 범위

- [x] 1~2. [DB 연결 반환](../../backend/tests/database-transaction.test.ts)과 [작업자 종료](../../backend/tests/run-jobs.test.ts)를 공통 처리한다.
- [x] 3. [전송 업무와 SQL](../architecture/module-layout.md)을 분리하고 [임대 회수·취소](../../backend/tests/integration/transfer-operations/import-lease-cancel.test.mjs)를 검사한다.
- [x] 4. [개인 저장·선택 복원·목록 순서](../../backend/tests/integration/library-queries/personal-places.test.mjs)와 [공개 복사 범위](../../backend/tests/integration/public-collection-discovery.test.mjs)를 검증한다.
- [x] 5. [개인 저장 API](../../backend/tests/integration/library-queries/personal-places-http.test.mjs)에서 회원 권한, 동시 수정, 페이지 경계, 제외와 선택 복원을 검증했다.
- [x] 5. [두 회원 동시 저장](../data/2026-12-25-database-review.md#새-개인-장소-db에서-확인한-범위)에서 태그·평가·글·공개 복사·내보내기를 대조했다. [검색과 전송 설정](../architecture/module-layout.md)을 분리하고 [서버 시작과 종료](../../backend/tests/integration/database-migrations.test.mjs)를 확인했다.
- [x] 6. [네이버 승인과 저장](../../backend/tests/integration/transfer-operations/naver-personal-import.test.mjs)에서 미승인·취소·변조를 차단하고 저장 전에는 확인 요청이 생기지 않는지 확인했다.
- [x] 6. [여러 목록과 원본 ID](../../backend/tests/integration/transfer-operations/one-shot-import-materialization.test.mjs)를 구분하고 [2,000건 순서와 SQL 호출 수](../data/2026-12-25-database-review.md#네이버-목록을-미리-보는-데-필요한-sql)를 대조했다.
- [x] 6. [공유 링크 수집](../testing/integration.md#가져오기에서-어디까지-확인하는가)에서 짧은 페이지와 목록 ID 불일치, 2,000건의 복구·승인·저장 순서를 검증했다.

### 네이버와 재가져오기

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

### 7단계에서 확인한 개인 보관함

| 사용자가 하는 일 | 검증한 조건 |
|---|---|
| [개인 장소 검색](../data/personal-places.md#여러-조건을-함께-검색할-때) | 여러 목록·메뉴·거리·지역·분류·평가·태그·방문을 조합한다. 다른 회원이나 다른 조건에 페이지 토큰을 쓰면 거절한다 |
| [저장 정보 수정과 방문 기록](../api/public-http-v1.md#개인-장소에-방문을-기록하는-방법) | 다른 목록에서 바꾼 메모를 보호한다. 같은 방문을 다시 보내도 한 번만 센다 |
| [합치기와 분리](../domain/personal-library.md#내-목록-합치기와-분리) | 두 목록의 같은 개인 ID는 한 번 담는다. 같은 이름의 다른 장소를 유지하고 동시 이동 중 하나만 반영한다 |
| [공유와 복사](../../backend/tests/integration/library-queries/personal-search.test.mjs) | 20곳만 미리 본 뒤에도 2,000곳을 원래 순서대로 복사했다. 철회 뒤에는 새 복사를 막는다 |
| [Google 내보내기](../../apps/member-connector/README.md) | 원본 참조가 없는 장소의 좌표와 이름은 따로 선택한다. 실제 저장은 Google 지도에서 확인한다 |

[검색 갱신](../../backend/src/modules/search/README.md)은 출처별 읽기 뷰를 사용한다.
[조회 계획](../../backend/tests/integration/library-queries/library-query-plans.test.mjs)에서는 기존 회원·태그·장소 인덱스를 재사용한다.

### 8단계에서 확인한 처리와 운영 전 점검

- [x] [기존 상세 확인 작업](../../backend/tests/integration/provider-place-details.test.mjs)에서 같은 출처·지점의 동시 예약, 임대 만료, 재획득과 이전 작업자의 쓰기 거절을 검사했다.
- [x] [개인 저장 후 공용 확인](../../backend/tests/integration/personal-verification.test.mjs)에서 두 회원의 중복 저장, 재확인 경계, 마지막 소속 제외·복원과 권한 만료를 대조했다.
- [x] Google의 모의 응답에서 Place ID 일치와 불일치를 구분했다. [출처별 결과](../domain/ingestion-and-resolution.md#저장-후-확인-작업을-선별하는-목표-흐름)를 공용 발행과 분리했다.
- [ ] [운영 권한](../operations/worker-runtime.md#개인-저장-뒤-어떤-장소를-확인하는가)이 확보되면 실제 지도와 실행기에서 응답·차단·사용량을 대조한다.
- [ ] [공용 연결](../domain/canonical-place.md)에서 이전·폐업·ID 재사용과 [변경 순서](../data/2026-12-25-database-review.md)를 대량 재생한다.
- [ ] [메뉴 상세](../integrations/menu-search.md)는 지점별 출처와 현재 판매 여부가 확인되면 재개한다. [식당 100곳의 과거 후보](../data/2026-12-26-menu-coverage.md)는 검색에 넣지 않는다.

### 추천 재개 후 확인할 것

- [ ] [AI 추천](../integrations/ai-orchestrator.md)이 비거나 늦거나 허용 밖 ID를 주면 같은 조건의 검색으로 돌아간다.
- [ ] 9. [참여자 추천](../domain/sharing-and-recommendation.md)의 소수 집단 비노출, 반복 저장 중복 제거, 철회 후 재계산을 확인하고 출시를 결정한다.

## 언제 병행하고 언제 멈추는가

| 시점 | 판단 |
|---|---|
| 화면 작업 | 보류한다. [화면의 출처 타입](../../apps/web/src/features/data-transfer-settings/data-transfer-settings-model.ts)에 [서버의 `member-capture`](../../packages/contracts/src/transfers/imports/index.ts)가 빠져 웹 타입 검사에서 `TS2322`가 발생한다. 재개할 때 두 계약을 맞춘 뒤 선택 복원과 기록 검색을 연결한다 |
| 외부 연동 | [수집 허용 범위](../integrations/saved-place-web-import-feasibility.md)와 운영 연결은 실계정 시험과 별도로 확인한다. 외부 자동 쓰기는 보류한다 |
| 원본 키 부족 | 이름만으로 합치지 않는다. 미리보기에서 회원이 중복을 확인한다 |
| 부분 실패 | 확정된 묶음은 보존한다. 실패한 묶음만 같은 키로 재시도한다. 공용 조회나 추천이 개인 저장을 막으면 해당 연동을 끈다 |
| 실제 계정·공용 발행 | 이용 조건, 저장 기간과 비용을 정하기 전에는 켜지 않는다. [기존 수집 자료](../operations/development-storage.md)는 별도 판단한다 |
