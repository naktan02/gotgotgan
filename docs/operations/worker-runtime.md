# 가져오기와 상세 확인 작업자

[공통 실행](../../backend/src/platform/jobs/run-jobs.ts)은 가져오기·상세 확인의 단발 처리 한도와 유휴 대기를 맡는다.
종료 신호를 받으면 대기를 풀고 다음 예약과 작업 요청을 멈춘다. 처리 중인 작업의 임대와 재시도는 각 작업이 관리한다.
전송 작업자는 만료된 자료를 정리하는 순서를 유지하며 대기와 [DB 연결 설정](../../backend/src/entrypoints/worker/database.ts)을 공유한다.

HTTP와 별개 프로세스다. [기본 배포 구성](../../deploy/compose.yml)만으로 모든 작업자가 실행되지는 않는다.

| 역할 | 시작 조건과 결과 |
|---|---|
| 웹 목록 수집 | 공유 링크를 받아 검토할 스냅샷을 만든다. 아래 전용 명령을 쓴다 |
| [승인 항목 저장](../../backend/src/entrypoints/transfer-materialization-runtime.ts) | 승인한 항목을 처리한다. 상세 확인의 실행 증거와 구분한다 |
| [상세 확인](../../backend/src/entrypoints/worker/provider-place-detail-runtime.ts) | 출처 설정과 작업자 실행이 모두 필요하다. 실서비스 가동은 미확인이다 |

## 웹 목록 수집

[기본 구성](../../deploy/compose.yml)에는 아래 수집 작업자와 `PLACE_IMPORT_ACQUISITION_RUNTIME_ENABLED` 주입이 없다.
[웹 설정](../../apps/web/src/app/settings/AccountPage.tsx)과 [HTTP 서버](../../backend/src/entrypoints/http/config.ts)는 이 값이 필요하다.
[수집 작업자](../../backend/src/entrypoints/worker/web-import-acquisition-runtime.ts)는 HTTP 서버와 같은 암호화 저장소와 키를 읽을 수 있어야 한다.
`GET /v2/transfers/import-acquisition-capabilities`의 `available`만으로 작업자가 실행 중인지 알 수 없다.

[네이버 공유 링크](../../backend/src/modules/providers/adapters/naver/shared-list-source.ts)는 묶음 안에서 최대 두 목록을 동시에 읽는다.
같은 목록은 실제 받은 개수만큼 다음 요청의 시작점을 옮긴다. 아래는 전체가 230건인 경우다.

```mermaid
sequenceDiagram
  participant Q as 수집 작업자
  participant N as 네이버
  participant D as 전송 DB
  Q->>D: 묶음 임대
  par 목록 A
    Q->>N: 시작 0 · 500건 요청
    N-->>Q: 전체 230건 중 100건
    Q->>N: 시작 100
    N-->>Q: 100건
    Q->>N: 시작 200
    N-->>Q: 30건
  and 목록 B
    Q->>N: 시작 0
    N-->>Q: 전체 15건 중 15건
  end
  alt A의 목록 ID와 고유 항목 수 일치
    Q->>D: 입력 순서대로 A와 B 보관 · ready
  else A의 중간 누락 또는 다른 목록 응답
    Q->>D: A 전체 실패 · B만 보관 · partial
  end
```

[페이지 검사](../../backend/src/modules/providers/adapters/naver/shared-list-pages.ts)는 전체 수를 모르면 빈 페이지까지 읽는다.
목록 ID가 응답에 있으면 요청과 대조한다. 페이지 간 중복 ID, 총수 변경, 예상보다 이른 종료는 `provider-parser-drift`로 처리한다.
전부 실패하면 `failed`이고 승인할 원본을 만들지 않는다. `ready`는 승인 전 상태다.

계정 전체를 읽는 격리 브라우저는 `integration-gated`다.
[v2 접수](../../backend/src/modules/transfers/transport/http/register-import-acquisition-http.ts)는 원격 브라우저에 HTTP 422와 `capability-unavailable`을 반환한다. v1 경로가 등록된 경우 기본 설정 `PLACE_IMPORT_ACQUISITION_REMOTE_BROWSER_ENABLED=false`에서는 원격 요청에 HTTP 503을 반환한다.

```powershell
node backend/dist/entrypoints/worker/main.js --run-web-import-acquisitions
node backend/dist/entrypoints/worker/main.js --process-web-import-acquisitions
```

