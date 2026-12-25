# 공용 장소 모듈

[장소 ID와 공개 정보](../../../../docs/domain/canonical-place.md)를 관리한다.
출처별 원문 해석과 판단 근거는 [수집](../ingestion/README.md)에서 받아 조립 계층이 공개 명령으로 전달한다.

## 상세 조회에서 어떤 값을 반환하는가

[상세 조회](application/read-place-detail.ts)는 이전 ID를 따라가서 공용 프로필과 검색 문서를 확인한다.
조립 계층이 공개 조회와 회원별 보관함·방문 조회를 제공한다.

| `GET /v1/places/{placeId}`의 조건 | 결과 |
|---|---|
| 공용 자료 준비 | 이름·지역·좌표와 분류·근거 시각을 보낸다. 권한이 있는 회원에게만 본인 상태와 방문 요약을 더한다 |
| 익명이며 공용 자료 지연 | 재시도할 수 있는 `503`을 준다 |
| 권한 있는 회원이며 지연 | ID와 개인 상태를 `pending`으로 반환한다. 개인 기록은 계속 쓸 수 있다 |
| 제공된 인증이 잘못됨 | 익명으로 바꿔 처리하지 않고 거절한다 |
| 좌표 없음 | 이름은 유지하고 좌표는 `null`로 둔다. 주소를 지역명으로 대신 쓰지 않는다 |

`place-detail.v1`은 동결했다. v2의 `personalState.sourceObservedPlace`는 본인 원본에 있는 이름과 좌표다.
상세 작업의 실행 여부와 무관하며 다른 회원의 응답에 넣지 않는다.
[두 버전의 조회 검사](tests/place-detail.test.ts) · [본인 원본 검사](../../../tests/integration/imported-place-fulfillment.test.mjs)

## 어떤 근거로 발행하는가

| 입력 | 지킬 제약 |
|---|---|
| 판정 명령 | 판정 ID와 출처, 정책 버전·발생 시각·내용 지문을 보존한다. 재전송과 내용을 바꾼 충돌을 구분한다 |
| `catalog-fact-assertion-batch.v1` | `batchId`와 기록 시각, 최대 256개 근거를 받는다. 대상은 `provider-identity` 또는 `canonical-place`다 |
| 한 묶음 | 대상·관측 ID·시각과 권리 버전이 같아야 한다. 신뢰도는 소수 셋째 자리까지다. 기록 시각은 관측보다 빠를 수 없다 |
| 공개할 값 | 이름은 필수다. 주소·위치·영업 상태, 전화·웹사이트·영업시간 등 선택한 값마다 `sourceAssertionId`를 남긴다 |
| 분류와 지역 | 분류는 `primary·secondary·attribute`, 지역은 `primary·ancestor·alternate`를 쓴다. 키·버전 중복과 둘 이상의 대표 항목을 막는다 |
| 미디어 | 출처 주소와 크기, 권리·기한·표기 조건을 근거로 남긴다. 공개 버전은 중복 없는 미디어 참조와 근거만 선택한다 |
| 발행 명령 | 예상 개정 번호·정책 버전·이유와 정렬한 전체 근거 ID를 전달한다. 주체는 신뢰한 호출 경계가 `policy` 또는 `reviewer`와 제한된 참조로 주입한다 |
| 처리 결과 | `accepted`·`rejected`와 거부 사유, `applied`·`replayed`를 구분한다. 현재 정보에 ID 상태·정책 버전·발행 시각을 담는다 |

[저장소](adapters/persistence/README.md) · [공용 정보 검사](../../../tests/integration/canonical-place-knowledge.test.mjs) · [검색 누락 진단](../../../../docs/operations/import-catalog-gap.md)

[목록에서 관측한 기본 정보](../../entrypoints/catalog/provider-listed-place-contribution.ts)는 개인 저장 전에 발행될 수 있다.
개인 별칭은 공용 이름으로 추정하지 않는다. [목표 순서](../../../../docs/domain/ingestion-and-resolution.md#저장-후-확인-작업을-선별하는-목표-흐름)와 구분한다.
