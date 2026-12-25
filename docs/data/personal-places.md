# 개인 장소와 공용 장소의 저장 경계

[마이그레이션 000063](../../backend/migrations/000063_personal_places.ts)과 [보관함 저장소](../../backend/src/modules/library/adapters/persistence/personal-places/)는 공용 ID 없이 장소를 저장한다.
서버 내부에서 검증한 단계다(`source-only`). 기존 HTTP와 네이버 가져오기의 저장 경로는 아직 전환하지 않았다.

```mermaid
erDiagram
    MEMBER ||--o{ PERSONAL_PLACE : "소유"
    MEMBER ||--o{ COLLECTION : "정리"
    COLLECTION ||--o{ COLLECTION_ITEM : "순서 또는 제외"
    PERSONAL_PLACE ||--o{ COLLECTION_ITEM : "여러 목록에 포함"
    PERSONAL_PLACE ||--o{ PERSONAL_PLACE_SOURCE : "출처별 ID"
    PERSONAL_PLACE o|--o{ VISIT : "개인 방문"
    CANONICAL_PLACE o|--o{ VISIT : "기존 방문"
    CANONICAL_PLACE o|--o{ PERSONAL_PLACE : "선택 연결"
```

## 어디까지 저장하는가

| 자료 | 현재 처리 |
|---|---|
| `personal_places` | 회원과 개인 ID가 한 곳을 가리킨다. 새 장소에는 이름이 필요하며 메모는 선택이다. 좌표와 공용 ID가 없어도 된다 |
| `personal_place_sources` | 회원·출처·외부 장소 ID를 고유하게 둔다. 같은 이름만으로 합치지 않는다. 목록이나 실행 ID를 장소 키로 쓰지 않는다 |
| `collection_items` | 목록과 개인 ID가 기본 키다. 두 복합 외래 키로 소유자를 맞춘다. 제외 시 `position`을 비우고 `excluded_at`을 기록한다 |
| `visit_occurrences` | 공용 ID 또는 회원 소유 개인 ID 중 하나만 참조한다. 방문은 [visits](../../backend/src/modules/visits/README.md)가 관리한다 |
| `collection_places` | 구 계약이 읽고 쓰는 뷰다. 공용 ID가 있는 기존 소속만 보인다. 새 소속의 표시 이름·메모는 노출하지 않는다 |

