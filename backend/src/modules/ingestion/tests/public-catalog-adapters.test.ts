import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectPublicCatalogApiPages,
  downloadPublicCatalogFile,
  normalizePublicCatalogRow,
  parsePublicCatalogCsv,
  publicCatalogDate,
  publicCatalogEpsg5174,
  publicCatalogTimestamp,
  publicCatalogWgs84,
  readPublicCatalogCsvFile,
  type PublicCatalogRecord,
  type PublicCatalogSource,
} from '../adapters/public-catalog/index.js'
import { parsePublicCatalogApiResponse, publicCatalogApiChangeTimestamp, publicCatalogApiRequestQueries, publicCatalogApiResponseMaxBytes } from '../adapters/public-catalog/api.js'

const rights = { profileKey: 'korean-public-basic.v1', licenseUrl: 'https://www.data.go.kr/data/15083033/fileData.do' }
const source = (family: PublicCatalogSource['family']): PublicCatalogSource => ({
  sourceKey: `kr-${family}`, family, rights, ...(family === 'localdata' ? { serviceId: '07_24_04_P' } : {}),
})
const overtureSource: PublicCatalogSource = { sourceKey: 'kr-overture', family: 'overture',
  rights: { profileKey: 'overture-basic.v1', licenseUrl: 'https://docs.overturemaps.org/attribution/#places' } }
const overtureRow = { overtureId: '001', overtureName: '가게', overtureAddress: '서울 중구 1',
  overtureLatitude: '37.5', overtureLongitude: '127', overtureCountry: 'KR', overtureCategory: 'coffee_shop',
  overtureSourceLicenseIds: '["Apache-2.0","CDLA-Permissive-2.0"]', overtureSourceDatasets: '["meta","Foursquare"]',
  overtureSourceReferences: '[{"dataset":"meta","recordId":"01","licenseId":"CDLA-Permissive-2.0"},{"dataset":"Foursquare","recordId":"02","licenseId":"Apache-2.0"}]' }
function accepted(row: Record<string, unknown>, selected: PublicCatalogSource): PublicCatalogRecord {
  const result = normalizePublicCatalogRow(row, selected)
  if (result.outcome !== 'accepted') throw new Error(result.reason)
  return result.record
}
async function* bytes(text: string, size = 1) {
  const encoded = new TextEncoder().encode(text)
  for (let offset = 0; offset < encoded.length; offset += size) yield encoded.slice(offset, offset + size)
}
async function all<T>(values: AsyncIterable<T>): Promise<T[]> {
  const result: T[] = []
  for await (const value of values) result.push(value)
  return result
}
function jsonResponse(rows: unknown[], totalCount: number) {
  return new Response(JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item: rows }, totalCount } } }), {
    headers: { 'content-type': 'application/json' },
  })
}

describe('public catalog CSV streaming', () => {
  it('keeps split UTF-8, BOM, multiline fields, escaped quotes and trailing empty columns', async () => {
    const rows = await all(parsePublicCatalogCsv(bytes('\uFEFFname,address,extra\r\n"가게 ""별""","서울\r\n중구",\r\n'), { encoding: 'utf-8' }))
    expect(rows).toEqual([{ rowNumber: 2, row: { name: '가게 "별"', address: '서울\r\n중구', extra: '' } }])
  })

  it('decodes CP949 explicitly across a split Korean character', async () => {
    async function* cp949() {
      yield new Uint8Array([110, 97, 109, 101, 10, 0xb0])
      yield new Uint8Array([0xa1, 10])
    }
    expect(await all(parsePublicCatalogCsv(cp949(), { encoding: 'cp949' }))).toEqual([
      { rowNumber: 2, row: { name: '가' } },
    ])
  })

  it('decodes CP949 extension Hangul rather than EUC-KR control bytes', async () => {
    // Independently encoded by Python: '갂똠'.encode('cp949').hex() == '81418c63'.
    async function* extended() {
      for (const byte of [110, 97, 109, 101, 10, 0x81, 0x41, 0x8c, 0x63, 10]) yield new Uint8Array([byte])
    }
    expect(await all(parsePublicCatalogCsv(extended(), { encoding: 'cp949' }))).toEqual([
      { rowNumber: 2, row: { name: '갂똠' } },
    ])
  })

  it('rejects a truncated CP949 extension lead byte', async () => {
    async function* truncated() { yield new Uint8Array([110, 10, 0x81]) }
    await expect(all(parsePublicCatalogCsv(truncated(), { encoding: 'cp949' }))).rejects.toThrow('selected encoding')
  })
  it.each([
    ['a,b\nx\n', 'column count'],
    ['a,a\nx,y', 'unique'],
    ['a,b\n"x,y', 'quoted field'],
    ['a\n"x"oops', 'quoted CSV field'],
  ])('rejects incomplete or ambiguous CSV: %s', async (text, message) => {
    await expect(all(parsePublicCatalogCsv(bytes(text), { encoding: 'utf-8' }))).rejects.toThrow(message)
  })

  it('does not silently replace bytes from a different encoding', async () => {
    async function* invalid() { yield new Uint8Array([110, 10, 0xb0, 0xa1]) }
    await expect(all(parsePublicCatalogCsv(invalid(), { encoding: 'utf-8' }))).rejects.toThrow('selected encoding')
  })
})

