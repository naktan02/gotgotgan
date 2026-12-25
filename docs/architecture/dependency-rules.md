# 모듈이 참조할 수 있는 코드

| 위치 | 허용 방향 |
|---|---|
| domain | 업무 규칙만 사용한다. 상위 계층과 실행 환경을 가져오지 않는다 |
| application | 외부 기능에 필요한 인터페이스를 정한다 |
| adapters | 업무 모듈이 요구한 인터페이스를 구현한다 |
| transport | 모듈의 공개 기능을 호출한다 |
| entrypoints | 모듈을 조립한다. 모듈에서 실행 진입점을 가져오지 않는다 |
| platform | 선언된 의존만 허용한다. 회원 경계가 인증 세션을 사용할 수 있고 역방향은 금지한다 |

다른 저장소의 소스를 직접 가져오지 않는다. 공용 `controllers`, `services`, `repositories`에 기능을 모으지 않는다.
기존 화면 계층은 [저장소 지침](../../AGENTS.md)을 따른다.
[모듈 배치](module-layout.md) · [구조 검사](../testing/architecture.md)
