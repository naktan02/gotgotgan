# 한국 장소 전국 수집 당시의 범위와 검증 기록

**전국 수집은 중단했다.** 아래 수치는 2026-10-02부터 지역 연결 작업까지의 로컬 적재 기록이다.
[개발 DB 삭제와 남은 파일](../operations/development-storage.md) · [현재 계획](../plans/personal-library.md)

| 당시 범위 | 포함한 것 | 확인 한계 |
|---|---|---|
| 초기 적재 | 일반 상가까지 원천 업종·장소명·주소를 보존했다 | 원천 행 수와 고유 장소 수는 다르다 |
| 위치와 상태 | 좌표·분류·상태를 확보하고 [자체 검색](../adr/0023-use-canonical-catalog-for-interactive-home-search.md)에 발행했다 | 관광지 정밀 분류와 전국 전체의 확보율은 미확인이다 |
| 복구 | 중단된 작업 재개와 백업 복원을 구분했다 | 일간·정기·수동 갱신은 제외했다 |
| 별도 과제 | 주소 좌표 보완과 전국 원본 취득에 추가 인증이 필요했다 | 사진·리뷰·메뉴와 전체 영업시간·설명문은 제외했다 |

## 어디서 수집하는가

| 원천 | 대상·확보 상태 | 주소·좌표·자료 기준 |
|---|---|---|
| [소진공 전국 상가](https://www.data.go.kr/data/15083033/fileData.do) | 상업시설 16 CSV·2,772,484행 저장·검색 발행 | 도로명·지번·층·호·위경도 / 분기 파일·2026-06-30 기준 |
| [박물관·미술관](https://www.data.go.kr/data/15017323/standard.do)·[도시공원](https://www.data.go.kr/data/15012890/standard.do)·[관광지](https://www.data.go.kr/data/15021141/standard.do)·[휴양림](https://www.data.go.kr/data/15013111/standard.do) | 각각 1,074·18,295·897·186행 확보, 확인된 자료 발행 | 원천 주소·위경도 / 기관별 자료 기준일 |
| [한국관광공사 야영장](https://www.data.go.kr/data/15037499/fileData.do) | 5,138행 비공개 DB 저장 | 주소·시설 정보, 좌표 없음 / 2026-02-10 기준 |
| [한국관광공사 유원시설](https://www.data.go.kr/data/15061002/fileData.do) | 6,078행 비공개 DB 저장 | 영업소 주소·허가 상태, 좌표 없음 / 2023-12-31 기준 |
| [전국 관광안내소](https://www.data.go.kr/data/15151450/fileData.do)·[KOTIS 공개자료](https://kotis.visitkorea.or.kr:6443/publicData) | 공개 엑셀 1,250행 비공개 DB 저장 | 제공 주소·언어·시간, 좌표 없음 / 2026-10-02 취득, 자료 기준일 미제공 |
| [행안부 인허가](https://www.localdata.go.kr/) | 음식점·카페·제과점·유원시설·숙박, 전국 파일 미확보 | 도로명·지번·X/Y EPSG:5174 / 전체 CSV·업종별 자료 기준일 |
| [TourAPI](https://www.data.go.kr/data/15101578/openapi.do) | 관광·문화·레포츠·숙박·쇼핑·음식 보충, 키 없음 | addr1/addr2·mapx/mapy / 원천 수정일 |
| [한수정 수목원](https://www.data.go.kr/data/15109934/fileData.do)·[정원](https://www.data.go.kr/data/15109947/fileData.do) | 70·80행 저장·검색 발행 | UUID·주소·위경도 / 2022 선택 목록 |
| [배리어프리](https://www.data.go.kr/data/15111386/fileData.do)·[가족 문화시설](https://www.data.go.kr/data/15111391/fileData.do) | 12,550·8,580행 비공개 DB 저장 | 주소·위경도 / 2022 선택 목록, 원천 ID 없음 |
| [전국도서관](https://www.data.go.kr/data/15013109/standard.do) | 3,600행 비공개 DB 저장, 기관별 권리 검토 중 | 주소·위경도, 좌표 누락 104행 / 기관별 자료 기준일 |
| [문체부 문화시설 총람](https://www.mcst.go.kr/site/s_policy/dept/deptView.jsp?pSeq=2078&pDataCD=0417000000&pType=02) | 주소 충돌을 제외한 3,310행 비공개 DB 저장 | 주소만 제공 / 2025-01-01 기준·공공누리 1유형 |
| [Overture](https://docs.overturemaps.org/guides/places/) | 한국 주변 bbox 702,024행 확보, KR 주소 506,434행 비공개 DB 저장 | 주소·좌표·운영 관찰·행별 권리, 한국 소속과 이용 단위 검토 |
| [Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access) | 기본 36,525행과 같은 항목 36,235 QID의 새 원응답 관측 비공개 DB 저장 | CC0, 주소 누락 다수 / 원천 버전·좌표 한정자·참조 보존, 새 장소 수 증가로 해석하지 않음 |
| [한국 OSM](https://download.geofabrik.de/asia/south-korea.html) | 2026-09-30 원본 288.3 MB, 이름 있는 물리 객체 700,384행 비공개 DB 저장 | 명시 주소·원문 도형·좌표 방식 보존 / [ODbL 혼합 조건](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Horizontal_Map_Layers_-_Guideline) 검토 |

DB 저장은 원천자료 적재이고 검색 발행은 로컬 검색에서 조회되는 상태다. 놀이공원·식물원·63빌딩과 내부 시설도 후보에 포함되지만, 건물과 시설은 별도 이용 단위다. 선택 목록·주변 bbox·한국 주소 조건을 전국 전수로 해석하지 않는다.
소진 파일의 자료 기준일은 2026-06-30이다. 2026-08-05 공개 파일은 7월 행정구역의 전남광주통합특별시를 포함한 16개 지역 CSV이며 원본 ZIP과 지역 범위를 대조했다. 자료 기준일·행정구역 버전·등록일을 구분한다.
관광공사 3종의 순번은 고유 ID가 아니다. 업체 주소와 영업소 주소를 구분하고, 유원시설의 2023년 상태나 안내소 제공 시간을 현재 영업 확인으로 표시하지 않는다. 인허가 직접 CSV 요청은 403이었고 정상 브라우저 경로도 다운로드 전 탐색 단계에서 막혔다.

## 발급할 API 키

| 신청할 곳 | 필요한 선택 | 용도 |
|---|---|---|
| [공공데이터포털 TourAPI](https://www.data.go.kr/data/15101578/openapi.do) | 국문 관광정보 서비스 활용신청 | 관광·문화·레포츠 등 보충 |
| [공공데이터포털 인허가 API](https://www.data.go.kr/data/15154916/openapi.do) | 일반음식점부터 시작하고 사용할 휴게음식점·제과점·유원시설·숙박 서비스별 활용신청 | 전국 인허가 원본 보충; 파일로 확보한 원천은 API로 다시 전수 취득할 필요 없음 |
| [주소기반산업지원서비스 API 안내](https://business.juso.go.kr/jst/jstAddressApiList) | 도로명주소 **검색 API**와 좌표제공 **검색 API** 각각 신청 | 누락 주소의 좌표 보완 |

주소검색 API는 좌표를 반환하지 않는다. 좌표제공 API의 운영용 승인키가 따로 필요하며, 반환하는 UTM-K(GRS80) 좌표는 위경도로 변환해야 한다. [좌표 제공 안내](https://m1.juso.go.kr/addrlink/qna/qnaDetail.do?bulletinRefSn=128137&noticeMgtSn=128137&noticeType=QNA)·[운영용 승인키 안내](https://eng.juso.go.kr/addrlink/qna/qnaDetail.do?bulletinRefSn=138362&noticeMgtSn=138362&noticeType=QNA).
키 값은 보호된 파일에 저장하고 경로만 실행 설정에 전달한다. 현재 키는 미발급이며 실제 인증 응답·누락 좌표 자동 보완은 검증 전이다. 소진공과 이미 확보한 전국 파일은 이 키 발급을 기다리지 않고 처리한다.

## 주소를 좌표로 바꾸는 방법

- 원천 위경도를 검증해 사용한다. 행안부 X/Y는 원천 CRS를 확인해 EPSG:5174→WGS84로 변환한다. OSM 원문 좌표와 도형에서 계산한 대표점을 구분한다. 대표점은 입구·실측 위치가 아니다.
- 좌표가 없으면 원문 도로명·지번·층·호·지점명을 보존하고 정규화한 주소로 승인받은 주소 API나 [주소 위치정보 DB](https://www.data.go.kr/data/15050410/fileData.do)를 사용한다. API 키는 없으며 위치 DB는 본인 확인·이용 목적 심사가 필요해 미확보다. [Vworld 건물 자료](https://www.vworld.kr/dtmk/dtmk_ntads_s002.do?svcCde=NA&dsId=18)도 로그인이 필요하다.
- 이름·주소 일치는 검토 후보다. 같은 주소의 건물·박물관·사무실·식당을 자동 병합하거나 좌표를 복사하지 않는다. 원천 ID 재사용·새 업체 입점·층과 지점 차이를 확인한다.
- 0,0·도시 중심점·추정 경도로 누락을 채우지 않는다. Wikidata 복수 좌표·정밀도·한정자·참조를 보존하며 임의로 하나를 선택하지 않는다. 정밀도는 실측 정확도 보장이 아니다. 새 원응답의 버전을 과거 수집시점의 버전으로 소급하지 않는다.

## 중복 정리 기준

같은 원천의 동일 ID·동일 행은 중복 생성을 방지하고, 같은 ID에 내용이 다른 행은 충돌로 보류한다. 재정규화 이력과 같은 Wikidata QID의 새 관측을 새 장소나 제거할 중복으로 계산하지 않는다.
서로 다른 출처의 같은 장소 통합은 아직 완료되지 않았다. 이름·전체 주소·좌표·층·지점이 대응하는 후보를 대조하고, 건물과 내부 시설 또는 모순된 좌표는 따로 보존한다. 원본 관측을 삭제하는 대신 확인된 장소의 연결 이력을 남긴다.

## 상태와 초기 수집 복구

원천의 자료 기준일과 상태를 보존하며 과거 허가·폐업 상태를 현재 영업 확인으로 표시하지 않는다. 초기 수집 중단은 보존한 원본과 처리 결과로 재개한다. 실제 전국 폐업 확인과 이후 갱신 기능은 이번 범위에서 제외한다.

## 당시 결과와 보류한 항목

- 지역 연결 전 원천 적재 완료 시점의 33 CSV는 4,113,170행이다. 재정규화 이력을 포함한 DB 원천 행은 4,152,595행, 검색 문서는 2,791,051건이며 당시 DB는 39.74 GB였다. 발행 원천·장소·검색·출처 연결을 대조했으며 고유 시설 수·분류 정확도·현재 영업은 별도 검증이 필요하다.
- 관광공사 3종 12,466행·OSM 700,384행·Wikidata 새 관측 36,235행은 CSV→DB를 전량 대조했다. 관광공사 주소 누락 203행과 중복·ID 충돌 자료도 원문을 보존하며 검색 발행을 보류했다. 초기 API 수집·발행·중단 복구 경로는 로컬 HTTP→격리 DB에서 검증했고 실제 인증 API 실행은 남아 있다.
- 주요 좌표 공백은 문체부 3,310행·도서관 104행·공원 1행과 좌표를 제공하지 않는 관광공사 3종이다. OSM의 DB 좌표 누락은 3,170행이며 Wikidata 새 관측은 복수·유효성 문제로 271행의 좌표를 보류했다. OSM 비교 68곳과 관광공사 비교 964행의 좌표 후보를 검토했지만 동일 이용 단위·좌표를 확정해 적용한 건은 0건이다. 이름·주소가 같아도 수백 m~수백 km 차이와 별도 시설을 관측했다.
- 지역 연결 전 전체 암호화 DB 백업 6.17 GB를 빈 DB에 실제 복원해 원천·장소·검색·출처 행 수와 인덱스·런타임 권한을 확인했다. OSM·관광공사·Wikidata 새 관측 적재까지 포함한다. 원본 PBF·CSV·도형·API 응답은 별도 비공개 파일로 함께 보존한다.
- 독립 문화시설 대조에서 미관측 후보가 남았다. 같은 목록을 보충 후 재대조한 값을 독립 확보율로 쓰지 않는다. 전국 상가 지역 연결은 2,772,484행 처리 완료·오류 0건이며 원본 지역 코드 충돌 1건을 보류했다. 독립 전량 대조·실제 지역 검색·적용 후 백업 복원 검증은 완료를 확인하지 못했다. 제품 유형 필터도 보류했다.

아래는 당시에 남은 과제다. 지금 개발 DB에서 실행하지 않는다.

1. 인허가 전국 원본과 TourAPI·주소 키를 확보해 부족한 유형·좌표·상태를 보충하고 인증 응답·저장 권리를 확인한다.
2. 보충 자료의 이용 단위·중복·유형·공개 정책을 확인해 발행한다. 주소와 시설이 정확히 대응한 좌표만 적용한다. 독립 대조의 미관측 유형은 [지역 수목원 자료](https://www.data.go.kr/data/15057889/openapi.do) 등으로 보충한다.
3. 완료된 지역 연결을 전량 대조하고 지역 검색·전체 백업 복원을 검증한다. 원천 업종은 보존하며 제품 유형 필터·관광지 정밀 분류 개선은 후속으로 둔다.

공개자료 수집은 회원 가져오기와 분리한다. 원본·비밀값·개인 연락처는 Git과 일반 로그에 두지 않는다. 검색 출처와 [이용조건 화면](../../apps/web/src/features/data-licenses/DataLicenses.tsx)은 선택한 근거·라이선스·NOTICE·변환 고지를 보존하며, 화면 존재가 미검토 원천의 발행 허가는 아니다.

## 코드·실행 근거를 확인할 곳

| 확인할 때 | 권위 있는 경로 |
|---|---|
| 원천 설정·전국 취득 | [공식 원천 설정](../../backend/src/entrypoints/catalog/public-catalog-sources.ts), [표준자료](../../scripts/download-korean-standard-data.mjs)·[소진 ZIP](../../scripts/download-korean-sbiz-data.mjs)·[OSM 준비](../../scripts/prepare-korean-osm-data.py)·[Wikidata 취득](../../scripts/download-korean-wikidata-data.py)/[준비](../../scripts/prepare-korean-wikidata-data.py)의 `--help`와 각 회귀 테스트 |
| 주소·좌표·원천 정보 보존 | [공개자료 adapters](../../backend/src/modules/ingestion/adapters/public-catalog/)·[정규화 검증](../../backend/src/modules/ingestion/tests/public-catalog-adapters.test.ts)·[Wikidata 원응답 검증](../../backend/src/modules/ingestion/tests/public-catalog-wikidata-native.test.ts) |
| 초기 적재·중단 복구 | [파일 CLI](../../backend/src/entrypoints/cli/collect-public-catalog.ts)·[초기 API CLI](../../backend/src/entrypoints/cli/collect-public-catalog-api.ts)·[HTTP→DB 검증](../../backend/tests/integration/public-catalog-api-collection.test.mjs); 이후 갱신 기능은 이번 범위에서 제외 |
| 지역 코드·Area 연결 판단 | [행정구역 정책](../../backend/src/modules/areas/adapters/public-catalog/korean-sbiz-provinces.ts)·[원천 근거 해석](../../backend/src/modules/ingestion/adapters/public-catalog/sbiz-region-evidence.ts); 전국 적용 완료 기록은 `.runtime/korean-catalog/area-application-attempts/*/attempt.json`, 독립 전량 검증은 `area-application-audits/*/audit.json`에서 확인; 검색·복원 검증은 미완료 |
| 발행·검색·유실 복구 | [발행 조립](../../backend/src/entrypoints/catalog/public-catalog-publication.ts)·[Places](../../backend/src/modules/places/README.md)·[검색 재구축 CLI](../../backend/src/entrypoints/cli/rebuild-catalog-search.ts)의 `--help` |
| 실제 수집·저장·누락·권리 | `.runtime/korean-catalog/coverage-audits/`의 `native-supplements-final-20261002.json`·`wikidata-native-execution-20261002.json`·`wikidata-native-completion-20261002-a9686475/manifest.json`·`kto-native-execution-20261002.json`·`osm-execution-20261002.json`·`sbiz-national-scope-20261002/`·`api-execution-20261002.json`; 원본과 영수증은 `.runtime/public-catalog/`와 `.runtime/korean-catalog/` |
| 좌표·이용 단위 대조 | 같은 감사 폴더의 `tourism-native-coordinate-review-20261002/final-review.json`·`coordinate-osm-review-20261002/`·`coordinate-evidence-20261002/`·`wikidata-type-review-20261002/`; 과거 비교의 고정 원천 범위·판단 한계 확인 |
| 백업·복원 | [DB 운영](../operations/database-runbook.md)·[복구 기준](../data/backup-and-restore.md); 최신 백업·복원 `.runtime/local/backups/korean-catalog-native-supplements-20261002.*`, 사용자 프로필·런타임 조건 `.runtime/local/backups/operators/20261002-native-supplements/manifest.json` |