| 제약 | 적용 기준 |
|---|---|
| 입력 | 한 묶음에 링크 20개까지 받는다. 원문은 AES-GCM으로 암호화해 비공개 공유 볼륨에 최대 15분 보관한다 |
| 원문 보호 | DB·로그·응답에 링크 원문을 남기지 않는다. 백업에서 볼륨을 제외하고 키를 따로 관리한다 |
| 수량 | [목록당 2,000개](../../backend/migrations/000068_expand_web_import_list_capacity.ts), 묶음당 10,000개까지다. 초과하는 목록은 일부만 남기지 않고 `source-limit-exceeded`로 처리한다 |
| 크기와 순서 | 성공 결과는 간결한 JSON 형식 7.5 MiB 안에서 입력 순서대로 수용한다. 실패 내역 포함 전체는 8 MiB, DB JSONB는 16 MiB 이내다 |
| 페이지 | 목록당 41회, 요청당 8초, 링크당 30초까지 허용한다. 먼저 닿은 한도에서 중단한다 |
| 임대 | 네이버 묶음 처리 기한은 120초, 임대는 최소 150초다. 만료된 작업은 재획득한다 |
| 동시 처리 | 회원당 실행 한 묶음, 대기 두 묶음이다. 시간당 한도와 여러 복제본의 공통 제한은 후속 과제다 |
| 호출 제한 | HTTP 429를 받으면 진행 중인 같은 묶음의 요청을 취소하고 새 요청을 중단한다. 이미 출발한 요청은 최대 2개다 |
| 복구 | 완료·취소·만료 시 원문을 지운다. 삭제 도중 끊기면 DB 참조를 따라 다음 실행에서 정리한다 |
| 재시도 | 임대로 보호한 중간 결과와 스냅샷이 확정됐으면 원문을 다시 읽지 않는다 |

## 승인한 항목 저장

[실행 구성](../../deploy/compose.yml)은 같은 서버 이미지에서 작업자를 따로 실행한다.
둘 다 보호 파일 `PLACE_DATABASE_URL_FILE`과 크기가 제한된 연결 풀을 사용한다.

| 작업자 | 읽을 작업과 중단 조건 |
|---|---|
| `worker-transfer-materialization` | 승인된 `transfers.operations`만 처리한다. 임대 갱신용으로 연결이 최소 두 개 필요하다 |
| `worker-import-materialization` | 수집 항목과 함께 만든 요청을 출처별 장소 ID로 묶는다. 같은 공용 연결을 재사용하거나 원본 근거로 생성한 뒤 회원별 목록에 중복 없이 넣는다 |

### 전송 계획을 승인한 경우

매 차례 만료된 v2 수집 권한·본문과 외부 쓰기 접수 기록을 먼저 정리한다.
정리가 실패하면 그 차례에는 새 저장 작업을 시작하지 않는다. [본문 삭제 기준](../data/captures-and-retention.md)을 확인한다.

아래는 각각 연속 실행, 단발 실행, 설정 검사다. 목적에 맞는 한 줄만 실행한다.

```powershell
node backend/dist/entrypoints/transfer-materialization-main.js
node backend/dist/entrypoints/transfer-materialization-main.js --once
node backend/dist/entrypoints/transfer-materialization-main.js --check
```

### 수집 항목별 요청을 처리하는 경우

회원 프로필과 상세 조회는 사용하지 않는다. 임대 시간·대기 간격·처리 한도를 설정한다.
첫 줄은 장애 시 재시작하는 서비스용이고 두 번째 줄은 대기 작업을 한 번 처리할 때 쓴다.

```powershell
node backend/dist/entrypoints/worker/main.js --run-import-materialization
node backend/dist/entrypoints/worker/main.js --materialize-imported-places
```

## 개인 저장 뒤 어떤 장소를 확인하는가

[예약 조건](../../backend/src/modules/ingestion/adapters/persistence/personal-verification.ts)은 출처와 장소 ID를 기준으로 판단한다.
[권한과 철회 검사](../../backend/tests/integration/personal-verification.test.mjs)는 격리 DB에서 실행한다.

| 조건 | 작업자 동작 |
|---|---|
| 운영 권한 없음 | `ingestion.personal_check_grants`에 해당 출처의 유효한 기간이 없으면 개인 저장에서 나온 작업은 실행하지 않는다 |
| 신규 또는 기한 경과 | 현재 목록에 남은 요청만 기존 상세 확인 큐에 넣는다. 활성 작업은 출처·장소 ID별 하나다 |
| 최근 공용 연결 또는 상세 확인 | 기존 근거의 확인 기한까지 미룬다. 개인 목록에 다시 담은 시각은 쓰지 않는다 |
| 마지막 소속 해제·권한 만료 | 대기 작업과 진행 중인 작업은 다음 예약 때 취소한다. 임대 갱신과 결과 확정 시에도 다시 검사한다 |
| 폐기·이전한 공용 ID 또는 응답 구조 변경 | 공용 장소를 자동 변경하지 않는다. 원인과 출처를 대조한 후 운영자가 재개 여부를 결정한다 |

### 운영에서 출처별 확인을 켜는 조건

운영 담당자가 수집·보관 범위와 비용을 확인한 뒤 [권한 테이블](../../backend/migrations/000077_personal_verification.ts)에 허용 기간을 등록한다.
기본값은 등록된 출처가 없는 상태다. 실행 계정은 기간을 변경할 수 없다.

