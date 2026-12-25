# 무엇을 검증할까

| 변경 | 검사 기준 |
|---|---|
| 모듈·폴더 이동 | [의존 방향과 금지된 구조](architecture.md) |
| 공개 요청·응답 | [형식과 호환성](contracts.md) |
| 개인 저장·전송·검색 | [실제 PostgreSQL과 프로세스](integration.md) |
| 설치·복구 | [빈 DB 적용](../operations/database-runbook.md) · [격리 복원](../data/backup-and-restore.md) |
| 사용자 흐름 | [브라우저 회귀와 화면](e2e-playwright.md) |
| 이미지와 인수 | [Jenkins와 운영체제별 검증](../../ci/README.md) |

기본 검사는 비식별 고정 자료와 일회용 DB로 재현한다.
[실제 지도·계정 확인](../operations/provider-runbook.md)은 별도 허용이 필요하다.
