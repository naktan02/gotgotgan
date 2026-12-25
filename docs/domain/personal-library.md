# 개인 보관함

[개인 장소 설계안](../data/personal-places.md)은 공용 ID가 없는 장소를 저장할 수 있게 한다. 아래는 기존 목록의 동작이다.

곳곳간에서 즐겨찾기의 기준은 **회원 소유 Collection membership**이다.
별도 `saved`/`wanted` boolean은 새 제품 모델의 정본이 아니다.

한 Place는 여러 Collection에 동시에 들어갈 수 있다.

## 다시 가져올 때 누가 복원을 결정하는가

```mermaid
stateDiagram-v2
    state "목록에 포함" as Saved
    state "목록에서 뺌" as Removed
    state "별도 복원 후보" as Review
    [*] --> Saved : 처음 저장
    Saved --> Removed : 회원이 제외
    Removed --> Review : 같은 목록에서 다시 발견
    Review --> Saved : 체크한 항목만 일괄 복원
    Review --> Removed : 미선택 또는 취소
```

| 조건 | 새 보관함의 규칙 |
|---|---|
| 같은 회원의 같은 목록에 다시 등장 | 이전에 뺀 곳만 별도로 모은다. 여러 곳을 선택할 수 있다. 복원 후 다시 빼도 다음에 다시 묻는다 |
| 다른 목록에도 포함 | 그 목록은 유지한다. 장소는 기본 추천 후보에 남는다 |
| 마지막 목록에서 제외 | 기본 추천에서 뺀다. 메모나 방문이 있으면 기록 검색으로 찾을 수 있다 |
| 원본에서만 사라짐 | 회원의 삭제 의사로 간주하지 않는다. 개인 기록을 자동 삭제하지 않는다 |

## 무엇을 바꿀 수 있는가

| 공개 계약 | 역할 |
|---|---|
| `PersonalLibraryWorkspace` | 목록과 그 안의 장소를 페이지로 읽는다. 공용 이름과 위치는 조립 계층이 제공한다 |
| `PlaceFiling` | 선택한 여러 목록 소속을 한 번에 바꾼다. 아직 읽지 않은 소속은 보존한다 |
| `CollectionOrder` | `first`·`last` 또는 `before`·`after`로 순서를 지정한다. DB의 `position`을 노출하지 않는다 |
| `ImportedCollectionMaterializer` | 외부 목록과 가져온 출처를 기록한다 |
| `PublishedCollectionExchange` | 공개 설정과 복사를 처리한다 |
| `PersonalRatingLedger` | 개인 별점과 비공개 변경 이력을 관리한다 |

보관함은 태그와 순서도 소유한다. 외부 서비스 어댑터와 관리자가 이 테이블을 직접 수정하지 않는다.
방문은 visits, 글은 writing, 장소 사실은 places, 검색 문서는 search가 맡는다.

## 동시에 수정하거나 응답을 잃으면

| 조건 | 결과 |
|---|---|
| 목록 또는 별점의 버전이 달라짐 | 변경을 거부하고 충돌을 반환한다 |
| 같은 명령 ID와 같은 내용 | 기존 결과를 사용한다. 소속과 별점 이력은 중복되지 않는다 |
| 같은 명령 ID에 다른 내용 | 충돌로 처리한다 |

개인 별점은 0.1부터 5.0까지 소수 첫째 자리로 기록한다.
변경하면 현재 값과 비공개 이력을 함께 갱신한다. 외부 별점과 공용 정보는 그대로 둔다.

## 공개 링크의 수명

목록은 처음에 비공개다. 공유할 때 내부 정보가 드러나지 않는 공개 ID를 발급한다.

```mermaid
stateDiagram-v2
    [*] --> private
    private --> unlisted : 새 링크 발급
    private --> public : 새 링크 발급
    unlisted --> public : 같은 ID 유지
    public --> unlisted : 같은 ID 유지
    public --> private : ID 폐기
    unlisted --> private : ID 폐기
```

재공개해도 폐기한 링크는 복원하지 않는다.

## 복사·가져오기·삭제의 차이

| 동작 | 변경되는 것 | 유지하거나 제외하는 것 |
|---|---|---|
| 공개 목록 복사 | 공용 ID와 순서, 복사 출처를 가진 새 비공개 목록 | 개인 기록과 원본 소유권·외부 인증 정보·가져오기 이력은 복사하지 않는다 |
| 공개 요약 대기 | 준비 중으로 표시 | 장소 참조와 순서를 보존한다. 소유자의 개인 표시값을 대신 쓰지 않는다 |
| 외부 폴더 가져오기 | 개인 목록과 원본 순서, 연결·목록·항목·장소 식별자를 남긴다 | 같은 장소가 여러 목록에 있어도 출처와 소속을 각각 유지한다 |
| 같은 목록 다시 가져오기 | 같은 목록을 재사용하고 원래 이름을 출처 기록에 남긴다 | 직접 바꾼 이름을 유지한다. 외부 폴더를 공용 분류로 만들지 않는다 |
| 상세 정보 미확인 | 본인에게만 미확인 이름과 좌표를 표시할 수 있다 | 다른 회원과 공개 응답에서 제외한다 |
| 목록 삭제 | 목록·소속과 보관함이 소유한 관련 출처를 지운다 | 공용 장소와 원본 목록, 별점·태그와 방문·글은 유지한다 |
| 태그 삭제 | 해당 태그 연결을 지운다 | 장소와 목록 소속을 유지한다 |

외부 원본을 수정하는 기능은 [별도 전송 계약](../../backend/src/modules/transfers/README.md)이 필요하다.

## v1 전환

기존 `saved`/`wanted` 기반 경로는 source-only 호환용이다.
새 기능을 그 경계에 추가하지 않는다.

전환 순서:

1. Collection version과 새 Command/read 계약 추가
2. Import, Web, Search, Public copy를 새 Interface로 이동
3. Collection에 속하지 않은 legacy `saved/wanted` row 확인
4. orphan이 0일 때 v1 write/read 호환 제거
5. orphan이 있으면 자동으로 임의 Collection을 만들지 않고 별도 reconciliation

사용자 의도를 추측해 `저장됨`, `가고 싶음` Collection을 자동 생성하지 않는다.

현재 DB field와 정확한 API 형식은 Library source와 Migration이 정본이다.
