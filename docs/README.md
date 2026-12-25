# 곳곳간 문서

이 인덱스는 작업에 필요한 정본만 안내합니다. 현재 실행 기준은
[프로젝트 README](../README.md), 장기 결정은 [ADR](adr/README.md)에서 확인합니다.

현재 저장소는 **source-only**입니다. 구현이나 테스트가 존재해도 Identity, Gateway, provider account,
browser profile, map credential와 배포 환경이 실제로 연결되기 전에는 active 서비스로 표현하지
않습니다.

## 작업별 탐색

| 작업 | 문서 |
|---|---|
| 제품 범위·용어·사용 흐름 | [Product](product/README.md) |
| Module 배치·의존성·process | [Architecture](architecture/README.md) |
| Place 개념과 데이터 소유권 | [Domain](domain/README.md) |
| HTTP·event·Tool 계약 | [API](api/README.md), [Contracts](../packages/contracts/README.md) |
| PostgreSQL·migration·retention | [Data](data/README.md) |
| Identity·Gateway·지도·provider | [Integrations](integrations/README.md) |
| 인증·credential·privacy | [Security](security/README.md) |
| test·fixture·Playwright | [Testing](testing/README.md) |
| 로컬 실행·worker·배포·복구 | [Operations](operations/README.md) |
| 결정과 supersession | [ADR](adr/README.md) |
| 확인된 장애 | [Incidents](incidents/README.md) |

## Provider 가져오기

회원 저장 장소의 제품 방향은
[웹 일회성 가져오기 ADR](adr/0025-web-one-shot-saved-place-imports.md)과
[Provider별 가능성 조사](integrations/saved-place-web-import-feasibility.md)가 정본입니다.
회원 로컬 connector는 parser와 수집 제약을 진단하는 source-only 도구이며 제품 기본 경로가 아닙니다.

Provider payload는 observation으로 보존하고 canonical mutation은 별도 검토·승인 경계를 통과합니다.
구현된 adapter, migration, UI stage와 실제 연동 상태는 이 인덱스에 누적하지 않고
가장 가까운 owner README, contract, migration과 tests에서 확인합니다.

## 문서 역할

Architecture와 Domain 문서는 지속되는 소유권과 불변식을 설명합니다. 단계별 진행, 임시 blocker와
검증 횟수는 계획 또는 날짜가 있는 evidence 문서가 소유합니다. API와 database의 세부 사실은 contract,
route schema와 migration을 정본으로 삼고 문서에는 탐색 경로와 해석에 필요한 맥락만 남깁니다.
