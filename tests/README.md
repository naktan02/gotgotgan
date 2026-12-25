# 저장소 검사

[검증 안내](../docs/testing/README.md)에서 목적에 맞는 명령과 준비 조건을 확인한다.

| 검사 | 시작 위치 |
|---|---|
| 의존 방향과 저장소 경계 | [구조 검사](architecture/) |
| 공개 계약 | [계약 패키지](../packages/contracts/README.md) |
| 이미지 선택과 애플리케이션 복귀 | [배포 검사](deployment/) |
| DB와 서버 프로세스 | [통합 검사](../backend/tests/integration/README.md) |
| 브라우저 | [Playwright](../docs/testing/e2e-playwright.md)에서 시험 전용 `PLACE_WEB_E2E_BASE_URL`을 지정한다 |

외부 계정·지도 실사용은 별도 허용이 있을 때 확인한다. 기본 검사는 고정 자료로 재현한다.
