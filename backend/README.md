# 곳곳간 서버

HTTP와 작업자는 같은 TypeScript 패키지를 사용한다. 각 프로세스는 별도로 시작하고 종료한다.

| 목적 | 먼저 볼 곳 |
|---|---|
| 저장·검색 흐름 파악 | [서비스 목표](../docs/product/vision-and-scope.md) · [서버 실행 구조](../docs/architecture/overview.md) |
| 업무 규칙 변경 | [기능별 모듈](src/modules/README.md) · [의존 방향](../docs/architecture/dependency-rules.md) |
| 실행 환경 변경 | [시작과 종료](src/entrypoints/README.md) · [공통 처리](src/platform/README.md) |
| 빈 DB 준비·스키마 변경 | [로컬 실행](../docs/operations/local-development.md) · [마이그레이션](migrations/README.md) |
| 검사 범위 선택 | [통합 검사](tests/integration/README.md) · [실제 외부 연동 조건](../docs/operations/provider-runbook.md) |

저장소 루트에서 아래 명령으로 타입, 단위 테스트와 작업자 시작 조건을 검사한다.

```powershell
npm run check:backend
```
