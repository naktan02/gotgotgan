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

## 추가 정리 후보

```mermaid
flowchart TB
  subgraph disk["로컬 작업 폴더"]
    K["korean-catalog · 44.06 GB"] -->|"✅ 재생성 조건 확인"| A["지역 계획 2개<br/>35.96 GB"]
    K -->|"✅ 감사 근거 분리"| B["원천·시도·검사 등<br/>8.10 GB"]
    C["로컬 개발 백업 4개<br/>18.33 GB 삭제"] -->|"✅ 검증 기록 유지"| D["복원 기록·운영자 자료"]
    A -.->|"❌ 이전 상태 재현 미확인"| E["지역 계획 보관"]
  end
```

| `.runtime/` 아래 경로 | 크기 | 판단과 삭제 전 조건 |
|---|---:|---|
| `korean-catalog/area-plans` | 35.96 GB | 1순위. `plan.ndjson`과 `plan.ndjson.partial`은 각각 17,980,069,715바이트다. 해시가 달라 동일 사본으로 처리할 수 없다 |
| `korean-catalog/area-application-attempts` | 2.06 GB | 시도 결과·충돌 요약을 남기고 재개하지 않을 작업의 중간 산출물만 선별한다 |
| `korean-catalog/area-application-audits` | 0.26 GB | 미완료 감사다. 중단 지점과 범위가 남기 전에는 완료 근거로 쓰거나 버리지 않는다 |
| `korean-catalog/sbiz-downloads` | 1.88 GB | 같은 버전의 원본 재확보와 이용 조건을 확인하기 전까지 보관한다 |
| `korean-catalog/osm-prepared` | 1.41 GB | 원본·변환 버전·체크섬을 맞춘 뒤 재생 가능한 결과만 분리한다 |
| `korean-catalog/overture-downloads` | 0.88 GB | 출처·배포판·표시 조건을 보존한다 |
| `public-catalog` | 0.022 GB | 원천과 영수증을 대조할 때 필요하다 |

표의 하위 경로는 일부다. 작업 계획 두 파일은 이전 DB 상태가 필요할 수 있다.
그 상태를 재현할 수 있는지 확인하거나 해당 작업을 폐기하기로 결정한 뒤 별도 삭제한다.
키·비밀 파일, 운영자 자료, `place-captures-local`은 일괄 정리에서 제외한다.

## 작업을 다시 시작할 때

| 목적 | 사용할 절차 |
|---|---|
| 새 개발 | [로컬 준비](local-development.md)로 빈 볼륨에 스키마를 만든다. 대량 자료를 복구하지 않는다 |
| 과거 수집 조사 | [수집 당시 범위](../integrations/korea-place-catalog-collection-plan.md)와 복원 시점을 맞춘다 |
| 이전 데이터 확인 | [별도 DB 복원과 검증](database-runbook.md)을 따른다. 현재 개발 볼륨에 덮어쓰지 않는다 |

이번 삭제는 다른 컨테이너가 연결되지 않았고 사용자 DB가 `place` 하나인 로컬 환경에 한정했다.
운영과 공유 DB의 백업·복구 기준은 유지한다.
