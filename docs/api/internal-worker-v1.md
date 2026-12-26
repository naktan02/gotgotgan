# 서버 내부 작업 계약 v1

HTTP는 작업 종류·권한 판정 참조·재시도 키와 크기를 제한한 인자를 넘긴다.
프로세스 사이에는 기록과 결정의 참조를 사용한다. 외부 원문, 쿠키·비밀번호, 브라우저 경로는 전달하지 않는다.

## 기존 작업의 차이

| 작업 | 처리 단위와 완료 조건 |
|---|---|
| `ingestion.import_jobs` | 진행 위치·실행 가능 시각·시도 횟수를 기록한다. 임대 소유자와 세대·만료 시각을 확인한다 |
| 승인한 목록 저장 | [전송 작업자](../operations/worker-runtime.md)가 고정된 승인 항목을 처리한다 |
| 외부 장소 상세 확인 | 실행기에 `provider_key`와 `provider_place_id`만 넘긴다. 네이버 상세는 관측과 후보로, Google ID 일치는 확인 시각으로 남긴다 |
| [파일 만료 정리](../data/captures-and-retention.md) | 브라우저와 수집 임대 없이 실행한다. 원본을 지운 다음 `deleted_at`을 기록하고 실패 건수만 보고한다 |

가져오기 작업자는 `FOR UPDATE SKIP LOCKED`로 작업 하나를 가져온다. 임대 세대가 일치할 때만 갱신·페이지 저장·종료를 허용한다.
만료 작업을 회수하면 이전 시도는 `lease-expired`로 닫는다. 내부에서 쓰는 비밀 참조는 결과나 로그에 남기지 않는다.

| 상태 | 조치 |
|---|---|
| 세션 만료·추가 인증·동의 필요 | 회원 조치를 기다린다. `challenge-required`이면 중단한다 |
| 응답 형식 변경 | 해당 변환기를 중단하고 표본을 확인한다 |
| 요청량 제한·일시 장애 | 정한 횟수와 간격 안에서만 재시도한다 |
| 체크섬 불일치 | 영구 실패로 처리한다 |

상세 작업자가 시작하거나 유휴 상태일 때 `PLACE_PROVIDER_DETAIL_FRESHNESS_MILLISECONDS`를 지난 `available` 항목을 다시 확인할 수 있다.
한 번에 `PLACE_PROVIDER_DETAIL_REFRESH_BATCH_SIZE`개까지 새 작업을 만든다.
기존 작업과 관측을 덮어쓰지 않고 마지막 정상 관측 ID와 변경 유형을 남긴다.

[처리 중단과 복구](../architecture/lifecycle-and-failure-model.md) · [개인 저장 후 예약](../domain/ingestion-and-resolution.md#저장-후-확인-작업을-선별하는-목표-흐름)
