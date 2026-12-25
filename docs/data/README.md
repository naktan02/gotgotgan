# 데이터 문서

곳곳간 데이터 규칙은 **원본 관측, Canonical Place, 개인 데이터**를 분리하는 것이 핵심입니다.

## 먼저 읽을 문서

### [Migrations](migrations.md)

DB role, Migration 실행, 주요 Schema 변화 원칙을 설명합니다.

### [Canonical Place](../domain/canonical-place.md)

장소 identity와 merge/split/retire 규칙을 설명합니다.

### [Ingestion / Resolution](../domain/ingestion-and-resolution.md)

Provider 관측을 어떻게 후보와 검토 근거로 보존하는지 설명합니다.

### [Personal Library](../domain/personal-library.md)

Collection, Tag, Rating 같은 개인 데이터를 설명합니다.

## 기본 데이터 경계

```text
Provider / Import
-> Source Observation
-> Candidate / Resolution evidence
-> Canonical Place
-> Public Search/Profile projection

Member
-> Collection / Tag / Rating / Visit / Writing
```

Provider가 준 값이 바로 Canonical truth가 되지 않습니다.
개인 별칭이나 Note도 공용 장소 정보로 승격하지 않습니다.

## Schema 소유권

각 Backend Module이 자기 Schema를 소유합니다.

다른 Module의 Table을 직접 읽거나 수정하지 않습니다.
필요한 데이터는 공개 Interface나 versioned projection으로 전달합니다.

대표 Owner:

- `access`: 회원과 권한
- `places`: Canonical Place identity
- `ingestion`: Source Observation과 Import 상태
- `resolution`: 장소 동일성 근거
- `library`: Collection/Tag/Rating
- `visits`: 방문 이력
- `writing`: Note/Entry
- `profiles`: Public Profile
- `search`: 검색용 projection
- `transfers`: Provider import/export 계획

정확한 Table 목록은 Migration이 정본입니다.
문서에 다시 복제하지 않습니다.

## 변경 불가능한 근거

다음 자료는 원칙적으로 append-only 또는 immutable evidence입니다.

- Source Observation
- Resolution decision/assessment
- Audit event
- Writing revision
- Visit occurrence
- Publication/Import provenance

현재 Projection과 과거 Evidence를 구분합니다.
현재 값을 바꾼다고 과거 근거를 다시 쓰지 않습니다.

## Public과 Private

Public projection은 명시적으로 허용된 field만 포함합니다.

개인 데이터가 Public Place/Profile/Collection 응답에 섞이지 않게 합니다.

예:

- Personal Rating
- Private Tag
- Visit
- Private Note
- Provider credential
- 내부 Evidence ID

## DB 권한

Migration role과 Runtime role을 분리합니다.
Runtime role이 DDL이나 Migration history를 수정하지 못해야 합니다.

운영/개발 DB 수명주기는 [Database runbook](../operations/database-runbook.md)을 따릅니다.
