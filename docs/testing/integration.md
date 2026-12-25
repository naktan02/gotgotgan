# 서버 통합 검사

[시험 호스트와 실행 명령](../operations/database-runbook.md) · [검사 파일](../../backend/tests/integration/) · [실행 목록](../../package.json)

실제 실행 계정으로 공개 기능을 호출한다. 관리자 권한으로 제약을 우회하지 않는다.
각 표는 검토할 조건이다. 시험 통과 범위는 실행한 파일과 환경에서 확인한다.

## 보관함은 무엇을 보호해야 하는가

| 대상 | 바꿀 조건 | 기대 결과 |
|---|---|---|
| [개인 저장 API](../../backend/tests/integration/library-queries/personal-places-http.test.mjs) | 다른 회원·읽기 전용 권한·동시 수정·복원 대상 변경 | 권한과 버전을 지킨다. 다른 회원과 조건의 페이지 토큰을 거절한다 |
| [서버 조립](../../backend/tests/integration/database-migrations.test.mjs) | 가입 후 직접 저장과 재조회, 동시 종료 | 일반 실행 권한으로 저장한다. 종료는 한 번만 실행한다 |
| [개인 장소](../../backend/tests/integration/library-queries/personal-places.test.mjs) | 공용 ID가 없는 직접 등록, 마지막 목록 제외, 여러 건 복원 | 선택한 곳만 돌아온다. 기록 검색과 기본 추천을 분리한다 |
| [개인 메뉴](../../backend/tests/integration/library-queries/personal-places-http.test.mjs) | 시오 라멘 표기, 지로라멘 확인, 중복 소속, 다른 회원과 제외 이력 | 직접 확인한 메뉴만 찾아 한 번씩 표시한다. 다른 회원의 요청이나 메모가 메뉴 결과에 섞이지 않는다 |
| [목록 편집](../../backend/tests/integration/collection-first-library.test.mjs) | 생성·이름 변경·삭제, 순서 이동, 동시 수정 | 오래된 버전을 거절한다. 같은 명령은 한 번만 반영한다 |
| 태그와 별점 | 태그 생성·변경·삭제와 복수 조건, 별점 수정 | 회원별로 분리한다. 평가 이력을 유지한다 |
| [공개 탐색과 복사](../../backend/tests/integration/public-collection-discovery.test.mjs) | 개인 전용 항목과 공용 항목을 섞는다 | 공개 가능한 공용 항목과 순서만 복사한다 |
| 방문과 글 | 반복 방문과 첫·최근·횟수 요약, 글 수정과 버전 충돌 | 방문 건과 글 이력을 보호한다. 본문·미리보기와 공개 필드를 구분한다 |

## 가져오기에서 어디까지 확인하는가

[네이버와 Google 전송 검사](../../backend/tests/integration/transfer-operations/naver-personal-import.test.mjs)는 서버의 승인 API와 실제 저장 작업자를 실행한다.
미승인·취소·변조와 정상 저장에서 상세 확인 작업과 공용 변경은 모두 0건이어야 한다. 같은 회원의 다른 수집과 다른 회원의 같은 목록도 구분한다.

| 회원 PC에서 가져오기 | 성공 조건 |
|---|---|
| [임시 브라우저](../../apps/member-connector/src/acquisition/tests/playwright-authenticated-json-session.test.ts)와 [페이지 검사](../../apps/member-connector/src/acquisition/tests/naver-saved-place-collector.test.ts) | 모의 로그인·취소 뒤 창을 닫는다. 짧은 페이지도 끝까지 읽고 중복·다른 목록·누락을 거절한다 |
| [Takeout 변환](../../apps/member-connector/src/adapters/providers/google/tests/takeout.test.ts)과 [반출](../../backend/src/modules/transfers/tests/google-maps.test.ts) | 합성 CSV와 GeoJSON에서 메모·댓글·좌표를 구분한다. 반출은 20개·2,048자·2천 행 한도와 수식 입력을 대조한다 |
| [변경 선택](../../apps/member-connector/src/entrypoints/cli/review.test.ts)과 승인 | 내용 일부만 덮어쓰거나 전체를 무시할 수 있다. 메모 열의 누락도 대조한다. 다른 원본이 쓰는 글은 마지막 연결을 지울 때까지 유지한다 |
| 개인 저장과 기록 | 51개 목록을 나눠 보관해도 명령 재전송으로 중복되지 않는다. 두 목록에 있는 동일한 메모는 한 번 남고 다른 회원의 기록 검색이나 지도 반출에 나오지 않는다 |
| 재가져오기 미리보기 | 한 목록의 신규·기존·변경·복원·중복을 저장 후 목록과 대조한다. 제외 후 이전 미리보기 승인과 동일 북마크의 장소 바꿔치기를 거절한다 |