describe('public source normalization', () => {
  it('keeps camping facility information while ignoring an exporter ordinal as identity and change evidence', () => {
    const selected = {...source('standard'), sourceKey: 'kr-camping-kto', defaultCategory: '야영장'}
    const row = {번호: '1', 야영장명: '공공 야영장', 도: '경기도', 시군구: '포천시', 주소: '경기도 포천시 산길 1',
      인허가일자: '2019-01-02', '주요시설 일반야영장': '15', 반려동물출입: '불가'}
    const record = accepted(row, selected), reordered = accepted({...row, 번호: '500'}, selected)
    expect(record).toMatchObject({name: row.야영장명, roadAddress: row.주소, operationalStatus: 'unknown',
      attributes: {sourceAddressKind: 'freeform', sourceProvince: '경기도', sourceMunicipality: '포천시',
        sourceNativePermitDate: '2019-01-02'}})
    expect(record.externalId).toMatch(/^name-address-v1:/)
    expect(reordered.externalId).toBe(record.externalId)
    expect(reordered.fingerprint).toBe(record.fingerprint)
    expect(record.location).toBeUndefined()
    expect(record.qualityIssues).toContain('missing-location')
    expect(JSON.parse(record.attributes.sourceNativeFacilityData!)).toMatchObject({'주요시설 일반야영장': '15', 반려동물출입: '불가'})
  })

  it('uses the amusement venue rather than its business office and retains historical permit status as source evidence', () => {
    const row = {번호: '10', 유원시설업종류: '일반유원시설업', 업체명: '운영 회사', 업체기본주소: '부산 회사로 1',
      업체상세주소: '2층', 영업소명: '관람 시설', 영업소기본주소: '서울 시설로 2', 영업소상세주소: '3층',
      영업소상태: '폐업', 폐업일자: '2023-01-02', 관할지자체: '서울'}
    const record = accepted(row, {...source('standard'), sourceKey: 'kr-amusement-kto', defaultCategory: '유원시설'})
    expect(record).toMatchObject({name: '관람 시설', roadAddress: '서울 시설로 2 3층', operationalStatus: 'unknown',
      category: {label: '일반유원시설업'}, sourceStatus: {scope: 'permit', state: 'present', label: '폐업', closedOn: '2023-01-02'},
      attributes: {sourceBusinessName: '운영 회사', sourceBusinessAddress: '부산 회사로 1 2층'}})
    expect(record.sourceModifiedAt).toBeUndefined()
    expect(record.qualityIssues).toContain('source-status-unverified-for-current-operation')
  })

  it('keeps tourism guide hours and language as native information without treating them as current normalized hours', () => {
    const row = {순번: '8', 안내소명: '관광안내소', 주소: '서울 안내길 1', 제공언어: '한국어·영어', 전화번호: '02-000-0000',
      운영시간: '09:00~18:00', 휴무: '월요일'}
    const record = accepted(row, {...source('standard'), sourceKey: 'kr-tourism-guides-kto', defaultCategory: '관광안내소'})
    expect(record).toMatchObject({name: row.안내소명, roadAddress: row.주소, operationalStatus: 'unknown'})
    expect(record.sourceBasisDate).toBeUndefined()
    expect(JSON.parse(record.attributes.sourceNativeFacilityData!)).toMatchObject({운영시간: row.운영시간, 제공언어: row.제공언어})
    expect(record.externalId).toMatch(/^name-address-v1:/)
  })

  it('does not manufacture a camping or guide facility identity from an ordinal, province or business office', () => {
    for (const [sourceKey, row] of [
      ['kr-camping-kto', {번호: '1', 야영장명: '이름만 있는 야영장', 도: '경기도'}],
      ['kr-tourism-guides-kto', {순번: '1', 안내소명: '이름만 있는 안내소'}],
      ['kr-amusement-kto', {번호: '1', 영업소명: '주소 없는 시설', 업체기본주소: '서울 회사로 1'}],
    ] as const) {
      expect(normalizePublicCatalogRow(row, {...source('standard'), sourceKey})).toMatchObject({outcome: 'rejected', reason: 'missing-source-identity'})
    }
  })

  it('uses official arboretum and garden IDs and preserves abbreviated provinces and original address kinds', () => {
    const row = { 수목원아이디: 'official-uuid', 수목원명: '국립수목원', 전체주소: '포천시 소흘읍 광릉수목원로 415',
      시도: '경기', 시군구: '포천시', 도로명: '광릉수목원로', 건물번호: '415', 위도: '37.75624231', 경도: '127.1656646',
      등록일: '1987-04-05', 데이터기준일자: '2022-10-19' }
    const record = accepted(row, { ...source('standard'), sourceKey: 'kr-arboretums-koagi', defaultCategory: '수목원' })
    expect(record).toMatchObject({ externalId: 'official-uuid', roadAddress: '경기 포천시 소흘읍 광릉수목원로 415',
      sourceBasisDate: '2022-10-19', operationalStatus: 'unknown', category: { label: '수목원' },
      attributes: { sourceFullAddress: row.전체주소, sourceProvince: '경기', sourceMunicipality: '포천시', registeredOn: '1987-04-05' } })
    expect(record.qualityIssues).not.toContain('derived-source-identity')
    const garden = accepted({ 정원아이디: 'garden-uuid', 정원명: '정원', 전체주소: '강원 홍천군 서면 1', 시도: '강원',
      시군구: '홍천군', 읍면동: '서면', 번지: '1', 위도: '37.65', 경도: '127.68' }, source('standard'))
    expect(garden).toMatchObject({ externalId: 'garden-uuid', name: '정원', jibunAddress: '강원 홍천군 서면 1' })
    expect(garden.roadAddress).toBeUndefined()
  })

  it('preserves cultural facility branches, source categories and the older fact date without inventing opening status', () => {
    const row = { 시설명: '서울 식물원', 분점명: '주제원', 카테고리1: '관광', 카테고리2: '자연관광', 카테고리3: '식물원',
      도로명주소: '서울특별시 강서구 마곡동로 161', 지번주소: '서울특별시 강서구 마곡동 812', 위도: '37.569', 경도: '126.835', 최종작성일: '2022-11-25' }
    const record = accepted(row, { ...source('standard'), sourceKey: 'kr-barrierfree-cultural' })
    expect(record).toMatchObject({ name: '서울 식물원', roadAddress: row.도로명주소, jibunAddress: row.지번주소,
      location: { latitude: 37.569, longitude: 126.835 }, category: { label: '식물원' }, sourceBasisDate: '2022-11-25',
      operationalStatus: 'unknown', attributes: { branchName: '주제원', sourceCategoryMajor: '관광', sourceCategoryMiddle: '자연관광', sourceCategoryMinor: '식물원' } })
    expect(record.qualityIssues).toContain('derived-source-identity')
    const unspecified = accepted({ ...row, 카테고리3: 'N' }, { ...source('standard'), sourceKey: 'kr-family-cultural' })
    expect(unspecified.category?.label).toBe('자연관광')
    expect(unspecified.attributes.sourceCategoryMinor).toBe('N')
  })

  it('uses explicit Overture aliases and fingerprints identities and rights provenance', () => {
    const record = accepted({ ...overtureRow, name: 'ignored', address: 'ignored', lat: '0', lon: '0', emails: ['private'], phones: ['010-1234-5678'] }, overtureSource)
    expect(record).toMatchObject({ externalId: '001', name: '가게', roadAddress: '서울 중구 1', location: { latitude: 37.5, longitude: 127 },
      category: { code: 'coffee_shop' }, operationalStatus: 'unknown', sourceStatus: { scope: 'venue', state: 'present' },
      rights: { profileKey: 'overture-basic.v1' }, attributes: { country: 'KR', sourceAddressKind: 'freeform' } })
    expect(record.fingerprint).toBe(accepted(overtureRow, overtureSource).fingerprint)
    expect(JSON.stringify(record)).not.toContain('private')
    expect(JSON.stringify(record)).not.toContain('010-1234-5678')
    expect(record.fingerprint).not.toBe(accepted({ ...overtureRow, overtureId: '002' }, overtureSource).fingerprint)
    expect(record.fingerprint).not.toBe(accepted({ ...overtureRow, overtureSourceReferences: '[{"dataset":"meta","recordId":"03","licenseId":"CDLA-Permissive-2.0"}]' }, overtureSource).fingerprint)
    expect(record.fingerprint).not.toBe(accepted({ ...overtureRow, overtureSourceLicenseIds: '["CDLA-Permissive-2.0"]' }, overtureSource).fingerprint)
    expect(record.fingerprint).not.toBe(accepted(overtureRow, { ...overtureSource, rights: { ...overtureSource.rights, attribution: 'Overture Maps Foundation' } }).fingerprint)
  })

  it.each([['open', 'operating'], ['temporarily_closed', 'temporarily-closed'], ['permanently_closed', 'permanently-closed'], ['', 'unknown'], ['unverified', 'unknown']])(
    'uses only known Overture operating status: %s', (status, expected) => {
      expect(accepted({ ...overtureRow, overtureOperatingStatus: status }, overtureSource).operationalStatus).toBe(expected)
    },
  )

  it('keeps absent address and invalid coordinates explainable and rejects non-Korean or unsafe Overture provenance', () => {
    const incomplete = accepted({ ...overtureRow, overtureAddress: '', overtureLatitude: '91' }, overtureSource)
    expect(incomplete.location).toBeUndefined()
    expect(incomplete.qualityIssues).toEqual(expect.arrayContaining(['missing-address', 'invalid-location', 'missing-location']))
    expect(normalizePublicCatalogRow({ ...overtureRow, overtureCountry: 'JP' }, overtureSource)).toMatchObject({ outcome: 'rejected', reason: 'outside-korea-country' })
    expect(normalizePublicCatalogRow({ ...overtureRow, overtureCountry: '' }, overtureSource)).toMatchObject({ outcome: 'rejected', reason: 'missing-country' })
    expect(normalizePublicCatalogRow({ ...overtureRow, overtureName: '' }, overtureSource)).toMatchObject({ outcome: 'rejected', reason: 'missing-name' })
    expect(normalizePublicCatalogRow({ ...overtureRow, overtureSourceReferences: '[{"dataset":"meta","phone":"private"}]' }, overtureSource)).toMatchObject({ outcome: 'rejected', reason: 'invalid-source-provenance' })
    expect(normalizePublicCatalogRow(overtureRow, { ...overtureSource, rights })).toMatchObject({ outcome: 'rejected', reason: 'invalid-source-policy' })
    const unknownLicense = accepted({ ...overtureRow, overtureSourceLicenseIds: '["Unknown-1.0"]' }, overtureSource)
    expect(unknownLicense.qualityIssues).toContain('unapproved-source-license')
  })

  it('uses the full localdata key and preserves permit closure scope', () => {
    const row = { MNG_NO: '0001', OPN_ATMY_GRP_CD: '001', BPLC_NM: '가게', DTL_SALS_STTS_NM: '폐업', CLSBIZ_YMD: '20261001', DAT_UPDT_PNT: '20261002094530' }
    const first = accepted(row, source('localdata'))
    const otherMunicipality = accepted({ ...row, OPN_ATMY_GRP_CD: '002' }, source('localdata'))
    const otherIndustry = accepted(row, { ...source('localdata'), serviceId: 'other' })
    expect(new Set([first.externalId, otherMunicipality.externalId, otherIndustry.externalId]).size).toBe(3)
    expect(first.sourceStatus).toMatchObject({ scope: 'permit', closedOn: '2026-10-01' })
    expect(first.operationalStatus).toBe('permanently-closed')
    expect(first.sourceModifiedAt).toBe('2026-10-02T00:45:30.000Z')
  })

  it('maps old CSV and new API localdata identities to the same source key', () => {
    const csv = accepted({ 개방서비스ID: '07_24_04_P', 개방자치단체코드: '001', 관리번호: '0001', 사업장명: '가게', 도로명전체주소: '서울' }, source('localdata'))
    const api = accepted({ OPN_ATMY_GRP_CD: '001', MNG_NO: '0001', BPLC_NM: '가게', ROAD_NM_ADDR: '서울' }, source('localdata'))
    expect(csv.externalId).toBe(api.externalId)
    expect(csv.fingerprint).toBe(api.fingerprint)
  })

  it('does not convert shop deletion or tourism hiding into venue closure', () => {
    const shop = accepted({ bizesId: '00042', bizesNm: '가게', chgGb: 'D', lat: '', lon: '' }, source('sbiz'))
    const tour = accepted({ contentid: '0123', title: '63스퀘어', showflag: '0' }, source('tourapi'))
    expect(shop.sourceStatus).toMatchObject({ scope: 'listing', state: 'deleted' })
    expect(tour.sourceStatus).toMatchObject({ scope: 'listing', state: 'hidden' })
    expect(shop.operationalStatus).toBe('unknown')
    expect(tour.operationalStatus).toBe('unknown')
    expect(shop.location).toBeUndefined()
    expect(shop.externalId).toBe('00042')
  })

  it('recognizes actual standard JSON columns without mistaking ownership for museum type', () => {
    const museum = accepted({
      FCLTY_NM: '안다미로귀때박물관', FCLTY_TYPE: '사립', RDNMADR: '경북 칠곡군 기산면', LNMADR: '죽전리',
      LATITUDE: '35.98393601', LONGITUDE: '128.3842314', INSTT_CODE: '005220000', INSTT_NM: '칠곡군', REFERENCE_DATE: '2025-09-16',
    }, { ...source('standard'), defaultCategory: 'museum' })
    expect(museum.name).toBe('안다미로귀때박물관')
    expect(museum.attributes.facilityOwnershipType).toBe('사립')
    expect(museum.category?.label).toBe('museum')
    expect(museum.sourceBasisDate).toBe('2025-09-16')
    expect(museum.qualityIssues).toContain('derived-source-identity')
    expect(museum.attributes.providerCode).toBe('005220000')
    const park = accepted({ MANAGE_NO: '46910-00028', PARK_NM: '흑산생활체육공원', PARK_SE: '체육공원', LNMADR: '흑산면 진리 83' }, source('standard'))
    expect(park.externalId).toBe('46910-00028')
    expect(park.category?.label).toBe('체육공원')
    const tourism = accepted({ TRRSRT_NM: '관광지', TRRSRT_SE: '관광단지', RDNMADR: '서울 1' }, source('standard'))
    const forest = accepted({ RCRFRST_NM: '휴양림', RCRFRST_TYPE: '국립', RDNMADR: '강원 1' }, { ...source('standard'), defaultCategory: '휴양림' })
    expect(tourism.name).toBe('관광지')
    expect(tourism.category?.label).toBe('관광단지')
    expect(forest.name).toBe('휴양림')
    expect(forest.category?.label).toBe('휴양림')
    expect(forest.attributes.facilityOwnershipType).toBe('국립')
  })

  it('returns explainable rejected rows and excludes unrelated personal fields', () => {
    expect(normalizePublicCatalogRow({ bizesNm: '가게' }, source('sbiz'))).toMatchObject({ outcome: 'rejected', reason: 'missing-source-identity' })
    const record = accepted({ bizesId: '1', bizesNm: '가게', 대표자명: '개인', 개인연락처: '010-1234-5678' }, source('sbiz'))
    expect(JSON.stringify(record)).not.toContain('010-1234-5678')
    expect(JSON.stringify(record)).not.toContain('개인')
  })

  it('rejects impossible dates and preserves missing or invalid coordinates as unknown', () => {
    expect(publicCatalogDate('20260230')).toBeUndefined()
    expect(publicCatalogTimestamp('20261001249600')).toBeUndefined()
    expect(publicCatalogWgs84('', '')).toBeUndefined()
    expect(publicCatalogWgs84(0, 0)).toBeUndefined()
    expect(publicCatalogWgs84(91, 127)).toBeUndefined()
    expect(publicCatalogEpsg5174(127, 37)).toBeUndefined()
    expect(publicCatalogEpsg5174(0, 0)).toBeUndefined()
    const point = publicCatalogEpsg5174(200000, 500000)
    expect(point?.latitude).toBeGreaterThan(37.9)
    expect(point?.latitude).toBeLessThan(38.1)
    expect(point?.longitude).toBeGreaterThan(126.9)
    expect(point?.longitude).toBeLessThan(127.1)
    // PostGIS independently measured the same explicit source projection and seven-parameter datum operation.
    expect(point?.longitude).toBeCloseTo(127.00064364119994, 6)
    expect(point?.latitude).toBeCloseTo(38.002858635912595, 6)
    const row = accepted({ bizesId: '1', bizesNm: '가게', lat: '91', lon: '127' }, source('sbiz'))
    expect(row.location).toBeUndefined()
    expect(row.qualityIssues).toContain('invalid-location')
    for (const [lat, lon] of [[0, 127], [37, 90]]) {
      const outside = accepted({ bizesId: '2', bizesNm: '오류', lat, lon }, source('sbiz'))
      expect(outside.location).toBeUndefined()
      expect(outside.qualityIssues).toContain('outside-korea-location')
      expect(outside.attributes.sourceLatitude).toBe(String(lat))
      expect(outside.attributes.sourceLongitude).toBe(String(lon))
    }
  })
})

