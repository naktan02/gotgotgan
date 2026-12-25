# 외부 장소 서비스별 연결 경계

[현재 가져오기·내보내기 판단](saved-place-web-import-feasibility.md)과 아래의 검색 어댑터를 구분한다.
기본 HTTP 검색은 로컬 자료만 사용한다. 외부 검색 코드는 `source-only`다.

| 검색 어댑터 | 지원하는 동작 | 제한 |
|---|---|---|
| NAVER 지역 검색 | 검색·응답 범위 필터·원문 링크 | 안정된 장소 ID, 추가 페이지, 상세·사진을 보장하지 않는다 |
| Kakao 지역 검색 | 장소 ID·사각형 영역·페이지와 원문 링크 | 상세와 사진은 별도다 |
| Google Places | 텍스트 검색·다음 페이지·영역 제한 | 선택 뒤 상세와 사진 한 건을 출처·저작자와 함께 조회할 수 있다 |

검색 제안은 Google 자동완성, 카카오 키워드 검색, 네이버 지역 검색을 구분한다.
세션·헤더·응답 형식은 각 어댑터에 둔다. 외부 결과는 만료되는 `resultId`와 `kind=provider`로 표시한다.
장소 판정 후의 `kind=canonical`만 공용 ID를 쓴다. 분류 연결이 없는 필터는 지원 불가로 반환한다.

공통 HTTP 구현은 재지정 거부, 응답 형식·크기, 제한 시간과 재시도·안전한 오류만 담당한다.
출처별 공식 API·파일·로그인·상세·외부 쓰기의 허용 여부를 각각 결정한다.
전용 수집 도구의 선택은 허용된 범위 안에서만 한다.

## 목록 수집과 상세 확인

[기존 처리 순서](../domain/ingestion-and-resolution.md)와 [변경할 저장 구조](../data/personal-places.md)를 구분한다.
네이버 상세 확인은 버전과 해시를 고정한 TraceForge Runner와 Pack을 쓴다. 실제 가동은 `integration-gated`다.
추가 인증이 나오면 중단한다.

이전 확장 설계에서는 하나의 호스트에 `SavedPlaceSource`를 주입했다. 탭·권한·메시지는 브라우저 쪽에서 격리한다.
실제 회원 브라우저에서의 지원 범위는 [운영 기준](../operations/provider-runbook.md)을 따른다.

현재 진단용 로컬 커넥터의 첫 관찰 pass는 `naver.com` 하위 응답의 method·origin·query 없는 path template·
status·content type만 기록한다. JSON body 구조는 설정에서 정확히 opt-in한 origin에만 허용하며 값은
저장하지 않는다. 발견한 origin과 키 구조를 검토해 NAVER 전용 adapter fixture가 승인되기 전까지
endpoint, selector, HTTP replay를 추가하지 않는다. 이 Place-local 한 개 adapter 증거만으로 공통
Acquisition Runtime을 추출하지 않는다.

진단용 로컬 NAVER 수집 leaf는 관찰된 current `folders/shareId`, `bookmarks/count`와 legacy
`folderList/shareID`, `bookmarkList/totalCount`를 adapter 안에서만 수용한다. folder와 bookmark를
각각 끝까지 pagination하고 별칭·memo·분류/지역 코드·시각·availability를 누락하지 않는다.
first-party 페이지 안에서 요청하므로 browser cookie/header는 밖으로 나오지 않으며 CLI는 합계만
반환한다. 전용 Playwright profile은 주 회원 session 경계가 아니며 observation·fixture/replay·E2E·
통제된 fallback으로만 유지한다. 같은 collector를 확장 NAVER Adapter도 조립하며 source list ID·이름·
목록 순서·장소 순서를 보존한다. capture submission은 Backend receiver와 실제 PostGIS까지
source-only로 검증했으며, Provider 실계정 smoke 전에는 활성 상태로 간주하지 않는다.
