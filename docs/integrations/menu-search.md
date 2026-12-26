# 내 목록에서 실제 메뉴로 찾기

회원이 자기 목록의 장소에 확인한 메뉴를 기록하고 검색하는 API가 있다(`source-only`).
개인 메뉴는 PostgreSQL에서 검색한다. [실제 식당 100곳의 표본 검사](../data/2026-12-26-menu-coverage.md)에서 과거 메뉴 후보를 대조했다.
외부 메뉴의 자동 수집과 공용 반영은 설계 단계다.

```mermaid
sequenceDiagram
  participant U as 회원
  participant L as 개인 보관함
  participant Q as 확인 작업자
  participant M as 지점 메뉴
  U->>L: confirm-menu · 내 목록의 라멘집에 시오 라멘 기록
  L-->>U: 메뉴 확인 접수
  U->>L: query · menu · 시오라멘
  L-->>U: 내 활성 목록의 일치 장소 · 표기 · 확인일
  opt 계획 · 허용된 출처와 지점이 확인됨
    L->>Q: 장소 ID · 같은 요청은 한 번만
    Q->>M: 유효한 메뉴가 있는지 확인
    alt 자료 없음 또는 기한 만료
      Q->>Q: 허용한 자료만 확인
      alt 지점과 메뉴 일치
        Q->>M: 변경한 메뉴와 확인일 기록
      else 차단 또는 실패
        Q-->>Q: 미확인 유지
      end
    else 기존 메뉴 유효
      M-->>Q: 재수집 생략
    end
    U->>L: 내가 볼 수 있는 지점에서 메뉴 검색
    L->>M: 볼 수 있는 지점과 근거 대조
    M-->>L: 지점별 메뉴와 확인일
    L-->>U: 개인 기록과 지점별 근거를 구분
  end
```

## 장소 분류와 판매 메뉴가 다른 이유

| 현재 확인한 자료 | 검색에서 생기는 차이 |
|---|---|
| [개인 조회](../../backend/src/modules/library/adapters/persistence/personal-places/queries.ts)는 이름과 메모를 찾는다 | 메모에 ‘시오라멘 없음’이 있어도 글자만 일치한다. 판매 메뉴에 포함하지 않는다 |
| [기본 분류](../../backend/src/modules/taxonomy/adapters/product-catalog/product-taxonomy.ts)에 시오라멘은 있고 지로라멘은 없다 | 한 식당에서 둘 다 팔 수 있다. 식당에 분류 하나를 붙여서는 메뉴를 알 수 없다 |
| [기존 상세 확인](../../backend/src/modules/providers/adapters/naver/traceforge-place-detail-source.ts)은 구조화한 메뉴를 반환하지 않는다 | [과거 전국 수집](korea-place-catalog-collection-plan.md)에서도 메뉴를 제외했다. 이전 DB 복구로 해결되지 않는다 |

## 어떤 출처부터 쓰는가

