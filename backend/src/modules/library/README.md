# 개인 보관함 모듈

목록 소속과 순서, 태그, 개인 평가와 변경 이력을 관리한다. 가져오기와 공개 복사의 출처도 여기에 둔다.

| 확인할 내용 | 시작 위치 |
|---|---|
| 개인 저장과 조회를 어디서 받는가 | [요청과 응답](../../../../docs/api/public-http-v1.md#개인-장소를-저장하고-다시-선택하는-순서) · [HTTP 등록](transport/http/register-personal-places-http.ts) |
| 목록에서 뺐다가 다시 가져오면 어떻게 되는가 | [개인 보관함 규칙](../../../../docs/domain/personal-library.md) · [개인 명령](application/personal-places/commands.ts) |
| 같은 요청을 재시도하거나 동시에 수정하는 경우 | [명령 결과](adapters/persistence/postgres-library-operation-receipts.ts) · [버전 대조](application/collection-version.ts) |
| 여러 목록을 합치거나 조건에 맞는 일부를 옮기는 방법 | [선택과 변경](adapters/persistence/personal-places/compose.ts) · [검색 조건](adapters/persistence/personal-places/find.ts) |
| 공유와 복사에 포함되는 항목 | [공용 지점](adapters/persistence/canonical-items.ts) · [회원이 지정한 공유용 이름](adapters/persistence/personal-places/shared.ts) |
| 외부 목록을 저장하는 경로 | [전송 모듈](../transfers/README.md) · [소속과 출처 쓰기](adapters/persistence/postgres-imported-collection-materializer.ts) |
| 공개 권한과 숨김 | [공개·복사 규칙](../../../../docs/domain/sharing-and-recommendation.md) · [공개 조회 검사](../../../tests/integration/public-collection-discovery.test.mjs) |

## 목록과 지도에서 지킬 기준

| 조건 | 동작 |
|---|---|
| 목록·검색어·태그·별점·지역·분류가 바뀜 | 두 조회에 같은 조건을 쓴다. 회원, 조건 또는 순서가 달라지면 이전 페이지 토큰을 거절한다 |
| 좌표 누락 또는 많은 결과 | 좌표 없는 수를 따로 알린다. 겹치는 장소는 묶어서 표시한다 |
| 지도 실패 또는 일부 후보 집계 | 일반 목록과 검색을 유지한다. 표본으로 전체 건수를 단정하지 않는다 |

[장소 요약](../search/README.md)은 조립할 때 조회 계약으로 주입한다. 개인 검색은 [버전이 있는 읽기 뷰](../../../migrations/000073_personal_search.ts)로 공개 필드와 방문을 읽는다.
[방문](../visits/README.md)과 [글](../writing/README.md)은 각 모듈이 소유한다.