describe('fixed-window public API collection', () => {
  const window = { fromInclusive: '2026-10-01T00:00:00.000Z', toExclusive: '2026-10-02T00:00:00.000Z' }
  const base = { source: source('localdata'), endpoint: 'https://apis.data.go.kr/1741000/general_restaurants', serviceKey: 'fixture-secret', mode: 'changes' as const, window, pageSize: 2 }

  it('uses the same fixed bounds on every page and receives closure states', async () => {
    const requests: URL[] = []
    const fetcher: typeof fetch = async (input) => {
      const url = new URL(String(input))
      requests.push(url)
      const page = url.searchParams.get('pageNo')
      return jsonResponse(page === '1'
        ? [{ OPN_ATMY_GRP_CD: '1', MNG_NO: '1', BPLC_NM: '하나', DAT_UPDT_PNT: '20261001100000' }, { OPN_ATMY_GRP_CD: '1', MNG_NO: '2', BPLC_NM: '둘', DAT_UPDT_PNT: '20261001100000' }]
        : [{ OPN_ATMY_GRP_CD: '1', MNG_NO: '3', BPLC_NM: '셋', DTL_SALS_STTS_NM: '폐업', DAT_UPDT_PNT: '20261001100000' }], 3)
    }
    const pages = await all(collectPublicCatalogApiPages({ ...base, fetcher }))
    expect(pages.flatMap((page) => page.rows)).toHaveLength(3)
    for (const url of requests) {
      expect(url.searchParams.get('cond[DAT_UPDT_PNT::GTE]')).toBe('20261001090000')
      expect(url.searchParams.get('cond[DAT_UPDT_PNT::LT]')).toBe('20261002090000')
      expect(url.searchParams.has('cond[SALS_STTS_CD::EQ]')).toBe(false)
    }
    expect(JSON.stringify(pages)).not.toContain('fixture-secret')
    expect(pages[0]?.requestUrl).toContain('cond%5BDAT_UPDT_PNT%3A%3AGTE%5D=20261001090000')
    expect(pages[0]?.rows[0]?.rawRow).toMatchObject({ MNG_NO: '1', BPLC_NM: '하나' })
    expect(parsePublicCatalogApiResponse(pages[0]!.responseText).rows).toHaveLength(2)
    expect(pages[0]?.sha256).toBe(createHash('sha256').update(pages[0]!.responseText).digest('hex'))
  })

  it('fails incomplete pages, changing totals, error bodies and exhausted budgets', async () => {
    await expect(all(collectPublicCatalogApiPages({ ...base, fetcher: async () => jsonResponse([], 3) }))).rejects.toThrow('before all source rows')
    let calls = 0
    await expect(all(collectPublicCatalogApiPages({ ...base, fetcher: async () => {
      calls += 1
      return jsonResponse([{ OPN_ATMY_GRP_CD: '1', MNG_NO: '1', BPLC_NM: '가게', DAT_UPDT_PNT: '20261001100000' }, { OPN_ATMY_GRP_CD: '1', MNG_NO: '2', BPLC_NM: '가게2', DAT_UPDT_PNT: '20261001100000' }], calls === 1 ? 4 : 3)
    } }))).rejects.toThrow('totalCount changed')
    await expect(all(collectPublicCatalogApiPages({ ...base, fetcher: async () => new Response('<html>error</html>') }))).rejects.toThrow('JSON')
    await expect(all(collectPublicCatalogApiPages({ ...base, maxPages: 1, fetcher: async () => jsonResponse([{ MNG_NO: '1', DAT_UPDT_PNT: '20261001100000' }, { MNG_NO: '2', DAT_UPDT_PNT: '20261001100000' }], 4) }))).rejects.toThrow('budget')
  })

  it('collects every intersecting Korean date and both tourism visibility states, then clips raw rows to the fixed window', async () => {
    const requests: URL[] = []
    const fetcher: typeof fetch = async (input) => {
      const url = new URL(String(input))
      requests.push(url)
      const date = url.searchParams.get('modifiedtime')
      const flag = url.searchParams.get('showflag')
      if (date === '20261001' && flag === '0') return jsonResponse([], 0)
      if (date === '20261001') return jsonResponse(url.searchParams.get('pageNo') === '1'
        ? [{ contentid: '1', title: '이전', modifiedtime: '20261001085959', showflag: '1' }]
        : [{ contentid: '2', title: '구간 안', modifiedtime: '20261001100000', showflag: '1' }], 2)
      return jsonResponse(flag === '0'
        ? [{ contentid: '3', title: '비표출', modifiedtime: '20261002030000', showflag: '0' }]
        : [{ contentid: '4', title: '경계 이후', modifiedtime: '20261002090000', showflag: '1' }], 1)
    }
    const pages = await all(collectPublicCatalogApiPages({ ...base, source: source('tourapi'),
      endpoint: 'https://apis.data.go.kr/B551011/KorService2', pageSize: 1, fetcher }))
    expect(requests).toHaveLength(5)
    expect(requests.map((url) => [url.searchParams.get('modifiedtime'), url.searchParams.get('showflag'), url.searchParams.get('pageNo')]))
      .toEqual([['20261001', '0', '1'], ['20261001', '1', '1'], ['20261001', '1', '2'], ['20261002', '0', '1'], ['20261002', '1', '1']])
    expect(pages.flatMap((page) => page.rows)).toMatchObject([
      { rowNumber: 2, rawRow: { contentid: '2' }, result: { record: { externalId: '2' } } },
      { rowNumber: 3, rawRow: { contentid: '3' }, result: { record: { externalId: '3', sourceStatus: { state: 'hidden' } } } },
    ])
    expect(pages.map((page) => page.totalCount)).toEqual([0, 2, 2, 1, 1])
    expect(parsePublicCatalogApiResponse(pages[1]!.responseText).rows).toHaveLength(1)
    expect(pages[1]?.rows).toHaveLength(0)
    expect(JSON.stringify(pages)).not.toContain('fixture-secret')
  })

  it('shares a complete key-free query plan with artifact verification', () => {
    const queries = [...publicCatalogApiRequestQueries({ source: source('tourapi'),
      endpoint: 'https://apis.data.go.kr/B551011/KorService2', mode: 'changes', window })].map((query) => new URL(query))
    expect(queries.map((query) => [query.searchParams.get('modifiedtime'), query.searchParams.get('showflag')]))
      .toEqual([['20261001', '0'], ['20261001', '1'], ['20261002', '0'], ['20261002', '1']])
    for (const query of queries) {
      expect(query.searchParams.has('serviceKey')).toBe(false)
      expect(query.searchParams.has('ServiceKey')).toBe(false)
      expect(query.searchParams.has('pageNo')).toBe(false)
      expect(query.searchParams.has('numOfRows')).toBe(false)
    }
    const [shop] = [...publicCatalogApiRequestQueries({ source: source('sbiz'),
      endpoint: 'https://apis.data.go.kr/B553077/api/open/sdsc2', mode: 'full', areaCode: '11' })]
    expect(new URL(shop!).searchParams.get('key')).toBe('11')
    expect(new URL(shop!).pathname).toBe('/B553077/api/open/sdsc2/storeListInDong')
  })

  it('uses the official administrative-region shop endpoint and preserves the public query key while redacting authentication', async () => {
    const requests: URL[] = []
    const { window: _window, ...fullBase } = base
    const pages = await all(collectPublicCatalogApiPages({ ...fullBase, source: source('sbiz'),
      endpoint: 'https://apis.data.go.kr/B553077/api/open/sdsc2', mode: 'full', areaCode: '11', fetcher: async (input) => {
        requests.push(new URL(String(input)))
        return jsonResponse([{ bizesId: '0001', bizesNm: '가게' }], 1)
      } }))
    expect(requests[0]?.pathname).toBe('/B553077/api/open/sdsc2/storeListInDong')
    expect(requests[0]?.searchParams.get('divId')).toBe('ctprvnCd')
    expect(requests[0]?.searchParams.get('ServiceKey')).toBe('fixture-secret')
    const safeUrl = new URL(pages[0]!.requestUrl)
    expect(safeUrl.searchParams.get('key')).toBe('11')
    expect(safeUrl.searchParams.has('serviceKey')).toBe(false)
    expect(safeUrl.searchParams.has('ServiceKey')).toBe(false)
  })

  it.each(['http://apis.data.go.kr/api', 'https://name:secret@apis.data.go.kr/api',
    'https://apis.data.go.kr/api?serviceKey=secret', 'https://apis.data.go.kr/api?ServiceKey=secret',
    'https://apis.data.go.kr/api?key=preconfigured', 'https://apis.data.go.kr/api#secret', 'invalid-secret'])(
    'rejects an unsafe or contaminated base endpoint before calling it: %s', async (endpoint) => {
      let calls = 0
      await expect(all(collectPublicCatalogApiPages({ ...base, endpoint, fetcher: async () => { calls += 1; return jsonResponse([], 0) } })))
        .rejects.toThrow('endpoint')
      expect(calls).toBe(0)
    },
  )

  it.each([
    ['localdata', 'changes', { areaCode: '11' }],
    ['localdata', 'changes', { contentTypeId: '39' }],
    ['localdata', 'changes', { sbizDateQuery: 'on-date' }],
    ['tourapi', 'full', { municipalityCode: '111' }],
    ['sbiz', 'changes', { areaCode: '11', sbizDateQuery: 'on-date' }],
    ['sbiz', 'full', { areaCode: '11', sbizDateQuery: 'on-date' }],
  ] as const)('rejects unsupported filters for %s %s before fetching', async (family, mode, filter) => {
    let calls = 0
    const { window: _window, ...withoutWindow } = base
    const options = { ...withoutWindow, source: source(family), mode, ...filter,
      ...(mode === 'changes' ? { window: family === 'sbiz'
        ? { fromInclusive: '2020-01-01T15:00:00.000Z', toExclusive: '2020-01-02T15:00:00.000Z' } : window } : {}),
      fetcher: async () => { calls += 1; return jsonResponse([], 0) } }
    expect(() => [...publicCatalogApiRequestQueries(options)]).toThrow('filter is not supported')
    await expect(all(collectPublicCatalogApiPages(options))).rejects.toThrow('filter is not supported')
    expect(calls).toBe(0)
  })

  it('rejects a window on full collection before fetching', async () => {
    let calls = 0
    const options = { ...base, mode: 'full' as const,
      fetcher: async () => { calls += 1; return jsonResponse([], 0) } }
    expect(() => [...publicCatalogApiRequestQueries(options)]).toThrow('Only changes')
    await expect(all(collectPublicCatalogApiPages(options))).rejects.toThrow('Only changes')
    expect(calls).toBe(0)
  })

  it('detects repeated rows even when the repeated response echoes a new page number', async () => {
    const rows = [{ MNG_NO: '1', BPLC_NM: '가게', DAT_UPDT_PNT: '20261001100000' },
      { MNG_NO: '2', BPLC_NM: '다른 가게', DAT_UPDT_PNT: '20261001100000' }]
    await expect(all(collectPublicCatalogApiPages({ ...base, fetcher: async (input) => new Response(JSON.stringify({ response: {
      header: { resultCode: '00' }, body: { items: { item: rows }, totalCount: 4, pageNo: Number(new URL(String(input)).searchParams.get('pageNo')) },
    } })) }))).rejects.toThrow('repeated a page')
    await expect(all(collectPublicCatalogApiPages({ ...base, fetcher: async () => new Response(JSON.stringify({ response: {
      header: { resultCode: '00' }, body: { items: { item: [] }, totalCount: 0, pageNo: 2 },
    } })) }))).rejects.toThrow('different pageNo')
  })

  it('fails API error codes without exposing an arbitrary error payload, and rejects malformed count and row envelopes', () => {
    expect(() => parsePublicCatalogApiResponse(JSON.stringify({ response: { header: { resultCode: '22', resultMsg: 'secret' } } })))
      .toThrow('result code 22')
    expect(() => parsePublicCatalogApiResponse(JSON.stringify({ resultCode: '-10', resultMsg: 'secret' })))
      .toThrow('result code -10')
    expect(() => parsePublicCatalogApiResponse(JSON.stringify({ resultCode: 'secret<>', totalCount: 0 })))
      .toThrow('result code unknown')
    for (const body of [{ totalCount: '' }, { totalCount: null }, { totalCount: 1, items: { item: [null] } }, { totalCount: 0, pageNo: '' }]) {
      expect(() => parsePublicCatalogApiResponse(JSON.stringify({ response: { body } }))).toThrow()
    }
    expect(publicCatalogApiChangeTimestamp({ DAT_UPDT_PNT: '20261001090000' }, 'localdata')).toBe(Date.parse(window.fromInclusive))
  })

  it('bounds actual streamed response bytes even without a trustworthy length header and rejects broken UTF-8', async () => {
    await expect(all(collectPublicCatalogApiPages({ ...base, fetcher: async () => new Response('', {
      headers: { 'content-length': String(publicCatalogApiResponseMaxBytes + 1) },
    }) }))).rejects.toThrow('32 MiB')
    let cancelled = false
    const block = new Uint8Array(1024 * 1024)
    const body = new ReadableStream<Uint8Array>({
      // Keep the producer open: close prefetch can finish before overflow cancellation.
      pull(controller) { controller.enqueue(block) },
      cancel() { cancelled = true },
    })
    await expect(all(collectPublicCatalogApiPages({ ...base, fetcher: async () => new Response(body, {
      headers: { 'content-length': '1' },
    }) }))).rejects.toThrow('32 MiB')
    expect(cancelled).toBe(true)
    await expect(all(collectPublicCatalogApiPages({ ...base, fetcher: async () => new Response(new Uint8Array([0xff])) })))
      .rejects.toThrow('UTF-8')
    const responseText = '\uFEFF' + JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item: [] }, totalCount: 0 } } })
    const [page] = await all(collectPublicCatalogApiPages({ ...base, fetcher: async () => new Response(new TextEncoder().encode(responseText)) }))
    expect(page?.responseText).toBe(responseText)
    expect(page?.sha256).toBe(createHash('sha256').update(responseText).digest('hex'))
  })

  it('fails missing timestamps and refuses to claim finer checkpoint precision than the source', async () => {
    await expect(all(collectPublicCatalogApiPages({ ...base, fetcher: async () => jsonResponse([{ MNG_NO: '1', BPLC_NM: '가게' }], 1) })))
      .rejects.toThrow('source timestamp')
    await expect(all(collectPublicCatalogApiPages({ ...base, source: source('tourapi'), fetcher: async () => jsonResponse([{ contentid: '1', title: '장소', modifiedtime: '20261001' }], 1) })))
      .rejects.toThrow('source timestamp')
    await expect(all(collectPublicCatalogApiPages({ ...base, window: { ...window, toExclusive: '2026-10-02T00:00:00.001Z' } })))
      .rejects.toThrow('whole-second')
    await expect(all(collectPublicCatalogApiPages({ ...base, source: source('sbiz'), sbizDateQuery: 'on-or-after' })))
      .rejects.toThrow('Korean midnight')
    const pages = await all(collectPublicCatalogApiPages({
      ...base, source: source('sbiz'), sbizDateQuery: 'on-or-after', pageSize: 3,
      window: { fromInclusive: '2020-01-01T15:00:00.000Z', toExclusive: '2020-01-02T15:00:00.000Z' },
      fetcher: async () => jsonResponse([
        { bizesId: '1', bizesNm: '이전', chgDt: '20200101' },
        { bizesId: '2', bizesNm: '구간 안', chgDt: '20200102' },
        { bizesId: '3', bizesNm: '이후', chgDt: '20200103' },
      ], 3),
    }))
    expect(pages.flatMap((page) => page.rows)).toMatchObject([{ result: { record: { externalId: '2' } } }])
  })
  it.each(['localdata', 'tourapi', 'sbiz'] as const)('rejects sub-millisecond window boundaries for %s before requesting pages', async (family) => {
    for (const boundary of ['fromInclusive', 'toExclusive'] as const) {
      let calls = 0
      const window = { fromInclusive: '2020-01-01T15:00:00.000Z', toExclusive: '2020-01-02T15:00:00.000Z' }
      window[boundary] = window[boundary].replace('.000Z', '.000001Z')
      const options = { ...base, source: source(family), ...(family === 'sbiz' ? { sbizDateQuery: 'on-date' as const } : {}), window,
        fetcher: async () => { calls += 1; return jsonResponse([], 0) } }
      expect(() => [...publicCatalogApiRequestQueries(options)]).toThrow('whole-second')
      await expect(all(collectPublicCatalogApiPages(options))).rejects.toThrow('whole-second')
      expect(calls).toBe(0)
    }
  })

  it('rejects an unrecognized runtime shop date mode before requesting pages', async () => {
    let calls = 0
    const options = { ...base, source: source('sbiz'), sbizDateQuery: 'invalid' as 'on-date',
      window: { fromInclusive: '2020-01-01T15:00:00.000Z', toExclusive: '2020-01-02T15:00:00.000Z' },
      fetcher: async () => { calls += 1; return jsonResponse([], 0) } }
    expect(() => [...publicCatalogApiRequestQueries(options)]).toThrow('semantics must be verified')
    await expect(all(collectPublicCatalogApiPages(options))).rejects.toThrow('semantics must be verified')
    expect(calls).toBe(0)
  })

  it.each(['localdata', 'tourapi', 'sbiz'] as const)('refuses a future change checkpoint for %s before requesting pages', async (family) => {
    let calls = 0
    await expect(all(collectPublicCatalogApiPages({ ...base, source: source(family), ...(family === 'sbiz' ? { sbizDateQuery: 'on-date' as const } : {}),
      window: { fromInclusive: '2026-01-01T00:00:00.000Z', toExclusive: '2099-01-01T00:00:00.000Z' },
      fetcher: async () => { calls += 1; return jsonResponse([], 0) },
    }))).rejects.toThrow('already ended')
    expect(calls).toBe(0)
  })

  it('requires verified shop date semantics and distinguishes full refresh sources', async () => {
    await expect(all(collectPublicCatalogApiPages({ ...base, source: source('sbiz'), window: { fromInclusive: '2020-01-01T15:00:00.000Z', toExclusive: '2020-01-02T15:00:00.000Z' } }))).rejects.toThrow('semantics must be verified')
    await expect(all(collectPublicCatalogApiPages({ ...base, source: source('standard') }))).rejects.toThrow('full snapshot')
    await expect(all(collectPublicCatalogApiPages({ ...base, source: overtureSource }))).rejects.toThrow('prepared public snapshot')
  })
})