## 같은 목록을 다시 가져오면 어떻게 되는가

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
| 복원 후보 조회 | `list(reviewIds)`는 요청한 ID 중 아직 이 목록에서 제외된 장소만 반환한다. 회원이 고른 여러 곳은 `restore`로 복원한다 |
| 수동 등록한 장소를 다른 목록에 추가 | `include`가 같은 회원의 개인 ID를 재사용한다. 이미 제외한 곳은 이 명령으로 되살릴 수 없다 |
| 목록에서 제외 | [선택 복원 규칙](../domain/personal-library.md#다시-가져올-때-누가-복원을-결정하는가)을 적용한다. 목록 자체를 삭제하면 해당 소속과 제외 기록만 사라진다 |
| 개인 조회 | `history`는 소속이 없는 개인 장소까지 이름과 메모로 찾는다. `recommendations`는 활성 소속이 있는 곳만 반환한다. 현재 최대 100건이다 |

새 명령은 한 번에 1~1,000개를 처리한다. [합성 자료 실행 계획](2026-12-25-database-review.md#새-개인-장소-db에서-확인한-범위)을 참고한다. 안정된 외부 ID가 없으면 같은 명령 ID의 재전송만 구분할 수 있다.
동일 목록 판정은 서버가 같은 `collectionId`를 넘겼을 때 성립한다. 일회성 가져오기를 기존 목록에 매핑하는 일은 전송 모듈에 남아 있다.

## 다음 단계의 검증 기준

| 소유 모듈과 대상 | 키와 제약 제안 | 재시도·변경 결과 |
|---|---|---|
| transfers 원본 항목 | 회원·연결·원본 목록·원본 항목으로 식별. 스냅샷 버전은 따로 기록 | 원본 순서와 출처를 남긴다. 안정된 키가 없으면 미리보기에서 사용자가 중복을 확인한다 |
| places 공용 연결 | 검증한 외부 식별자별 활성 연결 하나. 닫힌 연결과 결정 근거는 분리 | 지점 이동·폐업·ID 재사용 의심 시 연결을 보류한다 |
| ingestion 상세 확인 | `(provider_key, provider_place_id)`별 활성 작업 하나 | 확인 시각, 유효 기한, 실패 사유, 다음 시도 시각을 분리한다 |
| search 개인 조회 | 회원·목록·순서·개인 ID와 회원·태그·개인 ID 순으로 후보 인덱스를 시험한다 | 중복 제거 후 안정된 키로 이어 읽는다. 페이지 토큰은 회원과 검색 조건에 묶는다 |

## 저장 후 확인 작업을 선별하는 목표 흐름

아래는 후속 설계다. 현재 새 개인 저장 명령은 확인 요청을 발행하지 않는다.

```mermaid
sequenceDiagram
    participant L as 개인 저장소
    participant J as 확인 큐
    participant W as 격리 작업자
    participant C as 공용 장소
    opt 권한과 외부 ID가 있음
      L->>J: 확정된 요청 전달
      alt 유효한 연결
        J-->>L: 공용 ID 재사용
      else 신규 또는 기한 경과
        J->>W: 식별자와 임대 번호
        W->>W: 허용한 경로에서 확인
        alt 장소 일치와 권리 확인
          W->>C: 허용 필드만 발행
          C-->>L: 공용 ID
        else 충돌 또는 확인 불가
          W-->>J: 재시도 또는 검토
        end
      end
    end
```

저장 트랜잭션에는 외부 호출을 넣지 않는다. 후속 요청은 저장 확정 후 서버가 전달하고, 전달 도중 끊기면 같은 키로 다시 읽는다.
개인용 원본과 공용 작업 사이의 연결은 서버가 별도로 관리한다. 철회 시 남은 적격 요청이 없으면 대기 작업도 취소한다.

| 상황 | 처리 |
|---|---|
| 로그인이나 링크만 제시 | 회원 ID·권한은 서버가 결정한다. 제출한 값과 서명된 전송의 진실성은 별도로 점검한다 |
| 작업자 실행 | 출처별 허용 ID로 목적지를 조립한다. 임의 URL·쿠키·회원 메모를 받지 않는다. 가상 PC 사용 여부와 수집 허용 여부를 분리한다 |
| 차단·인증 요구·제한 초과 | 해당 출처를 멈춘다. 허용된 일시 오류만 횟수·비용 한도 안에서 재시도한다 |
| 작업자 중단 | 만료된 임대를 회수하고 이전 작업자의 완료 쓰기를 차단한다. 발행 직전에 권한과 버전을 다시 확인한다 |
| 최신 장소 | 마지막 저장 시각과 실제 확인 시각을 구분한다. 영업시간과 존재 여부의 기한은 따로 판단한다 |
| 개인 자료 삭제·공유 철회 | 삭제한 자료는 개인 조회에서 뺀다. 공유만 철회하면 개인 기록은 남긴다. 남은 공용 근거가 없으면 발행을 거두고 검색을 갱신한다 |

## 기존 설치에서 바뀌는 것

| 시점 | 처리와 중단 조건 |
|---|---|
| 000063 적용 | 기존 소속을 회원·공용 ID별로 묶어 개인 키를 만든다. 같은 외부 키가 다른 장소를 가리키면 고유 제약으로 이전을 중단한다 |
| 호환 기간 | 기존 쓰기는 트리거로 개인 키를 연결한다. 구 소속과 새 소속의 순서는 따로 유지하며 내부 조회는 구 소속부터 반환한다 |
| API 전환 전 | 기존 가져오기의 새 출처 기록, 태그·평가·글, 공개 복사·내보내기를 대조한다. 새 개인 입력은 기존 공개 경로로 보내지 않는다 |
| 호환 종료 | 기존 경로 호출과 누락이 모두 0건이고 복원 시험이 통과하면 뷰와 트리거를 걷어 낸다. 개인 전용 자료는 구 스키마로 되돌릴 수 없어 순방향으로 수정한다 |

[검증 순서](../plans/personal-library.md) · [기존 테이블과 쿼리](2026-12-25-database-review.md) · [원본 보관](captures-and-retention.md)
