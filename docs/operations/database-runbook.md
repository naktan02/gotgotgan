# 데이터베이스 준비와 복구

| 목적 | 시작 위치 |
|---|---|
| 빈 로컬 DB 준비 | [로컬 개발](local-development.md)에서 DB 기동과 설정을 마친 뒤 같은 문서의 스키마 준비 단계를 실행한다 |
| 기존 백업이나 수집 파일 확인 | [개발 저장 공간](development-storage.md)에서 종류와 보존 이유를 확인한다. 새 DB에 자동으로 넣지 않는다 |
| 구조 변경 검토 | [마이그레이션 규칙](../data/migrations.md)에서 실행 권한과 실패 조건을 확인한다 |
| 운영 복원 연습 | [복원 시험](../data/backup-and-restore.md)으로 대상과 키를 분리해 검증한다 |

## 배포 환경에서 구조를 적용하는 방법

1. [DB 선언](../../deploy/database-runtime.json)과 [실행 구성](../../deploy/compose.database.yml)의 대상이 곳곳간 전용 `place`인지 확인한다.
2. 역할별 보호 파일을 주입하고 운영자 환경에서 아래 명령을 실행한다.
3. 적용에 실패하면 기동을 멈춘다. 이력을 수동으로 바꾸거나 자료 삭제로 제약을 우회하지 않는다.

```powershell
npm run database:prepare --workspace @place/backend
```

## 일회용 DB에서 변경을 확인하는 방법

Docker가 만든 시험 컨테이너에 접근할 수 있는 호스트를 지정한다. 저장소 루트에서 실행한다.

```powershell
$env:PLACE_DATABASE_TEST_HOST='<test-owned-host>'
npm run test:database
```

| 점검 | 기대 결과 |
|---|---|
| [권한과 반복 실행](../../backend/tests/integration/database-migrations.test.mjs) | 첫 준비와 재실행이 성공한다. 실행 계정의 구조·소유권·이력 변경은 거부된다 |
| 동시 요청 | 마지막 소유자가 유지되고 여러 연결 풀에서 암호화한 브라우저 세션을 읽는다 |
| 조회 | 공간·이름 검색 인덱스와 [개인 소속](../data/personal-places.md)의 소유권을 확인한다 |

## 실제 운영을 시작하기 전

- 암호화한 외부 사본의 위치, 백업 주기와 보존 기간을 정한다.
- 복원 담당자, 훈련 주기와 경보 대상을 정한다.
- 허용할 자료 손실 시간과 복구 목표 시간을 정하고 실제 복구 기록과 대조한다.

일회용 복원 결과인 `place-database-recovery-evidence.v1`은 해당 시험 환경에만 적용한다.
실제 운영 DB에서 실험하거나 다른 서비스 DB와 조인하지 않는다. 비밀은 Git과 일반 로그에서 제외한다.