describe('official address-only culture directory', () => {
  it('preserves official types and provenance without treating row positions as stable identities or inferring coordinates', () => {
    const selected: PublicCatalogSource = { sourceKey: 'kr-mcst-culture-directory', family: 'standard',
      rights: { profileKey: 'korean-public-kogl-1.v1', licenseUrl: 'https://www.kogl.or.kr/info/license.do' } }
    const row = { FCLTY_NM: '국립중앙도서관', ADDRESS: '서울특별시 서초구 반포대로 201 (반포동)',
      FCLTY_TYPE: '국립도서관', FCLTY_TYPES: '국립도서관', CTPRVN_NM: '서울', SIGNGU_NM: '서초구',
      LATITUDE: '', LONGITUDE: '', REFERENCE_DATE: '2025-01-01', SOURCE_ROW_REFS: '국립도서관:7',
      BASELINE_GROUNDTRUTH_ID: 'mcst2025-00001' }
    const record = accepted(row, selected)
    expect(record).toMatchObject({ name: row.FCLTY_NM, roadAddress: row.ADDRESS,
      category: { label: '국립도서관' }, sourceBasisDate: '2025-01-01', operationalStatus: 'unknown',
      rights: selected.rights, qualityIssues: ['derived-source-identity'],
      attributes: { sourceAddressKind: 'freeform', sourceFullAddress: row.ADDRESS,
        sourceFacilityTypes: '국립도서관', sourceProvince: '서울', sourceMunicipality: '서초구',
        sourceRowReferences: '국립도서관:7', baselineReferenceId: 'mcst2025-00001' } })
    expect(record.location).toBeUndefined()
    expect(record.attributes.facilityOwnershipType).toBeUndefined()
    expect(record.externalId).toMatch(/^name-address-v1:/)
    expect(accepted({ ...row, SOURCE_ROW_REFS: '국립도서관:8', BASELINE_GROUNDTRUTH_ID: 'mcst2025-00999' }, selected).externalId)
      .toBe(record.externalId)
  })
})