실계정 로그인과 운영 배포는 별도 검증 항목이다. Google 계정의 최종 저장은 아래 실검증에서 확인했다.

| 공유 링크 검사 | 성공 조건 |
|---|---|
| [페이지와 병렬 처리](../../backend/src/modules/providers/tests/naver-shared-list-batch.test.ts) | 500건씩 받을 수 있으면 2천 건을 네 번에 읽는다. 전체 230건을 100·100·30건으로 반환해도 끝까지 읽는다. ID가 다르거나 항목 수가 맞지 않으면 그 목록을 통째로 거절한다 |
| [수집부터 개인 저장까지](../../backend/tests/integration/transfer-operations/web-import-acquisitions.test.mjs) | 외부 응답만 대체한다. 2,000건을 중단 후 다시 수집하지 않고 복구해 승인한다. 50건씩 원본 순서를 대조한다 |

[작업 한도](../operations/worker-runtime.md#웹-목록-수집)와 [실계정에서 남은 확인](../integrations/saved-place-web-import-feasibility.md)은 별개다.

### 한국어 Google Takeout 저장 대조

2026-12-25 UTC에 Google Drive로 받은 `저장됨` ZIP을 격리된 PostgreSQL에서 검증했다.

| 단계 | 결과 |
|---|---|
| 가져오기 | 목록 7개의 장소 항목 178건이 원본과 일치했다. 여러 목록에 속한 장소를 합치면 개인 장소 150곳이다 |
| 개인 기록 | 원본 메모 2건이 저장된 내용과 일치했다. 표본에는 댓글이 없었다 |
| 재가져오기 | 같은 파일의 장소 항목 178건이 기존 항목으로 분류됐다. 개인 장소 수는 150곳으로 유지됐다 |
| 반출 | 지도 장소 링크 178건을 CSV로 돌려받았다. 표본에 Google Place ID가 없어 묶음 저장 링크는 0개였다 |
| Google 지도 저장 | CSV의 개별 링크로 장소 한 곳을 열어 새 비공개 목록에 저장했다. Chrome을 새로고침한 뒤 `저장됨`에서 목록을 다시 열어 비공개 상태와 같은 장소를 확인했다 |

### 별도 수집 작업

```mermaid
flowchart TD
  subgraph server["기존 가져오기 통합 시험"]
    P["Provider connection"] -->|"✅ ImportBatch 생성"| B["수집 또는 스냅샷"]
    B -->|"✅ 항목 기록"| I["ImportItem"]
    I -->|"✅ 검토 또는 저장 처리"| O["관측·후보·판정"]
    O -->|"✅ 공용 ID 결정"| C["공용 장소"]
    C -->|"✅ 승인한 소속 기록"| L["개인 목록"]
  end
```

[전송과 수집의 적용 범위](../domain/ingestion-and-resolution.md)를 구분한다.

| 조건 | 확인할 결과 |
|---|---|
| 같은 외부 ID를 여러 회원이 요청 | 확인 작업을 공유하되 회원별 소속과 출처를 보존한다. 상세가 `pending`이어도 저장한다 |
| 승인·취소·재개·재전송 | 고정한 원본 목록과 항목 순서가 유지된다. 회원·상태·묶음이 다르면 이전 커서를 거절한다 |
| [출처와 내보내기 제약](../../backend/tests/integration/transfer-operations/migration-legacy-upgrade.test.mjs) | 연결을 임의로 만들지 않는다. 대상 ID가 없는 추가 요청은 구조 변경을 막는다 |
| 상세 재확인 | 최초·동일·변경 응답과 해석기 변경을 구분한다. 일시 장애와 사용자 개입을 분리하고 기한을 확인한다. 관측이 공용 정보를 덮어쓰지 않는다 |
| 원본 만료 | 브라우저 프로필과 비밀을 노출하지 않는다. 보관 기간이 지난 파일과 관련 DB 기록을 정리한다 |

## 브라우저·커넥터의 검증 범위

| 조건 | 검사 |
|---|---|
| 가져오기 화면 | `enriching`에서 검토를 막고 `needs-review`에서 허용한다. 데스크톱·모바일에서 원본 목록·항목·장소 ID와 지도 링크를 확인한다 |
| 로컬 진단 | 로그인 중 응답 수집을 끈다. 정확한 출처에서 동의한 본문만 제한된 크기로 읽는다. 하위 출처는 메타데이터만 허용한다 |
| 진단 보고서 | 쿼리·동적 경로·민감 키와 값을 제거한다. 비공개 새 파일로만 쓰고 취소 시 브라우저를 닫는다 |
| 의존 방향 | 업무 코드의 Playwright·파일 시스템 참조와 다른 작업 공간 패키지 의존을 막는다 |
| 네이버 목록 | `folders/shareId`·`bookmarks/count`와 `folderList/shareID`·`bookmarkList/totalCount`의 전체 페이지를 읽는다. 별칭·메모, 원문 주소·분류, 시각·이용 상태를 대조한다 |
| 잘못된 응답 | 출처 변경·로그인 이동, 형식 변경·용량 초과, 총량 초과 시 값을 출력하지 않는다. 실제 합계 확인에는 로그인 표시와 제공자 응답이 모두 필요하다 |
| 확장 계약 | 출처와 작업에 묶인 권한, 버전과 설치 참조, 페이지별 전송과 체크섬·접수 기록을 검사한다. 진행·취소와 브라우저 감지도 확인한다 |
| 설치 범위 | [브라우저별 근거](../api/connector-v1.md)를 구분한다. 시험 출처부터 접수까지 재전송·부분 실패, 여러 설치·연결 해제와 자원 반환을 검증한다 |

실계정 진단은 선택 실행이다. 계정·쿠키·응답 값·프로필 경로를 추적 파일, 화면 캡처와 CI 결과물에 남기지 않는다.

## 다른 경계를 통과할 때

| 대상 | 검사 |
|---|---|
| 회원 권한 | 회원 생성·조회, 마지막 소유자 보호, 권한과 감사의 동시 확정을 검사한다. 잘못된 ID에 정보를 노출하지 않는다 |
| OIDC | DB에서 로그인 요청을 한 번만 소비한다. 다른 프로세스가 암호화한 세션을 복원한다. 로그아웃 후 재사용과 임의 수정을 거절한다 |
| 공개 프로필 | 공개 이름을 재할당하지 않는다. 공개 목록과 회원별 커서를 분리한다. 본인·중복 신고와 검토 결과, 이의 한도·삭제 후 정리를 확인한다 |
| 검색과 지도 | 이름·분류·영역과 개인 조건을 조합한다. 익명 응답과 회원별 커서를 분리한다. 대표 자료에서 GIN·GiST 사용을 확인한다 |
| 장소 상세 | 공용 검색 문서에 권한 있는 회원의 보관함·방문 요약만 조립한다. 토큰 오류·폐기·이전 ID·공용 정보 지연을 나눠 본다 |
| 자동 완성 | 같은 세션은 후보 ID를 재사용하고 만료 참조는 거절한다. 선택한 후보만 관측하고 명시적 적용을 반복해도 장소와 판정이 중복되지 않는다 |

[배포 검사](../../ci/README.md)는 고정한 이미지의 실행 사용자, 소스 표식과 준비 상태, 작업자와 출처 증명을 대조한다.
실제 Identity·Gateway 연결과 운영 복구는 [대상 환경](../../deploy/README.md)에서 확인한다.