| 우선순위 | 범위와 방법 | 사용 조건 |
|---|---|---|
| 1. 회원 입력 | 직접 쓴 메뉴명이나 본인이 올린 메뉴판에서 본문을 읽고 후보를 보여 준다 | 본인이 확인한 항목만 개인 기록에 둔다. 다른 회원에게 전파하지 않는다 |
| 2. 점주 제공 | 지점별 메뉴 파일·수정 알림·허가받은 홈페이지의 [MenuItem](https://schema.org/MenuItem)을 먼저 읽는다 | 수집·저장·검색 표시가 각각 허용된 지점만 쓴다. 이미지와 설명은 기본 보관 대상에서 뺀다 |
| 3. 공공 자료 | [영등포구 다국어 메뉴](https://www.data.go.kr/data/15076743/fileData.do)는 식당별 메뉴명과 가격을, [종로구 모범음식점](https://www.data.go.kr/data/3054122/fileData.do)은 주메뉴를 제공한다 | 전자는 일회성이고 후자는 일부 업소의 대표 메뉴다. 과거 표기와 현재 판매를 구분한다 |
| 4. 제휴 자료 | 메뉴 변경분을 받을 수 있는 점주·주문·POS 사업자와 지점 키, 갱신·삭제 조건을 정한다 | 장기 저장·파생 검색·비용·종료 시 회수 조건이 합의된 경우에만 사용한다 |

### 먼저 대조할 두 경로

| 경로 | 확인한 기능 | 검증할 조건 |
|---|---|---|
| [서울관광재단 음식관광 API](https://seoul.openapi.redtable.global/) | [명세](https://seoul.openapi.redtable.global/front/docs/openAPI_docs_seoul.pdf)의 `RSTR_ID`로 지점과 한국어 메뉴를 연결하고 `MENU_ID`·`MENU_NM`·`MENU_PRICE`를 대조한다 | 토큰 발급 후 허용된 표본으로 최근성·지점 일치율과 메뉴 누락을 측정한다. 명세 작성 연도는 현재 판매 증거가 아니다 |
| [토스플레이스 POS 연동](https://docs.tossplace.com/guide/pos-integration/open-api/intro.html) | 앱을 설치한 매장의 [상품과 옵션](https://docs.tossplace.com/reference/open-api/catalog.html)을 읽고 생성·수정·삭제 알림을 받는다 | 매장별 권한과 검색·보존 계약을 먼저 확인한다. `merchantId`로 지점을 구분하고 같은 웹훅은 한 번만 처리한다 |

[개인 메뉴 API](../api/public-http-v1.md#개인-장소를-저장하고-다시-선택하는-순서)는 직접 확인한 표기와 확인일을 조회한다.
‘시오 라멘’과 ‘시오라멘’은 같은 검색어로 처리한다. ‘먹어 보고 싶다’라는 댓글은 이 조회의 입력에 들어가지 않는다.
서버에서 개발자 계정으로 전국 지도를 순회하는 방식은 채택하지 않는다. 검색 허용과 최신성 확인이 가능한 지점부터 보강한다.

2026-12-25에 확인한 공공 자료만으로는 전국 음식점의 현재 메뉴를 보장할 수 없다.
[네이버 자동화 정책](https://policy.naver.com/rules/disclaimer.html)은 허용된 범위를 명시한다. 로그인 성공, 공개 링크, 서버의 가상 PC는 수집·재사용 권한을 증명하지 않는다.
[Google Places 저장 정책](https://developers.google.com/maps/documentation/places/web-service/policies)에서 장소 ID 예외는 메뉴 본문으로 확대할 수 없다.
[Business Profile 메뉴 조회](https://developers.google.com/my-business/reference/rest/v4/accounts.locations/getFoodMenus)는 관리 권한이 필요하며 [외부 색인과 보관](https://developers.google.com/my-business/content/policies)에도 제한이 있다.

## 서버는 어떤 장소를 확인하는가

1. [개인 저장 확정](../domain/ingestion-and-resolution.md#저장-후-확인-작업을-선별하는-목표-흐름)과 동시에 허용된 식별자만 전달할 기록을 남긴다. 수집 지연이 개인 저장을 막지 않는다.
2. 지점이 불분명하면 보류한다. 이름이 같은 다른 지점, 이전·폐업 후 재사용된 ID를 자동으로 합치지 않는다. 개인 메모·목록명은 외부로 보내지 않는다.
3. 현재 근거가 유효하면 재사용한다. 최초 확인·기한 만료·점주 변경 통지만 예약한다. 같은 출처·지점·확인 목적의 대기 또는 실행 작업은 하나만 둔다.
4. 허용된 일괄 파일과 변경 알림을 우선한다. 개별 방문이 필요한 경우에만 허용한 주소를 읽는다. 출처별 동시 실행 수·요청량·일일 비용이 한도에 닿으면 멈춘다.
5. 메뉴명·가격·판매 상태의 변화를 비교해 변경분만 반영한다. 일부 메뉴만 받은 경우에는 누락된 항목을 판매 종료로 바꾸지 않는다. 권한 철회 시 원문과 파생 색인을 함께 회수한다.

[현재 작업 큐](../../backend/src/modules/ingestion/adapters/persistence/postgres-provider-place-details.ts)의 임대와 중복 방지를 재사용한다.
[기존 응답 해석](../../backend/src/modules/providers/adapters/naver/traceforge-place-detail-source.ts)은 접근 거부도 일시적 장애로 볼 수 있다.
도입 전에 권한 거부·추가 인증은 출처를 중지하고, 요청 제한은 재개 가능 시각까지 보류하며, 일시 장애만 제한적으로 재시도한다.

## 무엇을 한 번만 저장하는가

| 소유 모듈 | 남길 자료 | 제한 |
|---|---|---|
| `library` | 회원·개인 장소·직접 확인한 메뉴 | 다른 회원의 검색이나 공용 발행에 쓰지 않는다 |
| `providers`와 `ingestion` | 출처·지점 키, 확인 시각·유효 기한, 허용 용도·변경 지문 | 원문은 허용 기간만 둔다. [관측과 후보](../../backend/src/modules/ingestion/application/run-provider-place-detail-worker.ts)에 같은 메뉴판을 복제하지 않는다 |
| `resolution`과 `places` | 검증한 지점별 메뉴 ID, 원표기와 선택 가격·통화, 상태와 근거 참조 | 새 근거가 충돌하면 검토한다. 메뉴명 하나로 서로 다른 크기·구성을 합치지 않는다 |
| `taxonomy` | 표기 변형·언어와 검토한 음식 분류 | 스타일과 맛을 별도 속성으로 두고 한 메뉴가 둘을 가질 수 있게 한다 |
| `search` | 조회에 필요한 메뉴 ID·검색어·지점 ID와 근거 버전 | 허용된 지점만 색인한다. 조회마다 회원이 볼 수 있는 개인 ID와 교집합을 구한다 |

## 첫 검색은 PostgreSQL로 검증한다

[개인 메뉴 조회](../../backend/src/modules/library/adapters/persistence/personal-places/menus.ts)는 회원과 정규화한 이름으로 조회하고 현재 속한 목록을 확인한다.
아래 표는 별칭과 속성을 추가할 때 적용할 기준이다.

| 검색어 | 포함 | 자동으로 포함하지 않는 경우 |
|---|---|---|
| 지로라멘 | 지로 라멘, 검토한 ‘지로계 라멘’과 ‘二郎系ラーメン’ | 상호에 ‘지로’만 있음. 돈코츠·숙주라는 재료 정보만 있음 |
| 시오라멘 | 시오 라멘, ‘塩ラーメン’, 검토한 소금라멘 | 시오야키, 판매 종료, 메모 속 부정문 |
| 지로 + 시오 | 한 메뉴에 두 속성이 모두 확인됨 | 한 지점의 서로 다른 두 메뉴에 하나씩만 해당함 |

개인 표기는 띄어쓰기·문자 폭을 정규화해 비교한다. 여러 언어의 별칭과 스타일·맛 조합은 지점별 근거를 붙일 때 검증한다.
긴 부분 검색은 [pg_trgm](https://www.postgresql.org/docs/current/pgtrgm.html)을 비교한다. 세 글자 묶음을 추출할 수 없는 패턴은 전체 색인을 읽을 수 있다.
같은 가게를 여러 목록에 저장해도 결과는 한 번만 보여 주고, 일치한 메뉴·출처 종류·확인일을 함께 준다.
현재 판매 근거가 만료된 곳은 ‘과거 확인’, 근거가 없는 곳은 ‘미확인’으로 둔다.

| 전환 판단 | 먼저 검증할 것 |
|---|---|
| 기본 검색 | 지점 구분, 오탐·누락, 유효한 메뉴가 있는 지점의 비율, 회원 간 노출 0건 |
| Elasticsearch | 동일 표본에서 인덱스와 쿼리를 조정한 뒤에도 목표 응답시간이나 다국어 검색 품질에 미달할 때 비교한다 |
| RAG | 문장형 질문이 필요할 때 검증한 메뉴와 근거를 찾은 뒤 설명에만 사용한다. 없는 판매 정보를 생성하지 않는다 |

표본 시험은 허용된 두 지역의 식당과 지점이 여러 개인 라멘집을 섞는다.
개인 메뉴만 있는 경우, 중복 저장, 기간 만료, 가격 변경, 부분 갱신과 철회도 넣는다.
정확도와 별도로 지점당 저장량·외부 요청 수·검색 지연의 95백분위수를 측정한다.