| 설정 | 적용 범위 |
|---|---|
| `provider_key` | `naver`와 `google`을 따로 등록한다. 행을 삭제하면 해당 출처의 개인 저장 확인을 중단한다 |
| `valid_from` · `valid_until` | 시간대가 있는 시작 시각은 포함하고 종료 시각은 제외한다 |
| `PLACE_PROVIDER_DETAIL_SOURCE` | 작업자 하나당 출처 하나다. 기본값 `naver`는 아래 실행기 설정이 필요하다. `google`은 브라우저를 열지 않는다 |
| 재확인 | 기본 7일이다. `PLACE_PROVIDER_DETAIL_FRESHNESS_MILLISECONDS`로 정한다. `PLACE_PROVIDER_DETAIL_REFRESH_BATCH_SIZE`는 예약 한 번의 상한이다 |

개인 저장에서 비롯된 요청에만 이 기간이 적용된다. 별도 수집 경로에서 생성된 기존 작업은 해당 경로의 정책을 따른다.
이미 전송된 외부 요청은 취소를 보장할 수 없다. 임대 갱신과 완료를 거절하고 다음 예약에서 작업을 정리한다.

### Google에서 확인하는 값

`PLACE_GOOGLE_PLACES_API_KEY_FILE`에 한 줄짜리 키 파일의 절대 경로를 설정한다.
`PLACE_GOOGLE_PLACES_BASE_URL`은 `https://places.googleapis.com/v1/`만 허용한다. `PLACE_GOOGLE_TIMEOUT_MILLISECONDS`는 100~30,000이다.

[Place ID 확인 요청](https://developers.google.com/maps/documentation/places/web-service/place-id)은 `id`만 받는다.
[확인 기록](../../backend/migrations/000078_provider_verification_evidence.ts)의 `verified_at`은 ID를 마지막으로 확인한 시각이다. 현재 영업 여부와 상세 자료 확보 여부는 알 수 없다.
[검증기](../../backend/src/modules/providers/adapters/google/verify-place-id.ts)는 반환 ID가 다르면 자동 교체를 중단한다. CID·링크·좌표 핀은 대상에서 빠진다.

## 네이버 장소 상세 확인

[동시 예약과 재획득 검사](../../backend/tests/integration/provider-place-details.test.mjs)에서 같은 출처·장소 ID에는 한 작업만 활성화된다.
임대가 만료되면 이전 작업자의 성공과 실패를 모두 거절한다. 새 작업자는 같은 작업 ID와 다음 임대 번호를 받는다.

읽기 전용 작업이다. [상태 저장 검사](../../backend/tests/integration/provider-place-details.test.mjs)와 실제 실행을 구분한다.
운영 이미지에 Runner와 Pack은 포함되지 않는다.

| 설정 | 확인할 값 |
|---|---|
| 실행 파일 | `PLACE_TRACEFORGE_RUNNER_FILE`의 절대 경로와 `PLACE_TRACEFORGE_RUNNER_SHA256` |
| 수집 도구 | `PLACE_TRACEFORGE_NAVER_PACK_FILE`의 절대 경로, `PLACE_TRACEFORGE_NAVER_PACK_SHA256`과 `PLACE_TRACEFORGE_NAVER_PACK_VERSION` |
| 임시 프로필 | `PLACE_TRACEFORGE_PROFILE_ROOT` 아래 `naver-anonymous-*`를 실행별로 만들고 종료 때 지운다 |

작업자 DB와 임대·유휴 시간, 시도·작업·재시도 한도를 설정한다.
인증 요구가 나오면 사용자 조치가 필요한 상태로 끝낸다.

## 출처별 작업자를 실행하는 방법

설정한 출처로 첫 줄은 단발, 두 번째 줄은 연속 실행한다.

```powershell
node backend/dist/entrypoints/worker/main.js --process-provider-place-details
node backend/dist/entrypoints/worker/main.js --run-provider-place-details
```

## 기한이 지난 암호화 파일 삭제

파일로 저장한 원본만 처리한다. v2 DB 본문은 전송 작업자가 처리한다.
운영자는 실행 주기와 동시 실행 수를 정하고 외부 볼륨을 백업에서 제외한다. 비루트 `node` 사용자만 읽고 쓸 수 있게 한다.

| 준비 항목 | 조건 |
|---|---|
| 연결 | `PLACE_DATABASE_URL_FILE`과 작업자 연결 풀 설정 |
| 파일 | 절대 경로 `PLACE_CAPTURE_ROOT`와 크기 한도 `PLACE_CAPTURE_MAXIMUM_BYTES` |
| 키 | `PLACE_CAPTURE_KEYRING_FILE`은 `place-capture-keyring.v1` 보호 JSON이다. 활성 키를 지정하고 32바이트를 패딩 없는 base64url로 표현한다 |
| 처리량 | `PLACE_CAPTURE_SWEEP_BATCH_SIZE`는 최대 1,000건이다 |

아래 두 방식 중 하나로 실행한다.

```powershell
node backend/dist/entrypoints/worker/main.js --sweep-expired-captures
docker compose -f deploy/compose.yml -f deploy/compose.production.yml --profile maintenance run --rm worker-capture-sweep
```

결과는 확인·삭제·누락·실패 건수만 출력한다. 실패가 있으면 0이 아닌 종료 코드를 반환한다.
시작과 DB 오류에서도 경로·주소·비밀·개인 ID와 원문 예외를 남기지 않는다.