describe('national library basic facts', () => {
  it('retains native coordinates, library type and each provider while preserving missing points and unreviewed rights', () => {
    const selected: PublicCatalogSource = { sourceKey: 'kr-libraries-standard', family: 'standard',
      rights: { profileKey: 'korean-public-review-required.v1', licenseUrl: 'https://www.data.go.kr/ugs/selectPortalPolicyView.do' } }
    const row = { LBRRY_NM: '도서관', LBRRY_SE: '작은도서관', CTPRVN_NM: '전라남도', SIGNGU_NM: '보성군',
      RDNMADR: '전라남도 보성군 보성읍 현충로 140', LATITUDE: '34.77114803', LONGITUDE: '127.0845612',
      REFERENCE_DATE: '2026-01-13', INSTT_CODE: '7140000', INSTT_NM: '교육청' }
    const record = accepted(row, selected)
    expect(record).toMatchObject({ name: row.LBRRY_NM, roadAddress: row.RDNMADR,
      category: { label: '작은도서관' }, location: { latitude: 34.77114803, longitude: 127.0845612 },
      sourceBasisDate: '2026-01-13', operationalStatus: 'unknown', rights: selected.rights,
      attributes: { providerCode: '7140000', providerName: '교육청', sourceProvince: '전라남도', sourceMunicipality: '보성군' } })
    expect(accepted({ ...row, LATITUDE: '', LONGITUDE: '' }, selected).location).toBeUndefined()
    expect(accepted({ ...row, INSTT_CODE: 'other' }, selected).externalId).not.toBe(record.externalId)
  })
})

