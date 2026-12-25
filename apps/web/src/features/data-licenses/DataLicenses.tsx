import licenseTexts from './license-texts.json'
import styles from './data-licenses.module.css'

export function DataLicenses() {
  return <main className={styles.page}>
    <a href="/">곳곳간으로 돌아가기</a>
    <h1>장소 정보의 출처와 이용조건</h1>
    <p>장소 상세의 정보 출처는 현재 표시한 이름·주소·좌표·분류 등 기본정보의 근거입니다. 같은 장소라도 선택한 정보에 따라 출처가 달라질 수 있습니다.</p>
    <p>원천의 기본정보를 발췌하고 문자·주소·좌표와 분류를 검색에 맞게 정리했습니다. 원천에 없는 정보를 보완했거나 영업 상태를 최신으로 확인했다는 뜻은 아닙니다.</p>
    <section id="korean-public"><h2>한국 공공데이터</h2>
      <p>소상공인시장진흥공단 상가(상권)정보와 공공데이터포털의 각 제공기관 자료를 이용합니다. 상세에 표시한 원천 링크에서 해당 자료의 이용허락범위를 확인할 수 있습니다.</p>
      <p>한국문화정보원 문화시설 위치 자료의 실제 기준일은 배리어프리 2022-11-25, 가족·유아 동반 2022-10-31입니다. 포털의 파일 수정일은 시설 현황을 새로 확인한 날짜와 다를 수 있습니다.</p>
      <p>문화체육관광부 2025 전국문화기반시설총람의 기준일은 2025-01-01입니다. 해당 자료에는 <a href="https://www.kogl.or.kr/info/license.do">공공누리 제1유형의 출처표시 조건</a>을 적용합니다. 기본정보를 발췌·정리했으며 원천기관의 승인을 뜻하지 않습니다.</p>
    </section>
    <section id="overture"><h2>Overture Maps</h2>
      <p><a href="https://docs.overturemaps.org/attribution/#places">Overture Maps Foundation과 각 contributing source</a>의 Places 자료에는 원천별로 CDLA Permissive 2.0, Apache License 2.0, CC0 1.0을 적용합니다. 데이터의 일부를 공개 표시할 경우 해당 원천과 라이선스를 함께 표시합니다.</p>
      <p>한국 주소의 레코드를 선택하고 이름·주소·좌표·분류를 발췌해 검색용 정보로 변환합니다. Foursquare 원천은 Overture schema로 변환된 자료이며, 곳곳간에서 다시 기본정보를 발췌·정리합니다.</p>
      <p>AllThePlaces 원천의 <a href="https://creativecommons.org/publicdomain/zero/1.0/">CC0 1.0 안내</a>와 <a href="https://creativecommons.org/publicdomain/zero/1.0/legalcode.en">법적 전문</a>을 확인할 수 있습니다.</p>
    </section>
    <section id="cdla"><h2>CDLA Permissive 2.0 전문</h2><pre>{licenseTexts.cdla}</pre></section>
    <section id="apache"><h2>Apache License 2.0 전문</h2><pre>{licenseTexts.apache}</pre></section>
    <section id="foursquare"><h2>Foursquare OS Places NOTICE</h2>
      <p><a href="https://opensource.foursquare.com/places-notice-txt/">Foursquare 공식 NOTICE</a>를 보존했습니다. Overture의 원천 고지에는 Copyright 2024 Foursquare Labs, Inc. All rights reserved.와 Overture schema 변환일 2026-03-18이 명시되어 있습니다.</p>
      <pre>{licenseTexts.foursquare}</pre>
    </section>
  </main>
}
