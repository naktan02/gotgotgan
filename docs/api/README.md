# 계약과 transport 문서

기계 판독 계약은 `../../packages/contracts`에 있고, 이 디렉터리는 의미와 변경 규칙을 설명한다.

- [browser/public HTTP 소유권과 활성화 상태](public-http-v1.md)
- [폐기된 v1 확장 capture 실행 경로의 참고 계약](connector-v1.md)
- [`회원 로컬 커넥터`](../../apps/member-connector/README.md)와
  [`Provider transfers`](../../backend/src/modules/transfers/README.md): 현행 host-neutral v2
  snapshot 제출, 계정 연결, V3 ImportPlan 승인·저장 및 아직 연결되지 않은 Desktop transport.
- [HTTP와 Worker process 사이의 durable job 동작](internal-worker-v1.md)
- [event 배포 규칙](events-v1.md)
- [향후 AI Tool 노출 경계](tool-adapter-v1.md)
- [호환성과 오류 envelope](errors-and-versioning.md)

`/healthz`와 `/readyz`는 실행 상태 확인 경로다. 로그인과 회원 권한, 검색과 전송은 필요한 설정이 없으면 거부하거나 등록하지 않는다.
구현된 수신 경로와 실제 외부 계정에서의 검증은 [운영 문서](../operations/provider-runbook.md)에서 구분한다.
이벤트와 AI 도구는 수신자와 권한이 정해지기 전에는 외부로 공개하지 않는다.