describe('Wikidata structured place candidates', () => {
  const selected: PublicCatalogSource = { sourceKey: 'kr-wikidata', family: 'standard',
    defaultCategory: '지리 항목(유형 미검토)',
    rights: { profileKey: 'wikidata-cc0.v1', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' } }
  const row = { ENTITY_ID: 'Q22968', NAME_KO: '63빌딩', NAME_EN: '63 Building', ADDRESS: '',
    LATITUDE: '37.519722222222', LONGITUDE: '126.94', GLOBE_ID: 'Q2',
    COORDINATE_PRECISION: '0.0002777778', TYPE_IDS: '["Q11303"]',
    STATEMENT_IDS: '["http://www.wikidata.org/entity/statement/Q22968-8b2d6d88-0000-4000-8000-000000000001"]' }
  it('preserves the building entity, native coordinate precision and structured provenance without claiming a reviewed venue', () => {
    const record = accepted(row, selected)
    expect(record).toMatchObject({ externalId: 'Q22968', name: '63빌딩',
      location: { latitude: 37.519722222222, longitude: 126.94 }, operationalStatus: 'unknown',
      qualityIssues: ['unreviewed-place-kind', 'missing-address'], rights: selected.rights,
      attributes: { sourceCoordinateGlobe: 'Q2', sourceCoordinatePrecisionDegrees: '0.0002777778',
        sourceTypeIds: '["Q11303"]', sourceNameKo: '63빌딩', sourceNameEn: '63 Building' } })
    const lowerStatement = row.STATEMENT_IDS.replace('/Q22968-', '/q22968-')
    expect(accepted({ ...row, STATEMENT_IDS: lowerStatement }, selected).attributes.sourceCoordinateStatementIds).toBe(lowerStatement)
    expect(record.sourceBasisDate).toBeUndefined()
    expect(record.roadAddress).toBeUndefined()
    expect(accepted({ ...row, NAME_KO: '' }, selected).name).toBe('63 Building')
    expect(accepted({ ...row, ADDRESS: '서울특별시 영등포구 63로 50' }, selected).attributes.sourceAddressKind).toBe('freeform')
  })
  it('rejects non-Earth, malformed provenance and accidental public-basic rights', () => {
    expect(normalizePublicCatalogRow({ ...row, GLOBE_ID: 'Q111' }, selected)).toMatchObject({ outcome: 'rejected', reason: 'non-earth-coordinate' })
    expect(normalizePublicCatalogRow({ ...row, ENTITY_ID: 'Q0' }, selected)).toMatchObject({ outcome: 'rejected', reason: 'invalid-wikidata-identity' })
    expect(normalizePublicCatalogRow({ ...row, COORDINATE_PRECISION: 'nan' }, selected)).toMatchObject({ outcome: 'rejected', reason: 'invalid-coordinate-precision' })
    expect(normalizePublicCatalogRow({ ...row, STATEMENT_IDS: '[]' }, selected)).toMatchObject({ outcome: 'rejected', reason: 'invalid-wikidata-provenance' })
    expect(normalizePublicCatalogRow({ ...row, STATEMENT_IDS: row.STATEMENT_IDS.replace('/Q22968-', '/q22969-') }, selected))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-wikidata-provenance' })
    expect(normalizePublicCatalogRow(row, { ...selected, rights: { ...selected.rights, profileKey: 'korean-public-basic.v1' } }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-source-policy' })
  })
})

describe('public file receipts', () => {
  const directories: string[] = []
  afterEach(async () => { for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }) })

  it('hashes downloaded bytes and streams their normalized rows', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gotgotgan-public-catalog-'))
    directories.push(directory)
    const path = join(directory, 'shops.csv')
    const csv = '상가업소번호,상호명,위도,경도\n0001,가게,37.5,127\n'
    const receipt = await downloadPublicCatalogFile({
      path, url: 'https://example.test/shops.csv',
      fetcher: async () => new Response(csv, { headers: { 'content-type': 'text/csv', etag: 'fixture-v1' } }),
    })
    expect(receipt.sha256).toBe(createHash('sha256').update(csv).digest('hex'))
    expect(receipt.etag).toBe('fixture-v1')
    expect((await all(readPublicCatalogCsvFile({ path, encoding: 'utf-8', source: source('sbiz') })))[0]?.result)
      .toMatchObject({ outcome: 'accepted', record: { externalId: '0001', name: '가게' } })
  })

  it('preserves existing files and removes only a newly failed download', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gotgotgan-public-catalog-'))
    directories.push(directory)
    const path = join(directory, 'existing.csv')
    await writeFile(path, 'keep')
    await expect(downloadPublicCatalogFile({ path, url: 'https://example.test/a', fetcher: async () => new Response('replace') })).rejects.toThrow()
    expect(await readFile(path, 'utf-8')).toBe('keep')
    const failed = join(directory, 'failed.csv')
    await expect(downloadPublicCatalogFile({ path: failed, url: 'https://example.test/a', expectedSha256: '0'.repeat(64), fetcher: async () => new Response('data') })).rejects.toThrow('checksum')
    await expect(readFile(failed)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
