export type PublicCatalogAttribution = Readonly<{ label: string; uri?: string }>
export type PublicCatalogFactSource = Readonly<{ sourceObservationId: string; rightsProfileKey: string }>

const koreanSources: Readonly<Record<string, Readonly<{ label: string; uri: string }>>> = {
  'kr-tourapi': { label: '한국관광공사 · 국문 관광정보', uri: 'https://www.data.go.kr/data/15101578/openapi.do' },
  'kr-sbiz': { label: '소상공인시장진흥공단 · 상가(상권)정보', uri: 'https://www.data.go.kr/data/15083033/fileData.do' },
  'kr-museums': { label: '공공데이터포털·각 제공기관 · 전국박물관미술관정보표준데이터', uri: 'https://www.data.go.kr/data/15017323/standard.do' },
  'kr-city-parks': { label: '공공데이터포털·각 제공기관 · 전국도시공원정보표준데이터', uri: 'https://www.data.go.kr/data/15012890/standard.do' },
  'kr-tourism': { label: '공공데이터포털·각 제공기관 · 전국관광지정보표준데이터', uri: 'https://www.data.go.kr/data/15021141/standard.do' },
  'kr-camping-kto': { label: '한국관광공사 · 전국 야영장 등록 현황', uri: 'https://www.data.go.kr/data/15037499/fileData.do' },
  'kr-amusement-kto': { label: '한국관광공사 · 유원시설업체 현황', uri: 'https://www.data.go.kr/data/15061002/fileData.do' },
  'kr-tourism-guides-kto': { label: '한국관광공사·KOTIS · 전국관광안내소 공개 엑셀', uri: 'https://kotis.visitkorea.or.kr:6443/publicData' },
  'kr-forests': { label: '공공데이터포털·각 제공기관 · 전국자연휴양림정보표준데이터', uri: 'https://www.data.go.kr/data/15013111/standard.do' },
  'kr-barrierfree-cultural': { label: '한국문화정보원 · 전국 배리어프리 문화예술관광지', uri: 'https://www.data.go.kr/data/15111386/fileData.do' },
  'kr-family-cultural': { label: '한국문화정보원 · 전국 가족 유아 동반 가능 문화시설 위치 데이터', uri: 'https://www.data.go.kr/data/15111391/fileData.do' },
  'kr-arboretums-koagi': { label: '한국수목원정원관리원 · 수목원 정보', uri: 'https://www.data.go.kr/data/15109934/fileData.do' },
  'kr-gardens-koagi': { label: '한국수목원정원관리원 · 정원 정보', uri: 'https://www.data.go.kr/data/15109947/fileData.do' },
  'kr-restaurants': { label: '공공데이터포털·각 제공기관 · 일반음식점 인허가 정보', uri: 'https://www.data.go.kr/data/15045016/fileData.do' },
  'kr-cafes': { label: '공공데이터포털·각 제공기관 · 휴게음식점 인허가 정보', uri: 'https://www.data.go.kr/data/15006730/fileData.do' },
  'kr-bakeries': { label: '공공데이터포털·각 제공기관 · 제과점 인허가 정보', uri: 'https://www.data.go.kr/data/15155672/fileData.do' },
  'kr-amusement': { label: '공공데이터포털·각 제공기관 · 유원시설업 인허가 정보', uri: 'https://www.data.go.kr/data/15045092/fileData.do' },
  'kr-comprehensive-amusement': { label: '공공데이터포털·각 제공기관 · 종합유원시설업 인허가 정보', uri: 'https://www.data.go.kr/data/15045084/fileData.do' },
  'kr-other-amusement': { label: '공공데이터포털·각 제공기관 · 기타유원시설업 인허가 정보', uri: 'https://www.data.go.kr/data/15045089/fileData.do' },
  'kr-lodging': { label: '공공데이터포털·각 제공기관 · 숙박업 인허가 정보', uri: 'https://www.data.go.kr/data/15044968/fileData.do' },
  'kr-tourist-lodging': { label: '공공데이터포털·각 제공기관 · 관광숙박업 인허가 정보', uri: 'https://www.data.go.kr/data/15044967/fileData.do' },
  'kr-libraries-standard': { label: '공공데이터포털 전국도서관표준데이터 및 각 행 제공기관', uri: 'https://www.data.go.kr/data/15013109/standard.do' },
  'kr-mcst-culture-directory': { label: '문화체육관광부 · 2025 전국문화기반시설총람', uri: 'https://www.mcst.go.kr/site/s_policy/dept/deptView.jsp?pSeq=2078&pDataCD=0417000000&pType=02' },
}
// The selected immutable observation records whether its actual acquisition was an API or a file.
const koreanApiIds: Readonly<Record<string,string>> = {
  'kr-sbiz':'15012005', 'kr-tourapi':'15101578', 'kr-restaurants':'15154916', 'kr-cafes':'15154921',
  'kr-bakeries':'15155252', 'kr-comprehensive-amusement':'15155238', 'kr-amusement':'15155157',
  'kr-other-amusement':'15155250', 'kr-lodging':'15155124', 'kr-tourist-lodging':'15155090',
}
const overtureSources: Readonly<Record<string, Readonly<{ label: string; license: string; uri: string }>>> = {
  Overture: { label: 'Overture Maps Foundation', license: 'CDLA-Permissive-2.0', uri: 'https://docs.overturemaps.org/attribution/#places' },
  'Overture-signals': { label: 'Overture Maps Foundation', license: 'CDLA-Permissive-2.0', uri: 'https://docs.overturemaps.org/attribution/#places' },
  meta: { label: 'Meta · CDLA Permissive 2.0', license: 'CDLA-Permissive-2.0', uri: 'https://cdla.dev/permissive-2-0/' },
  Microsoft: { label: 'Microsoft · CDLA Permissive 2.0', license: 'CDLA-Permissive-2.0', uri: 'https://cdla.dev/permissive-2-0/' },
  PinMeTo: { label: 'PinMeTo · CDLA Permissive 2.0', license: 'CDLA-Permissive-2.0', uri: 'https://cdla.dev/permissive-2-0/' },
  Krick: { label: 'Krick · CDLA Permissive 2.0', license: 'CDLA-Permissive-2.0', uri: 'https://cdla.dev/permissive-2-0/' },
  RenderSEO: { label: 'RenderSEO · CDLA Permissive 2.0', license: 'CDLA-Permissive-2.0', uri: 'https://cdla.dev/permissive-2-0/' },
  DAC: { label: 'DAC · CDLA Permissive 2.0', license: 'CDLA-Permissive-2.0', uri: 'https://cdla.dev/permissive-2-0/' },
  BrightQuery: { label: 'BrightQuery · CDLA Permissive 2.0', license: 'CDLA-Permissive-2.0', uri: 'https://cdla.dev/permissive-2-0/' },
  Foursquare: { label: 'Foursquare · Apache License 2.0', license: 'Apache-2.0', uri: 'https://opensource.foursquare.com/places-notice-txt/' },
  AllThePlaces: { label: 'AllThePlaces · CC0 1.0', license: 'CC0-1.0', uri: 'https://creativecommons.org/publicdomain/zero/1.0/' },
}

