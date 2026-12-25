# 실행 진입점

여기서 모듈과 구현을 연결하고 준비 상태, 요청 종료와 자원 반환을 관리한다.
업무 판단은 [기능별 모듈](../modules/README.md)이 맡는다.

| 실행 위치 | 책임 |
|---|---|
| [HTTP 조립](http/production-runtime.ts) | `source-only`는 상태 확인 경로만 연다. `production`에서는 보호 설정과 DB·OIDC를 확인한다. [설정 기준](../../../docs/operations/http-runtime.md) |
| [전송 작업자](transfer-materialization-main.ts) | 승인된 `transfers.operations`만 임대한다. 기본은 연속 실행이고 `--once`는 한정 실행이다 |
| [수집 작업자](worker/) | [상세 확인 설정](../../../docs/operations/worker-runtime.md)에 따라 실행한다. 회원 세션이나 TraceForge Studio에 의존하지 않는다 |
| [운영 명령](cli/) | 실행 결과와 종료 코드를 결정한다. DB 준비는 명시적으로 호출한다 |
