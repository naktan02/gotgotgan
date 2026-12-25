# 프로세스와 배포 경계

[배포 선언](../../deploy/release-source.v1.json)은 동일한 커밋에서 만든 이미지 세 개를 역할 여섯 개에 배정한다.

| 이미지 대상 | 실행 역할 | 접근과 수명 |
|---|---|---|
| `web-runtime` | `web` | 회원용 공개 진입점이다. 사용자 세션을 관리한다 |
| `admin-web-runtime` | `admin-web` | 제한된 경로에서 별도 관리자 인증을 사용한다 |
| `backend-runtime` | `backend` | 내부 HTTP 요청을 처리한다 |
| `backend-runtime` | `transfer-worker` | 승인한 스냅샷만 반영한다. 외부 로그인이나 상세 응답을 기다리지 않는다 |
| `backend-runtime` | `worker` | 설정한 수집과 상세 확인을 실행한다. 실제 계정 접근은 별도 검증이 필요하다 |
| `backend-runtime` | `migration` | 운영자가 [DB 준비](../operations/database-runbook.md)를 한 번 실행한다 |

[기동과 종료](lifecycle-and-failure-model.md) · [작업자 명령](../operations/worker-runtime.md) · [DB와 네트워크](../data/postgresql-postgis.md)

## 브라우저와 서버 사이에서 무엇이 이동하는가

```mermaid
sequenceDiagram
  participant B as 회원 브라우저
  participant S as 곳곳간 서버
  participant W as 저장 작업자
  S-->>B: 제한된 수집 권한
  B->>S: 허용한 스냅샷 제출
  alt 권한·용량 확인 통과
    S-->>B: 접수 기록
    B->>S: 저장 승인
    S->>W: 승인된 항목
    W-->>S: 개인 목록 저장 결과
    S-->>B: 결과 조회
  else 만료·범위 초과
    S-->>B: 수신 거부
  end
```

| 경계 | 지켜야 할 조건 |
|---|---|
| 회원 PC | [진단용 커넥터](../../apps/member-connector/README.md)가 창과 프로필, 제한된 네트워크 관찰을 관리한다. 종료·취소 시 임시 자료를 정리한다 |
| 서버 | 수집 권한의 범위와 만료를 검사한다. [암호화한 원본](../data/captures-and-retention.md)을 분리하고 만료 정리는 별도 작업으로 실행한다 |
| 배포 이미지 | 회원 PC 실행 파일과 Electron을 넣지 않는다. 실제 설치·서명·갱신과 로그인은 별도로 확인한다 |

## 설정을 확인하는 시점

| 시점 | 조건과 실패 처리 |
|---|---|
| 웹 시작 | 회원·관리자의 OIDC 클라이언트와 비밀, 키 묶음과 세션 공간을 분리한다. 일부 인증 설정만 있으면 중단한다 |
| 회원 요청 | 서버 DB의 세션으로 정해진 서버 경로를 호출한다. 브라우저에는 식별 쿠키만 주고 토큰과 내부 주소를 숨긴다 |
| 외부 API 설정 | 주소·비밀 파일·제한 시간이 모두 있어야 켠다. 모두 없으면 끄고 일부만 있으면 시작을 거절한다 |
| 수집 활성화 | 출처별 로그인, 프로필 수명과 암호화, 취소·재시작을 검증한다. 외부 장애 중에도 개인 검색은 유지한다 |
| 외부 공개 | 로컬 설정만 개발 포트를 연다. Gateway 연결 전 이미지·준비 상태, OIDC·내부 목적지, 헤더 제한·복귀 절차를 확인한다 |
| 장애 복구 | 세 이미지를 검증된 같은 커밋으로 되돌린다. DB 변경을 자동으로 되돌리지 않는다 |

빌드와 Compose 설정 검사는 소스 검증이다. [연동 조건](../../deploy/README.md) 충족과 실제 가동, [복구 성공](../operations/incident-and-rollback.md)은 각 환경에서 확인한다.
