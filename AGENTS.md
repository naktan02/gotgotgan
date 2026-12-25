# 곳곳간 작업 규칙

상위 Workspace 규칙을 먼저 따른다.
곳곳간은 다른 저장소 소스 없이 독립적으로 빌드·검증할 수 있어야 한다.

수정 전에 `git status`, 관련 diff와 필요한 테스트를 확인한다.
기존 사용자 변경을 덮어쓰지 않는다.

전체 Workspace 문서와 Place 장기 계획은
실제 프로젝트 사이 연결을 바꾸는 작업에서만 읽는다.

화면 작업은 `apps/web/DESIGN.md`를 따른다.
폴더 구조를 바꿀 때는 `docs/architecture/module-layout.md`를 먼저 본다.

## 곳곳간이 맡는 일

- 실제 장소의 공통 ID와 기본 정보
- 외부 Provider 관찰 정보
- 개인 Library와 Collection
- 방문 기록
- 글
- 공개 범위
- Provider 연결과 가져오기
- 장소 중복 판단과 이력
- 곳곳간 회원·역할·자원 권한

Identity는 사용자가 누구인지 확인한다.
곳곳간은 자기 회원 상태와 실제 자원 권한을 직접 판단한다.

Gateway는 외부 요청 전달만 맡는다.
다른 제품 DB와 소스를 직접 읽거나 수정하지 않는다.

## Backend 구조

Backend 기능은 `backend/src/modules/<module>` 아래에 둔다.

기능 안에서는 필요할 때 다음 순서를 사용한다.

```text
domain <- application <- adapters / transport
```

업무 규칙에서 HTTP Framework와 DB 구현을 직접 import하지 않는다.
루트 entrypoint는 실제 구현을 조립하고 프로세스 시작·종료만 맡는다.

저장소 전체를 덮는 `controllers`, `services`, `repositories` 폴더를 만들지 않는다.

HTTP 서버와 외부 수집 Worker는 별도 프로세스로 실행할 수 있다.
업무 규칙은 entrypoint에 넣지 않는다.

## Web 구조

기본 의존 방향:

```text
app -> shells / features / domains / platform / shared
shells -> features / domains / platform / shared
features -> domains / platform / shared
domains -> platform / shared
platform -> shared
```

`components`, `services`, `stores`, `hooks` 같은 큰 공용 폴더에 모든 기능을 몰아넣지 않는다.

Route 파일은 얇게 유지한다.
Provider·Browser SDK는 platform 쪽에서 연결한다.
업무와 무관한 작은 UI 도구만 shared에 둔다.

## 데이터와 외부 Provider

Provider 응답은 관찰 자료다.
그 값을 그대로 Canonical Place에 덮어쓰는 명령으로 사용하지 않는다.

schema를 바꾸면 새 migration을 추가한다.
일반 runtime 계정은 DDL과 migration을 실행하지 않는다.

실제 Provider 로그인과 지도 검증은 선택형 live test로 둔다.
기본 CI는 결정적인 fixture를 사용한다.

## 브라우저와 비밀값

브라우저에 다음을 보내지 않는다.

- DB credential
- Provider credential
- workload credential
- Browser Profile 경로
- 내부 Capture 저장 위치
- 내부 서비스 주소

실제 비밀값, 사용자 자료와 원본 Provider payload를 Git과 일반 로그에 남기지 않는다.

## 완료 전 검사

저장소 루트에서 다음을 기본 검사로 사용한다.

```powershell
npm run check
```

필요하면 해당 기능의 더 좁은 테스트를 먼저 실행한다.
최종 handoff에서는 실행하지 않은 검사를 구분해서 말한다.

구조나 계약을 바꿨다면 관련 문서와 테스트도 같이 갱신한다.
