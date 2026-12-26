# 개인 장소와 목록 소속

회원에게 속한 장소 한 건을 여러 목록에서 재사용한다. 공용 ID가 없어도 저장한다.
[소유권 제약](../../backend/migrations/000063_personal_places.ts) · [목록 순서와 일괄 추가](../../backend/migrations/000064_unify_collection_items.ts)

```mermaid
erDiagram
    MEMBER ||--o{ PERSONAL_PLACE : "소유"
    MEMBER ||--o{ COLLECTION : "정리"
    COLLECTION ||--o{ COLLECTION_ITEM : "순서 또는 제외"
    COLLECTION_ITEM ||--o{ PERSONAL_IMPORT_ITEM : "승인한 원본 항목"
    PERSONAL_PLACE ||--o{ COLLECTION_ITEM : "여러 목록에 포함"
    PERSONAL_PLACE ||--o{ PERSONAL_PLACE_MENU : "확인한 메뉴"
    PERSONAL_PLACE ||--o{ PERSONAL_PLACE_TAG : "개인 분류"
    COLLECTION_ITEM ||--o| SHARED_PLACE_LABEL : "명시한 공유용 이름"
    PERSONAL_PLACE ||--o{ PERSONAL_IMPORT_NOTE : "가져온 글"
    PERSONAL_IMPORT_NOTE ||--o{ PERSONAL_IMPORT_NOTE_REF : "원본별 연결"
    PERSONAL_PLACE ||--o{ PERSONAL_PLACE_SOURCE : "출처별 ID"
    PERSONAL_PLACE o|--o{ VISIT : "개인 방문"
    CANONICAL_PLACE o|--o{ VISIT : "공용 ID로 방문"
    CANONICAL_PLACE o|--o{ PERSONAL_PLACE : "연결"
```

## 어디까지 저장하는가

