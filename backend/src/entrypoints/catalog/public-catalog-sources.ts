import type { PublicCatalogSource } from '../../modules/ingestion/index.js'

export const publicCatalogSources: Record<string,{sourceKey:string;family:PublicCatalogSource['family'];serviceId?:string;defaultCategory?:string;dataId:string;rightsProfileKey?:string;licenseUrl?:string;attribution?:string;apiEndpoint?:string}> = {
  sbiz:{sourceKey:'kr-sbiz',family:'sbiz',dataId:'15083033',apiEndpoint:'https://apis.data.go.kr/B553077/api/open/sdsc2'},
  overture:{sourceKey:'kr-overture',family:'overture',dataId:'Overture places',rightsProfileKey:'overture-basic.v1',licenseUrl:'https://docs.overturemaps.org/attribution/#places'},
  osm:{sourceKey:'kr-osm',family:'standard',dataId:'Geofabrik South Korea OSM extract',rightsProfileKey:'osm-odbl-review-required.v1',licenseUrl:'https://opendatacommons.org/licenses/odbl/1-0/',attribution:'© OpenStreetMap contributors; ODbL; mixed database, national boundary and physical venue units require review'},
  wikidata:{sourceKey:'kr-wikidata',family:'standard',defaultCategory:'지리 항목(유형 미검토)',dataId:'Wikidata country-coordinate candidates',rightsProfileKey:'wikidata-cc0.v1',licenseUrl:'https://creativecommons.org/publicdomain/zero/1.0/',attribution:'Wikidata structured data, CC0; entity type, address and current operation are unverified'},
  tourapi:{sourceKey:'kr-tourapi',family:'tourapi',dataId:'15101578',apiEndpoint:'https://apis.data.go.kr/B551011/KorService2'},
  museums:{sourceKey:'kr-museums',family:'standard',defaultCategory:'박물관·미술관',dataId:'15017323'},
  'city-parks':{sourceKey:'kr-city-parks',family:'standard',defaultCategory:'도시공원',dataId:'15012890'},
  tourism:{sourceKey:'kr-tourism',family:'standard',defaultCategory:'관광지',dataId:'15021141'},
  camping:{sourceKey:'kr-camping-kto',family:'standard',defaultCategory:'야영장',dataId:'15037499'},
  'amusement-register':{sourceKey:'kr-amusement-kto',family:'standard',defaultCategory:'유원시설',dataId:'15061002'},
  'tourism-guides':{sourceKey:'kr-tourism-guides-kto',family:'standard',defaultCategory:'관광안내소',dataId:'15151450',attribution:'한국관광공사·KOTIS 전국관광안내소 공개 엑셀'},
  forests:{sourceKey:'kr-forests',family:'standard',defaultCategory:'휴양림',dataId:'15013111'},
  'barrierfree-cultural':{sourceKey:'kr-barrierfree-cultural',family:'standard',defaultCategory:'문화시설',dataId:'15111386'},
  'family-cultural':{sourceKey:'kr-family-cultural',family:'standard',defaultCategory:'문화시설',dataId:'15111391'},
  arboretums:{sourceKey:'kr-arboretums-koagi',family:'standard',defaultCategory:'수목원',dataId:'15109934'},
  gardens:{sourceKey:'kr-gardens-koagi',family:'standard',defaultCategory:'정원',dataId:'15109947'},
  'mcst-culture':{sourceKey:'kr-mcst-culture-directory',family:'standard',defaultCategory:'문화시설',dataId:'MCST 2025',rightsProfileKey:'korean-public-kogl-1.v1',licenseUrl:'https://www.kogl.or.kr/info/license.do',attribution:'문화체육관광부, 2025 전국 문화기반시설 총람 (2025-01-01 기준), 공공누리 제1유형'},
  libraries:{sourceKey:'kr-libraries-standard',family:'standard',defaultCategory:'도서관',dataId:'15013109',rightsProfileKey:'korean-public-review-required.v1',attribution:'공공데이터포털 전국도서관표준데이터 및 각 행 제공기관'},
  restaurants:{sourceKey:'kr-restaurants',family:'localdata',serviceId:'07_24_04_P',dataId:'15045016',apiEndpoint:'https://apis.data.go.kr/1741000/general_restaurants'},
  cafes:{sourceKey:'kr-cafes',family:'localdata',serviceId:'07_24_05_P',dataId:'15006730',apiEndpoint:'https://apis.data.go.kr/1741000/rest_cafes'},
  bakeries:{sourceKey:'kr-bakeries',family:'localdata',serviceId:'07_24_03_P',dataId:'15155672',apiEndpoint:'https://apis.data.go.kr/1741000/bakeries'},
  amusement:{sourceKey:'kr-amusement',family:'localdata',serviceId:'03_08_02_P',dataId:'15045092',apiEndpoint:'https://apis.data.go.kr/1741000/general_amusement_facilities'},
  'comprehensive-amusement':{sourceKey:'kr-comprehensive-amusement',family:'localdata',serviceId:'03_08_01_P',dataId:'15045084',apiEndpoint:'https://apis.data.go.kr/1741000/comprehensive_amusement_facilities'},
  'other-amusement':{sourceKey:'kr-other-amusement',family:'localdata',serviceId:'03_08_03_P',dataId:'15045089',apiEndpoint:'https://apis.data.go.kr/1741000/amusement_facilities_other'},
  lodging:{sourceKey:'kr-lodging',family:'localdata',serviceId:'03_11_03_P',dataId:'15044968',apiEndpoint:'https://apis.data.go.kr/1741000/lodgings'},
  'tourist-lodging':{sourceKey:'kr-tourist-lodging',family:'localdata',serviceId:'03_11_01_P',dataId:'15044967',apiEndpoint:'https://apis.data.go.kr/1741000/tourist_accommodations'},
}

export function publicCatalogSource(name: string): PublicCatalogSource {
  const config = publicCatalogSources[name]
  if (!config) throw new Error('Unknown public catalog source')
  return {sourceKey:config.sourceKey,family:config.family,
    ...(config.serviceId === undefined ? {} : {serviceId:config.serviceId}),
    ...(config.defaultCategory === undefined ? {} : {defaultCategory:config.defaultCategory}),
    rights:{profileKey:config.rightsProfileKey ?? 'korean-public-basic.v1',
      licenseUrl:config.licenseUrl ?? 'https://www.data.go.kr/ugs/selectPortalPolicyView.do',
      attribution:config.attribution ?? (config.family === 'overture'
        ? 'Overture Maps Foundation, overturemaps.org; contributing dataset licenses are preserved per record.'
        : `공공데이터포털 ${config.dataId}`)}}
}
