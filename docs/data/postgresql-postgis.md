# PostgreSQL과 PostGIS

[ADR 0004](../adr/0004-place-owned-physical-postgis-runtime.md)는 공용 DB를 사용할 수 없던 시점에 곳곳간 전용 PostGIS를 선택했다.
[실행 선언](../../deploy/database-runtime.json)은 `source-only`이며 호스트 DB 포트를 열지 않는다.

| 경계 | 기준 |
|---|---|
| 실행 환경 | `linux/amd64` 이미지 해시를 고정한다. 사설 네트워크·볼륨과 역할별 비밀을 사용한다 |
| `place` DB | 관리자가 `postgis`와 `pg_trgm`을 설치한다. 업그레이드와 복구는 곳곳간이 관리한다 |
| 설치 시험 | 기존 일회용 시험은 PostgreSQL 17.11과 PostGIS 3.5.7, 역할 분리와 공간 인덱스, HTTP 연결 풀을 검증했다 |
| 운영 전 조건 | [복구 검증](backup-and-restore.md)과 외부 사본, 변경 불가 산출물과 환경별 배포·복귀 근거가 필요하다 |

공용 실행 환경으로 옮길 때도 스키마와 도메인 계약을 유지한다.

## 검색 인덱스를 판단하는 기준

| 조회 | 검사할 대상 |
|---|---|
| 이름 | `search.place_documents`의 `gin_trgm_ops` |
| 지도 영역 | 위치 열의 GiST |
| 분류 | 분류 배열의 GIN |
| 개인 신호 | `(membership_id, place_id)`로 분리한다. 익명 응답에 넣지 않는다 |

기존 5천 행 표본의 `EXPLAIN (FORMAT JSON)`은 인덱스 사용 가능성을 검사한다.
실제 규모의 선택과 비용은 [개발 DB 실측](2026-12-25-database-review.md)에서 확인한다.