function strings(value: unknown): string[] | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every(item => typeof item === 'string') ? parsed : undefined
  } catch { return undefined }
}

export function publicCatalogAttributions(input: Readonly<{
  sourceKey: string; rightsProfileKey: string; expectedRightsProfileKey: string
  sourceDatasets?: unknown; sourceLicenseIds?: unknown; acquisitionKind?: unknown
}>): readonly PublicCatalogAttribution[] {
  if (input.rightsProfileKey !== input.expectedRightsProfileKey) {
    if (['korean-public-basic.v1', 'korean-public-kogl-1.v1', 'overture-basic.v1'].includes(input.expectedRightsProfileKey)) {
      throw new Error('Selected public source rights do not match')
    }
    return []
  }
  if (input.rightsProfileKey === 'korean-public-basic.v1' || input.rightsProfileKey === 'korean-public-kogl-1.v1') {
    const source = koreanSources[input.sourceKey]
    if (!source) return []
    const apiId = input.acquisitionKind === 'documented-api' ? koreanApiIds[input.sourceKey] : undefined
    return [{ label: source.label, uri: apiId === undefined ? source.uri : `https://www.data.go.kr/data/${apiId}/openapi.do` }]
  }
  if (input.sourceKey !== 'kr-overture' || input.rightsProfileKey !== 'overture-basic.v1') return []
  const datasets = strings(input.sourceDatasets)
  const licenses = strings(input.sourceLicenseIds)
  if (!datasets || !licenses || datasets.some(dataset => !overtureSources[dataset]) ||
    licenses.some(license => !['CDLA-Permissive-2.0', 'Apache-2.0', 'CC0-1.0'].includes(license)) ||
    datasets.some(dataset => !licenses.includes(overtureSources[dataset]!.license)) ||
    licenses.some(license => !datasets.some(dataset => overtureSources[dataset]!.license === license))) {
    throw new Error('Selected Overture source licensing is unavailable')
  }
  const attributions = datasets.map(dataset => ({ label: overtureSources[dataset]!.label, uri: overtureSources[dataset]!.uri }))
  return [...new Map(attributions.map(attribution => [JSON.stringify(attribution), attribution])).values()]
}