| 자료 | 저장 규칙 |
|---|---|
| `personal_places` | 회원과 개인 ID가 한 곳을 가리킨다. 새 장소에는 이름이 필요하며 메모는 선택이다. 좌표와 공용 ID가 없어도 된다 |
| `personal_place_menus` | 회원이 확인한 메뉴의 표기와 시각을 한 개인 장소에 보관한다. 목록이 여러 개여도 같은 메뉴를 한 번만 기록한다 |
| [가져온 메모와 댓글](../../backend/migrations/000070_private_import_notes.ts) | 원문을 종류별로 4천 자까지 받는다. 회원·장소·출처·종류·내용이 같으면 한 번만 보관한다. 직접 쓴 메모는 별도로 유지한다 |
| [메모와 원본의 연결](../../backend/migrations/000071_personal_import_review.ts) | 원본 목록과 북마크별로 어떤 글을 가져왔는지 구분한다. [변경 선택](../domain/personal-library.md#다시-가져온-내용이-다르면)을 반영한 뒤 다른 원본에서도 쓰지 않는 이전 글만 개인 조회에서 제거한다 |
| `personal_place_sources` | 회원·출처·외부 장소 ID를 고유하게 둔다. 같은 이름만으로 합치지 않는다. 목록이나 실행 ID를 장소 키로 쓰지 않는다 |
| `collection_items` | 목록과 개인 ID가 기본 키다. 두 복합 외래 키로 소유자를 맞춘다. 제외 시 `position`을 비우고 `excluded_at`을 기록한다 |
| [`personal_import_items`](../../backend/migrations/000067_personal_imports.ts) | 계획·원본 목록·원본 항목을 개인 소속에 연결한다. 그때 제외 상태였는지 기록한다. 원본 버전과 순서는 전송 모듈에서 보존한다 |
| `visit_occurrences` | 공용 ID 또는 회원 소유 개인 ID 중 하나만 참조한다. 방문은 [visits](../../backend/src/modules/visits/README.md)가 관리한다 |

## 누가 어느 항목을 읽고 쓰는가

| 경로 | 처리 |
|---|---|
| [소유자 조회](../../backend/src/modules/library/adapters/persistence/personal-places/) | 한 목록의 활성 항목은 공용 ID 유무와 관계없이 `position`이 고유하다. 제외한 곳은 순서가 없다 |
| [공용 ID로 추가](../../backend/src/modules/library/adapters/persistence/postgres-imported-collection-materializer.ts) | `library.add_canonical_items`가 소유자와 목록을 잠금으로 확인한다. 회원별 개인 ID를 재사용하고 중복을 뺀 순서로 추가한다 |
| [네이버·Google 개인 저장](../../backend/src/modules/library/adapters/persistence/personal-places/import.ts) | 일회성 수집 ID가 바뀌어도 원본 목록 연결을 재사용한다. 원본 이름은 300자까지 보관하고 개인 표시 이름은 처음 200자만 쓴다 |
| [외부 목록 반영](../../backend/src/modules/library/application/collection-version.ts) | 장소 소속과 원본 항목별 근거를 각각 일괄 기록한다. 출처·가져오기 ID·원본 목록·개정 번호로 연결 버전을 대조한다 |
| [공용 지점 공개와 전송 조회](../../backend/src/modules/library/adapters/persistence/canonical-items.ts) | 공용 ID가 있는 활성 소속만 읽는다. 개인 이름과 메모는 전달하지 않는다 |
| [회원 간 공유와 복사](../../backend/migrations/000074_explicit_shared_labels.ts) | 공개한 지점과 별도로 지정한 이름만 읽는다. 수신자와 공유 항목 ID가 같으면 받은 개인 장소를 재사용한다 |
| [개인 장소 수정](../../backend/migrations/000075_personal_edits.ts) | 목록 버전과 개인 장소 버전을 함께 확인한다. 태그·평점과 개인 정보는 소유자 조회에서만 제공한다 |
| [장소 확인 요청](../../backend/migrations/000077_personal_verification.ts) | 활성 소속의 출처와 장소 ID를 한 쌍으로 보관한다. 목록이 여러 개여도 한 건이며 회원 번호·이름·메모·좌표를 담지 않는다 |

## 같은 목록을 다시 가져오면 어떻게 되는가

아래는 공용 ID 없는 [개인 저장 명령](../../backend/src/modules/library/application/personal-places/commands.ts)의 동작이다.
HTTP 가져오기에서 적용되는 순서는 [전송과 장소 판정](../domain/ingestion-and-resolution.md)에서 확인한다.

```mermaid
sequenceDiagram
    participant B as 서버 내부 호출자
    participant L as PostgresPersonalPlaces
    participant D as PostgreSQL
    B->>L: change(save) · 회원과 목록 버전
    L->>D: 요청 ID 잠금과 이전 결과 확인
    alt 이미 처리한 요청
      D-->>L: 같은 내용은 이전 결과, 다른 내용은 거부
    else 새 요청
      L->>D: 목록 소유자와 버전 확인
      alt 다른 회원 또는 버전 충돌
        D-->>L: not-found 또는 version-conflict
      else 저장 가능
        L->>D: 출처 ID 대조 후 새 소속만 추가
        D-->>L: added와 review를 분리해 확정
      end
    end
    L-->>B: 처리 결과와 목록 버전 또는 거부 사유
    opt 회원이 복원할 곳을 선택
      B->>L: change(restore) · 선택한 개인 ID들
      L->>D: 현재 제외된 항목인지 전체 검사
      D-->>L: 모두 복원 또는 전체 거부
      L-->>B: 처리 결과
    end
```

| 조건 | 결과 |
|---|---|
| 같은 회원이 여러 목록에 같은 출처 ID를 동시에 저장 | 회원별로 출처 대조를 직렬화한다. 개인 장소 하나와 목록별 소속을 만든다 |
| 한 묶음에서 오류 발생 | 전체를 롤백한다. [명령 기록](../../backend/src/modules/library/adapters/persistence/postgres-library-operation-receipts.ts)에도 성공을 남기지 않는다 |
| 복원 후보 조회 | `list(reviewIds)`는 지정한 ID 중 아직 제외된 장소만 반환한다. `all`은 그 목록에서 뺀 곳 전체가 대상이다. 회원이 고른 여러 곳은 `restore`로 복원한다 |
| 수동 등록한 장소를 다른 목록에 추가 | `include`가 같은 회원의 개인 ID를 재사용한다. 이미 제외한 곳은 이 명령으로 되살릴 수 없다 |
| 목록에서 제외 | [선택 복원 규칙](../domain/personal-library.md#다시-가져올-때-누가-복원을-결정하는가)을 적용한다. 목록을 삭제하면 소속과 해당 복원 근거가 사라진다. 개인 장소와 기록은 남긴다 |
| 개인 조회 | `history`는 소속이 없는 개인 장소까지 이름과 메모로 찾는다. `recommendations`는 활성 소속이 있는 곳만 반환한다. 모두 회원별로 이어 읽는다 |

한 저장 명령은 한 번에 1~1,000개를 처리한다. [합성 자료 실행 계획](2026-12-25-database-review.md#새-개인-장소-db에서-확인한-범위)을 참고한다. 안정된 외부 ID가 없으면 같은 명령 ID의 재전송만 구분할 수 있다.
같은 목록인지 판정하려면 전송 모듈이 같은 `collectionId`를 넘겨야 한다.

## 여러 조건을 함께 검색할 때

[개인 검색](../../backend/src/modules/library/adapters/persistence/personal-places/find.ts)은 현재 목록에 있는 내 장소를 한 번씩 돌려준다.
[검색 검사](../../backend/tests/integration/library-queries/personal-search.test.mjs)에서 다른 회원과 페이지를 섞지 않는지 확인한다.

| 검색 근거 | 적용 범위 |
|---|---|
| 직접 등록과 승인된 가져오기 | 새 개인 장소의 주소·분류·좌표를 저장한다. 기존 장소의 값을 자동으로 덮어쓰지 않는다 |
| 공용 지점 | [조회용 뷰](../../backend/migrations/000073_personal_search.ts)로 공개 이름과 지역·분류를 대조한다. 거리는 개인 좌표를 우선한다 |
| 태그와 평점 | 공용 연결 전에는 내 개인 장소에 기록한다. 공용 지점에서는 기존 평가와 태그를 조회한다 |
| 개인 메뉴와 방문 | 메뉴는 회원이 확인한 이름과 대조한다. 방문은 같은 회원의 개인 ID 또는 연결된 공용 ID로 센다 |

## 큰 목록은 어디서 이어 읽는가

| 조회 | 정렬과 경계 |
|---|---|
| 목록 | 현재 소속의 순번 다음부터 읽는다. 목록 개정 번호가 바뀌면 첫 페이지부터 다시 요청한다 |
| 제외한 곳 | 개인 ID 순으로 읽는다. 회원·목록·가져오기 계획·대상 ID 집합과 개정 번호가 같아야 한다 |
| 기록·추천 후보 | 등록 시각과 개인 ID의 내림차순이다. 회원과 검색어, 조회 범위가 바뀌면 토큰을 거절한다 |

[페이지 조회](../../backend/src/modules/library/adapters/persistence/personal-places/queries.ts)는 기본 20개, 최대 50개다.
다음 항목이 있는지 한 건만 더 읽는다. [목록과 기록의 색인](../../backend/migrations/000066_personal_place_paging.ts)은 같은 시각에 저장한 장소도 구분한다.

[선택 복원과 중복 검사](../../backend/tests/integration/library-queries/personal-places.test.mjs) · [공개 복사 검사](../../backend/tests/integration/public-collection-discovery.test.mjs) · [원본 보관](captures-and-retention.md)
