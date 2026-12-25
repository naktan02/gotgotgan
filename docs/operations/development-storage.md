# 개발 DB를 지운 뒤 남은 파일

2026-12-25 로컬 Docker에서 곳곳간 전용 PostgreSQL 컨테이너와 데이터 볼륨을 삭제했다.
외부 저장소와 별도 수집 파일은 삭제 대상에서 제외했다. 용량은 십진 GB다.

| 확인 대상 | 전 | 후 |
|---|---:|---:|
| `gotgotgan-postgres-1` | 1개 | 없음 |
| `place-postgres-data-local` | 68.86 GB | 없음 |
| Docker 전체 로컬 볼륨 | 171.9 GB | 103.1 GB |
| Windows C 드라이브 여유 공간 | 80.69 GB | 직후 80.69 GB |

[DB 내부의 64.30 GB](../data/2026-12-25-database-review.md)는 볼륨에 포함된다.
Docker 안에서 재사용할 수 있는 공간과 호스트에 반환된 공간은 다르다. 다른 프로젝트와 공유하는 가상 디스크는 압축하지 않았다.

## 로컬 개발 백업을 정리한 결과

2026-12-26에 `.runtime/local/backups`의 개발 DB 백업 4개를 삭제했다.
파일 18.33 GB를 지웠고 C 드라이브의 여유 공간은 81.79 GB에서 100.11 GB로 늘었다.
복원 검증 기록과 운영자 자료는 유지했다. 이 PC에서 지운 백업으로 이전 개발 DB를 복구할 수 없다.

## 과거 전국 카탈로그 산출물을 정리한 결과

2026-12-26에 로컬 수집 산출물 44.08 GB를 삭제했다. 현재 개인 저장과 가져오기는 공용 카탈로그가 비어 있어도 동작한다.
[빈 공용 카탈로그 검사](../../backend/tests/integration/library-queries/personal-places.test.mjs)

| 삭제한 경로 | 파일 크기 | 함께 사라진 자료 |
|---|---:|---|
| `.runtime/korean-catalog/area-plans` | 35.96 GB | 지역 적용 계획 두 개 |
| `.runtime/korean-catalog`의 나머지 | 8.10 GB | 다운로드 원본, 변환 결과, 적용 영수증과 감사 |
| `.runtime/public-catalog` | 0.02 GB | 공개 자료 관측과 수집 영수증 |

과거 작업은 이 로컬 자료에서 재개할 수 없다. 다시 수집할 때는 출처의 사용 범위를 확인하고 새 실행으로 시작한다.

## 작업을 다시 시작할 때

| 목적 | 사용할 절차 |
|---|---|
| 새 개발 | [로컬 준비](local-development.md)로 빈 볼륨에 스키마를 만든다. 대량 자료를 복구하지 않는다 |
| 과거 수집 조사 | [수집 당시 범위](../integrations/korea-place-catalog-collection-plan.md)와 Git의 검증 근거를 읽는다 |
| 이전 데이터 확인 | [별도 DB 복원과 검증](database-runbook.md)을 따른다. 현재 개발 볼륨에 덮어쓰지 않는다 |

이번 삭제는 다른 컨테이너가 연결되지 않았고 사용자 DB가 `place` 하나인 로컬 환경에 한정했다.
운영과 공유 DB의 백업·복구 기준은 유지한다.
