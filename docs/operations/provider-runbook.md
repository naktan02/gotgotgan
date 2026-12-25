# 외부 연동을 켜기 전에 확인할 것

[HTTP 실행 조립](../../backend/src/entrypoints/http/production-runtime.ts)에서 검색과 자동완성은 로컬 소스만 쓴다.
검색용 비밀 파일이 있어도 일반 가져오기와 외부 쓰기가 켜지지 않는다.

| 경로 | 확인할 것 |
|---|---|
| 일반 전송 | 소스·대상과 인증 구현의 등록 여부. 현재 기본 조립은 비어 있다 |
| 웹 가져오기 | [전용 작업자와 설정](worker-runtime.md), 원본 만료, 허용한 출처 |
| 상세 확인 | 작업자 가동과 출처별 확인 권한. 수집과 저장 성공을 따로 판단한다 |
| 외부 서비스에 쓰기 | 대상의 쓰기 권한과 외부 결과를 확인한다. 전송 기록만으로 재시도하지 않는다 |

실제 계정 시험 전에 세션 책임자, 호출량·보관 한도와 중단 조건을 정한다.
출처별로 수집을 멈춰도 개인 보관함을 유지한다.

## 검색 어댑터 단독 시험

아래 묶음은 시험 구성이다. 배포 환경이 지정한 HTTPS 주소와 보호된 단일 행 비밀 파일을 쓴다.
주소에 자격 증명·쿼리·조각을 넣지 않는다.

```text
NAVER: PLACE_NAVER_SEARCH_ENDPOINT
       PLACE_NAVER_CLIENT_ID_FILE
       PLACE_NAVER_CLIENT_SECRET_FILE
       PLACE_NAVER_TIMEOUT_MILLISECONDS

Kakao: PLACE_KAKAO_SEARCH_ENDPOINT
       PLACE_KAKAO_REST_API_KEY_FILE
       PLACE_KAKAO_TIMEOUT_MILLISECONDS

Google: PLACE_GOOGLE_PLACES_BASE_URL
        PLACE_GOOGLE_PLACES_API_KEY_FILE
        PLACE_GOOGLE_TIMEOUT_MILLISECONDS
```

한 출처의 설정을 모두 생략하면 시험에서 제외한다. 일부 값만 있으면 구성을 거부한다.
기본 시험은 비식별 표본으로 재생한다. 별도 허용 시 `PLACE_PROVIDER_LIVE_SMOKE=1`과
`PLACE_PROVIDER_LIVE_QUERY`를 지정하고 한 묶음 이상을 준비한다.

```powershell
npm run test:provider-live --workspace @place/backend
```

출처별 지연·오류·빈 결과와 선택·로컬 재사용을 대조한다. 한 출처의 실패가 전체 실패로 번지면 중단한다.
Google 사진 리소스 이름은 저장하지 않는다. 자동완성 토큰은 서버에서만 관리한다.
만료된 검색 세션과 노출 기록을 정리할 때 공용 장소 판정 근거를 보존한다.

## 이전 커넥터와 진단 경로

입력마다 Playwright browser를 시작하지 않는다. NAVER first-party UI가 공식 fallback보다 실제로
유의미하게 낫다는 측정이 있을 때만 별도 discovery spike에서 network contract, session/header,
drift, latency를 분류한다. 안정된 direct HTTP adapter와 공식/local fallback이 없으면 hot path로
활성화하지 않는다.

연결 목록 Import에서 회원 session은 하나의 Place Connector 확장이 사용하며 Provider별 exact-origin
permission, session probe, 일회성 grant, batch 상한, progress/cancel, tab/listener/resource close를
점검한다. Provider cookie·token·profile 경로는 Place로 보내지 않는다. Provider별 확장을 만들지 않고
NAVER·Kakao·Google Adapter의 delivery state를 따로 기록한다. 가져온 snapshot의 private Collection
저장은 Provider profile 없이 실행한다. 후속 상세 보강은 별도 read-only workload로 운영하고 회원
ID나 목록 이름을 전달하지 않는다. 현재 NAVER 상세 source는 vendored TraceForge Runner SDK와 배포가
지정한 Runner/Pack version·SHA-256을 사용한다. production activation과 live 재검증은 별도 gate다.
challenge가 나타나면 request를 멈추고
profile을 폐기한다. CAPTCHA·영수증 인증 자동 답변, IP 회전, cookie/token 반출은 허용하지 않는다.
운영 전 freshness와 refresh batch를 명시하고, `changed` 관찰은 Canonical 자동 덮어쓰기가 아니라
Resolution/review 입력으로만 사용한다. `provider-interaction-required` Job은 자동 재수집하지 않으며,
운영자 재개 명령/UI는 후속 작업이다.

실제 Whale/NAVER 확장 경로를 검증하기 전의 진단·재현용 회원 로컬 NAVER 관찰은
[`../../apps/member-connector/README.md`](../../apps/member-connector/README.md)의
두 단계 명령을 따른다. login에서는 캡처가 꺼져 있고, observation은 먼저 화면 origin만 body opt-in해
provider 하위 origin 후보를 값 없이 찾는다. 후보를 검토한 뒤 필요한 exact origin만 추가한다. profile과
report는 저장소·DB·Docker volume 밖의 서로 겹치지 않는 private 경로를 사용한다. 보고서 ID와 응답 수
외에는 CLI 결과에 경로 또는 Provider data를 출력하지 않는다. 현재 보고서를 서버에 제출하거나 live
Worker를 깨우는 명령은 없으며, 이를 수동 복사로 우회하지 않는다.

진단용 전체 로컬 수집은 같은 문서의 `member-connector:collect:naver` 명령을 사용한다. first-party session
page와 API base는 관찰 결과를 deployment 환경으로 주입하고, folder/bookmark page size·응답 크기·
전체 목록/장소 상한·timeout·요청 간격을 모두 명시한다. 실행 전 first-party profile API가 로그인
상태로 인식하는지 확인한다. 301/302/401/403/405는 장소 schema로 parse하지 않고 재로그인 또는
Provider drift가 필요한 user-action 상태로 분류한다. 성공해도 현재는 합계만 출력하고 수집 값은
폐기하므로 ImportBatch가 생성됐다고 해석하지 않는다.

전용 Playwright profile의 로그인 성공은 더 이상 제품 활성화 gate가 아니다. 확장 활성화는 별도
Connector 계약/위협 모델, fake Provider E2E, Chrome/Edge·Firefox build, NAVER existing-session opt-in
smoke, 비식별 replay fixture, 공개 BFF upload receipt가 모두 통과해야 한다. Safari는 macOS
packaging/signing/install/live evidence 전까지 `integration-gated`다. 확장 미지원·미설치 경로는 수동
JSON/file capture를 사용하며 사용자별 localhost 서버나 native host로 우회하지 않는다.

현재 Connector 계약, NAVER Provider Adapter, exact optional permission, fake port 단위 검증,
Chromium·Firefox Manifest V3 build와 manifest 검사는 source-only로 통과한다. Chromium 산출물 하나를
Chrome·Edge·Whale에 사용한다. Whale은 실설치 smoke가 없으므로 build 호환과 실제 지원을 구분한다.
Firefox는 별도 산출물과 website content data declaration을 검사한다. Web의 공개 BFF route는 있지만
Backend grant/capture receiver와 PostGIS ImportBatch 영속화도 source-only로 연결됐다. 운영 활성화 전에는
공개 origin, grant TTL과 상한, capture keyring·private volume, Web/Backend timeout을 모두 주입하고
Whale에서 기존 NAVER session을 쓰는 실제 한 번의 전체 목록 smoke를 수행한다.
