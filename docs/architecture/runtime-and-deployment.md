# 실행 프로세스와 배포 구조

곳곳간은 한 프로그램에 모든 일을 넣지 않는다.
사용자 요청, 외부 수집, Import 반영과 유지보수 작업을 필요한 프로세스로 나눈다.

## 현재 프로세스

| 프로세스 | 역할 |
|---|---|
| Member Web | 사용자 화면과 서버 Session |
| Admin Web | 관리자 전용 화면 |
| Backend HTTP | Places, Library, Search와 공개 API |
| Materialization Worker | 승인된 Import를 Canonical Place와 Library에 반영 |
| Acquisition Worker | 외부 Provider 수집 후보. 실제 운영 연결은 별도 검증 필요 |
| Maintenance command | 만료 Capture 정리 같은 1회 작업 |

프로세스를 나눠도 Module의 데이터 소유권은 바뀌지 않는다.

## Backend와 Worker

Backend HTTP는 항상 요청을 받을 수 있는 프로세스다.
Worker는 같은 Backend package를 사용하지만 별도 명령으로 실행한다.

Materialization Worker는 이미 저장된 Snapshot을 처리한다.
외부 Provider에 직접 로그인하지 않는다.

Provider 상세정보 수집도 별도 Job으로 처리한다.
개인 Library 저장이 이 Job 완료를 기다리게 하지 않는다.

## Acquisition Worker

외부 계정의 실제 수집 Worker는 아직 모든 운영 조건이 준비된 상태가 아니다.

필요한 조건:

- 실제 Browser Profile 수명 관리
- Provider 로그인 흐름
- Capture 저장 위치와 암호화
- 취소·재시작·정리
- 실제 Provider별 검증

일부 코드와 `--check`가 있다는 이유만으로 운영 수집이 활성화됐다고 쓰지 않는다.

만료 Capture 정리는 별도 유지보수 명령으로 실행한다.
일반 Web/Backend 시작 때 자동으로 큰 정리 작업을 수행하지 않는다.

## Member Connector

`apps/member-connector`는 회원 PC에서 외부 장소 목록을 조사·수집하는 별도 경계다.
Server Web/Backend/Worker의 확장 프로세스가 아니다.

Connector가 맡는 것:

- 사용자 Browser/Profile과 창
- 제한된 Network 관찰
- 임시 수집 Memory
- 완료·취소 뒤 정리

서버 Docker 이미지에 Electron과 회원 PC Browser Runtime을 넣지 않는다.

실제 설치·업데이트·서명과 로그인된 Browser 검증은 별도 수용이 필요하다.
Fixture와 진단 CLI 성공을 실제 Provider 연결 완료로 보지 않는다.

## Connector Capture 흐름

현재 Source에는 다음 경로가 있다.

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

Backend가 짧은 Capture 권한과 수신을 관리한다.
수집 파일은 암호화된 별도 저장 위치에 둔다.

실제 Provider Session 검증이 끝나기 전에는 전체 기능을 활성 상태로 표시하지 않는다.

## Web 인증

Member Web과 Admin Web은 인증 상태를 공유하지 않는다.

Member Web:

- 사용자용 OIDC client
- 사용자 Session namespace

Admin Web:

- 별도 OIDC client
- 별도 client secret
- 별도 keyring
- 별도 Session namespace

일부 인증 설정만 있는 경우에는 시작하지 않는다.

Web의 OIDC BFF는 서버 DB에 Session을 저장한다.
Browser에는 opaque Cookie만 둔다.

Membership API는 이 Session을 이용해 Backend의 고정 Route를 호출한다.
Browser가 access token과 Backend 내부 주소를 받지 않는다.

## Provider HTTP 연결

Backend가 공식 Provider API를 사용할 때는
endpoint, secret 파일과 timeout 설정이 모두 있을 때만 켠다.

설정 묶음이 빠졌으면 기능을 비활성화한다.
일부 값만 들어오면 시작 단계에서 실패한다.

Provider 장애가 개인 Library의 로컬 검색까지 막지 않게 한다.

## Docker 이미지

하나의 multi-stage Dockerfile에서 다음 target을 만든다.

- `web-runtime`
- `admin-web-runtime`
- `backend-runtime`

Worker는 Backend image를 다른 command로 사용한다.

서버 image에는 회원 PC Connector binary를 넣지 않는다.

Base Compose는 host port를 기본 공개하지 않는다.
로컬 overlay에서만 개발용 port를 연다.
운영 overlay는 검증된 immutable image 좌표를 사용한다.

## Release 단위

Web, Admin Web과 Backend image는 하나의 Place source revision에 묶인다.

애플리케이션 rollback에서는 세 image를 같은 검증된 revision으로 되돌린다.
DB migration을 자동으로 역실행하지 않는다.

정확한 Release 계약과 현재 상태는 `deploy/release-source.v1.json`과 배포 문서를 본다.
README에 현재 digest와 과거 Release 이력을 복사하지 않는다.

## DB Runtime

Place 전용 PostGIS는 별도 Compose 입력을 가진다.

- host port 기본 비공개
- 관리자·migration·runtime 계정 분리
- private data network
- persistent volume
- secret 파일 주입

DB가 실제 Web/Backend 환경에 연결됐는지는 배포 상태에서 따로 확인한다.
Source에 Compose 파일이 있다고 운영 DB가 활성화된 것은 아니다.

## 공개 Route

Member Web만 기본 공개 후보다.
Admin Web은 별도 제한된 Route가 필요하다.
Backend와 Worker는 일반 Browser가 직접 호출하는 공개 서비스가 아니다.

Gateway Route를 열기 전에 다음을 확인한다.

- immutable image
- health/readiness
- OIDC client
- 내부 upstream
- Header 제한
- rollback

## 완료 판단

다음은 서로 다른 상태다.

- Source가 있음
- local build가 됨
- Compose render가 됨
- local integration이 됨
- 실제 Identity/Gateway가 연결됨
- 실제 Provider가 연결됨
- 운영 배포와 rollback이 검증됨

문서에서는 이 단계를 섞어 쓰지 않는다.
현재 실제 상태는 저장소 README, `deploy/README.md`, 테스트와 실행 환경에서 확인한다.
