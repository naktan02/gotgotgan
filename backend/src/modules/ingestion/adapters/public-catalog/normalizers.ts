import type {
  PublicCatalogNormalizationResult,
  PublicCatalogRecord,
  PublicCatalogRow,
  PublicCatalogSource,
} from '../../domain/public-catalog.js'
import { fingerprint } from '../../application/fingerprint.js'
import { publicCatalogEpsg5174, publicCatalogWgs84 } from './coordinates.js'
import { normalizeWikidataNativeRow } from './wikidata-native.js'

function rowReader(row: PublicCatalogRow) {
  const fields = new Map(Object.entries(row).map(([key, value]) => [key.replace(/[\s_]/g, '').toLowerCase(), value]))
  return (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = fields.get(key.replace(/[\s_]/g, '').toLowerCase())
      if (typeof value !== 'string' && typeof value !== 'number') continue
      const text = String(value).trim()
      if (text !== '' && text !== 'null' && text !== 'undefined') return text
    }
    return undefined
  }
}

function overtureProvenance(value: string | undefined, references = false): string | undefined {
  if (value === undefined) return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed) || parsed.length === 0) return undefined
    if (!references) {
      if (parsed.some((item) => typeof item !== 'string' || item.trim() === '')) return undefined
      return JSON.stringify([...new Set(parsed as string[])].sort())
    }
    if (parsed.some((item) => item === null || typeof item !== 'object' || Array.isArray(item) ||
      typeof item.dataset !== 'string' || item.dataset.trim() === '' ||
      Object.keys(item).some((key) => !['dataset', 'recordId', 'licenseId'].includes(key)) ||
      Object.values(item).some((field) => typeof field !== 'string' || field.trim() === ''))) return undefined
    return JSON.stringify(parsed.map((item) => ({ dataset: item.dataset,
      ...(item.recordId === undefined ? {} : { recordId: item.recordId }),
      ...(item.licenseId === undefined ? {} : { licenseId: item.licenseId }),
    })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))))
  } catch { return undefined }
}

export function publicCatalogDate(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const digits = value.replace(/-/g, '')
  if (!/^\d{8}$/.test(digits)) return undefined
  const iso = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
  const date = new Date(`${iso}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : undefined
}

export function publicCatalogTimestamp(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const compact = value.replace(/[- :T.]/g, '')
  if (/^\d{14}$/.test(compact)) {
    const date = publicCatalogDate(compact.slice(0, 8))
    const hour = Number(compact.slice(8, 10))
    const minute = Number(compact.slice(10, 12))
    const second = Number(compact.slice(12, 14))
    if (date === undefined || hour > 23 || minute > 59 || second > 59) return undefined
    return new Date(`${date}T${compact.slice(8, 10)}:${compact.slice(10, 12)}:${compact.slice(12, 14)}+09:00`).toISOString()
  }
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    if (publicCatalogDate(value.slice(0, 10)) === undefined) return undefined
    const parsed = new Date(value)
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : undefined
  }
  return undefined
}

export function normalizePublicCatalogRow(
  row: PublicCatalogRow,
  source: PublicCatalogSource,
): PublicCatalogNormalizationResult {
  if (row.WIKIDATA_NATIVE_SCHEMA !== undefined || row.NATIVE_ENTITY_JSON !== undefined) return normalizeWikidataNativeRow(row, source)
  const value = rowReader(row)
  const qualityIssues: string[] = []
  const attributes: Record<string, string> = { sourceFamily: source.family }
  const attr = (key: string, text: string | undefined) => { if (text !== undefined) attributes[key] = text }
  let externalId: string | undefined
  let name: string | undefined
  let roadAddress: string | undefined
  let jibunAddress: string | undefined
  let category: PublicCatalogRecord['category']
  let location: PublicCatalogRecord['location']
  let sourceModifiedAt: string | undefined
  let sourceBasisDate: string | undefined
  let operationalStatus: PublicCatalogRecord['operationalStatus'] = 'unknown'
  let sourceStatus: PublicCatalogRecord['sourceStatus'] = { scope: 'listing', state: 'present' }
  let latitude: string | undefined
  let longitude: string | undefined

  if (source.family === 'sbiz') {
    externalId = value('bizesId', '상가업소번호')
    name = value('bizesNm', '상호명')
    roadAddress = value('rdnmAdr', '도로명주소')
    jibunAddress = value('lnoAdr', '지번주소')
    latitude = value('lat', '위도')
    longitude = value('lon', '경도')
    const code = value('indsSclsCd', '상권업종소분류코드')
    const label = value('indsSclsNm', '상권업종소분류명')
    if (code !== undefined || label !== undefined) category = { ...(code === undefined ? {} : { code }), ...(label === undefined ? {} : { label }) }
    attr('branchName', value('brchNm', '지점명'))
    attr('buildingId', value('bldMngNo', '건물관리번호'))
    attr('floor', value('flrNo', '층정보'))
    attr('unit', value('hoNo', '호정보'))
    attr('industryMajorCode', value('indsLclsCd', '상권업종대분류코드'))
    attr('industryMajorLabel', value('indsLclsNm', '상권업종대분류명'))
    attr('industryMiddleCode', value('indsMclsCd', '상권업종중분류코드'))
    attr('industryMiddleLabel', value('indsMclsNm', '상권업종중분류명'))
    attr('basisMonth', value('stdrYm'))
    const change = value('chgGb')
    sourceStatus = { scope: 'listing', state: change === 'D' ? 'deleted' : 'present', ...(change === undefined ? {} : { code: change }) }
    const changedOn = publicCatalogDate(value('chgDt'))
    if (changedOn !== undefined) {
      sourceModifiedAt = new Date(`${changedOn}T00:00:00+09:00`).toISOString()
      attr('sourceModifiedAtPrecision', 'day')
    }
    // An active-shop listing and its deletion are evidence about the source, not a confirmed venue closure.
  } else if (source.family === 'localdata') {
    const service = value('개방서비스ID', 'opnSvcId') ?? source.serviceId
    const municipality = value('OPN_ATMY_GRP_CD', '개방자치단체코드', 'opnSfTeamCode')
    const management = value('MNG_NO', '관리번호', 'mgtNo')
    if (service !== undefined && municipality !== undefined && management !== undefined) {
      externalId = [service, municipality, management].map(encodeURIComponent).join(':')
    }
    attr('serviceId', service)
    attr('municipalityCode', municipality)
    attr('managementNumber', management)
    name = value('BPLC_NM', '사업장명', 'bplcNm')
    roadAddress = value('ROAD_NM_ADDR', '도로명전체주소', '도로명주소', 'rdnWhlAddr')
    jibunAddress = value('LOTNO_ADDR', '소재지전체주소', '지번주소', 'siteWhlAddr')
    const code = value('SALS_STTS_CD', '영업상태구분코드', 'trdStateGbn')
    const label = value('DTL_SALS_STTS_NM', '상세영업상태명', 'dtlStateNm') ?? value('SALS_STTS_NM', '영업상태명', 'trdStateNm')
    const closedOn = publicCatalogDate(value('CLSBIZ_YMD', '폐업일자', 'dcbYmd'))
    sourceStatus = {
      scope: 'permit', state: 'present',
      ...(code === undefined ? {} : { code }), ...(label === undefined ? {} : { label }),
      ...(closedOn === undefined ? {} : { closedOn }),
    }
    if (label !== undefined && /폐업/.test(label)) operationalStatus = 'permanently-closed'
    else if (label !== undefined && /휴업/.test(label)) operationalStatus = 'temporarily-closed'
    else if (label !== undefined && /취소|말소|철회/.test(label)) qualityIssues.push('permit-revoked')
    else if (label !== undefined && /영업|정상/.test(label)) operationalStatus = 'operating'
    attr('detailedStatusCode', value('DTL_SALS_STTS_CD', '상세영업상태코드', 'dtlStateGbn'))
    attr('updateKind', value('DAT_UPDT_SE', '데이터갱신구분', 'updateGbn'))
    const rawModified = value('DAT_UPDT_PNT', '데이터갱신일자', '데이터갱신시점', 'updateDt') ?? value('LAST_MDFCN_PNT', '최종수정시점', 'lastModTs')
    sourceModifiedAt = publicCatalogTimestamp(rawModified)
    if (sourceModifiedAt !== undefined) attr('sourceModifiedAtPrecision', 'second')
    if (rawModified !== undefined && sourceModifiedAt === undefined) qualityIssues.push('invalid-source-timestamp')
    const labelCategory = value('업태구분명', 'UPTAE_NM', 'bizCondNm') ?? source.defaultCategory
    if (labelCategory !== undefined) category = { label: labelCategory }
    const x = value('CRD_INFO_X', '좌표정보(x)', '좌표정보(X)', 'x')
    const y = value('CRD_INFO_Y', '좌표정보(y)', '좌표정보(Y)', 'y')
    attr('sourceCoordinateX', x)
    attr('sourceCoordinateY', y)
    if (x !== undefined || y !== undefined) attr('sourceCoordinateCrs', 'EPSG:5174')
    location = publicCatalogEpsg5174(x, y)
    if ((x !== undefined || y !== undefined) && location === undefined) qualityIssues.push('invalid-location')
  } else if (source.family === 'tourapi') {
    externalId = value('contentid')
    name = value('title')
    const address1 = value('addr1')
    const address2 = value('addr2')
    roadAddress = [address1, address2].filter((part) => part !== undefined).join(' ') || undefined
    latitude = value('mapy')
    longitude = value('mapx')
    const code = value('lclsSystm3', 'cat3', 'contenttypeid')
    if (code !== undefined || source.defaultCategory !== undefined) category = { ...(code === undefined ? {} : { code }), ...(source.defaultCategory === undefined ? {} : { label: source.defaultCategory }) }
    attr('contentTypeId', value('contenttypeid'))
    attr('classificationMajor', value('lclsSystm1'))
    attr('classificationMiddle', value('lclsSystm2'))
    attr('previousExternalId', value('oldContentid'))
    const showflag = value('showflag')
    sourceStatus = { scope: 'listing', state: showflag === '0' ? 'hidden' : 'present', ...(showflag === undefined ? {} : { code: showflag }) }
    const rawModified = value('modifiedtime')
    sourceModifiedAt = publicCatalogTimestamp(rawModified)
    if (sourceModifiedAt !== undefined) attr('sourceModifiedAtPrecision', 'second')
    if (rawModified !== undefined && sourceModifiedAt === undefined) qualityIssues.push('invalid-source-timestamp')
  } else if (source.family === 'overture') {
    externalId = value('overtureId')
    name = value('overtureName')
    roadAddress = value('overtureAddress')
    latitude = value('overtureLatitude')
    longitude = value('overtureLongitude')
    const country = value('overtureCountry')?.toUpperCase()
    if (country !== 'KR') return { outcome: 'rejected', reason: country === undefined ? 'missing-country' : 'outside-korea-country', fingerprint: fingerprint(row) }
    attr('country', country)
    attr('sourceAddressKind', 'freeform')
    if (roadAddress === undefined) qualityIssues.push('missing-address')
    const code = value('overtureCategory')
    if (code !== undefined) category = { code, label: code }
    const status = value('overtureOperatingStatus')
    sourceStatus = { scope: 'venue', state: 'present', ...(status === undefined ? {} : { code: status }) }
    attr('sourceOperatingStatus', status)
    if (status === 'open') operationalStatus = 'operating'
    else if (status === 'temporarily_closed') operationalStatus = 'temporarily-closed'
    else if (status === 'permanently_closed') operationalStatus = 'permanently-closed'
    const rawModified = value('overtureSourceModifiedAt')
    sourceModifiedAt = publicCatalogTimestamp(rawModified)
    if (rawModified !== undefined && sourceModifiedAt === undefined) qualityIssues.push('invalid-source-timestamp')
    const licenseIds = overtureProvenance(value('overtureSourceLicenseIds'))
    const datasets = overtureProvenance(value('overtureSourceDatasets'))
    const references = overtureProvenance(value('overtureSourceReferences'), true)
    if (licenseIds === undefined || datasets === undefined || references === undefined) {
      return { outcome: 'rejected', reason: 'invalid-source-provenance', fingerprint: fingerprint(row) }
    }
    attr('sourceLicenseIds', licenseIds)
    attr('sourceDatasets', datasets)
    attr('sourceReferences', references)
    if ((JSON.parse(licenseIds) as string[]).some((id) => !['CDLA-Permissive-2.0', 'Apache-2.0', 'CC0-1.0'].includes(id))) qualityIssues.push('unapproved-source-license')
  } else {
    name = source.sourceKey === 'kr-wikidata' ? value('NAME_KO', 'NAME_EN') : value('시설명', '공원명', '휴양림명', '수목원명', '정원명', '식물원명', '도서관명', 'LBRRY_NM', '관광지명', 'TRRSRT_NM', 'RCRFRST_NM', '사업장명', 'fcltyNm', 'parkNm', 'title')
    roadAddress = value('소재지도로명주소', '도로명주소', '소재지도로명', 'rdnmadr', 'ROAD_NM_ADDR')
    jibunAddress = value('소재지지번주소', '지번주소', 'lnmadr', 'LOTNO_ADDR')
    const ktoNative = ['kr-camping-kto', 'kr-amusement-kto', 'kr-tourism-guides-kto'].includes(source.sourceKey)
    if (ktoNative) {
      name = source.sourceKey === 'kr-camping-kto' ? value('야영장명')
        : source.sourceKey === 'kr-amusement-kto' ? value('영업소명') : value('안내소명')
      // The exporter ordinal is neither a facility identity nor a changing facility fact.
      attr('sourceNativeFacilityData', JSON.stringify(Object.fromEntries(Object.entries(row)
        .filter(([key]) => key !== '번호' && key !== '순번').sort(([left], [right]) => left.localeCompare(right)))))
      attr('sourceProvince', value('도'))
      attr('sourceMunicipality', value('시군구'))
      attr('sourceNativePermitDate', value('인허가일자'))
      if (source.sourceKey === 'kr-amusement-kto') {
        attr('sourceBusinessName', value('업체명'))
        attr('sourceBusinessAddress', [value('업체기본주소'), value('업체상세주소')].filter(Boolean).join(' ') || undefined)
        const status = value('영업소상태'), closedOn = publicCatalogDate(value('폐업일자'))
        sourceStatus = {scope: 'permit', state: 'present', ...(status === undefined ? {} : {label: status}),
          ...(closedOn === undefined ? {} : {closedOn})}
        qualityIssues.push('source-status-unverified-for-current-operation')
      }
    }
    // Some official directories provide an address without certifying its kind.
    const directoryAddress = ktoNative ? source.sourceKey === 'kr-amusement-kto'
      ? [value('영업소기본주소'), value('영업소상세주소')].filter(Boolean).join(' ') || undefined : value('주소')
      : value('ADDRESS')
    if (directoryAddress !== undefined && roadAddress === undefined && jibunAddress === undefined) {
      roadAddress = directoryAddress
      attr('sourceAddressKind', 'freeform')
      attr('sourceFullAddress', directoryAddress)
    }
    if (['kr-mcst-culture-directory', 'kr-libraries-standard'].includes(source.sourceKey)) {
      attr('sourceFacilityTypes', value('FCLTY_TYPES'))
      attr('sourceProvince', value('CTPRVN_NM'))
      attr('sourceMunicipality', value('SIGNGU_NM'))
      attr('sourceRowReferences', value('SOURCE_ROW_REFS'))
      attr('baselineReferenceId', value('BASELINE_GROUNDTRUTH_ID'))
    }
    const fullAddress = value('전체주소')
    if (fullAddress !== undefined) {
      const province = value('시도')
      attr('sourceFullAddress', fullAddress)
      attr('sourceProvince', province)
      attr('sourceMunicipality', value('시군구'))
      attr('registeredOn', publicCatalogDate(value('등록일')))
      const address = province && !fullAddress.startsWith(province) ? `${province} ${fullAddress}` : fullAddress
      if (value('도로명') !== undefined) roadAddress ??= address
      else jibunAddress ??= address
    }
    latitude = value('위도', 'latitude', 'lat')
    longitude = value('경도', 'longitude', 'lon')
    sourceBasisDate = publicCatalogDate(value('데이터기준일자', 'referenceDate', '기준일자', '최종작성일'))
    attr('providerCode', value('제공기관코드', 'insttCode'))
    attr('providerName', value('제공기관명', 'insttNm'))
    if (source.sourceKey !== 'kr-mcst-culture-directory') {
      attr('facilityOwnershipType', value('시설구분', 'fcltyType', '휴양림구분', 'RCRFRST_TYPE'))
    }
    attr('branchName', value('분점명'))
    attr('sourceCategoryMajor', value('카테고리1'))
    attr('sourceCategoryMiddle', value('카테고리2'))
    attr('sourceCategoryMinor', value('카테고리3'))
    const culturalCategory = value('카테고리3')
    const label = value('박물관미술관구분', '공원구분', 'parkSe', '관광지구분', 'TRRSRT_SE', '도서관유형', 'LBRRY_SE')
      ?? (source.sourceKey === 'kr-mcst-culture-directory' ? value('FCLTY_TYPE') : undefined)
      ?? (source.sourceKey === 'kr-amusement-kto' ? value('유원시설업종류') : undefined)
      ?? (culturalCategory !== 'N' ? culturalCategory : undefined) ?? value('카테고리2', '카테고리1') ?? source.defaultCategory
    if (label !== undefined) category = { label }
    const explicitId = ktoNative ? undefined : source.sourceKey === 'kr-wikidata' ? value('ENTITY_ID')
      : value('시설관리번호', '공원관리번호', 'manageNo', '관리번호', 'fcltyManageNo', '수목원아이디', '정원아이디')
    if (source.sourceKey === 'kr-wikidata') {
      const globe = value('GLOBE_ID')
      const precision = value('COORDINATE_PRECISION')
      if (explicitId === undefined || !/^Q[1-9]\d*$/.test(explicitId)) {
        return { outcome: 'rejected', reason: 'invalid-wikidata-identity', fingerprint: fingerprint(row) }
      }
      if (!['Q2', 'http://www.wikidata.org/entity/Q2', 'https://www.wikidata.org/entity/Q2'].includes(globe ?? '')) {
        return { outcome: 'rejected', reason: 'non-earth-coordinate', fingerprint: fingerprint(row) }
      }
      if (precision === undefined || !Number.isFinite(Number(precision)) || Number(precision) < 0) {
        return { outcome: 'rejected', reason: 'invalid-coordinate-precision', fingerprint: fingerprint(row) }
      }
      const types = value('TYPE_IDS')
      const statements = value('STATEMENT_IDS')
      try {
        const typeIds: unknown = JSON.parse(types ?? '')
        const statementIds: unknown = JSON.parse(statements ?? '')
        if (!Array.isArray(typeIds) || !typeIds.every(id => typeof id === 'string' && /^Q[1-9]\d*$/.test(id)) ||
          !Array.isArray(statementIds) || statementIds.length === 0 ||
          !statementIds.every(id => typeof id === 'string' && id.length <= 300 &&
            (id.includes(explicitId + '-') || id.includes('q' + explicitId.slice(1) + '-')))) {
          throw new Error('Invalid Wikidata provenance')
        }
        attr('sourceTypeIds', JSON.stringify([...new Set(typeIds)].sort()))
        attr('sourceCoordinateStatementIds', JSON.stringify([...new Set(statementIds)].sort()))
      } catch {
        return { outcome: 'rejected', reason: 'invalid-wikidata-provenance', fingerprint: fingerprint(row) }
      }
      attr('sourceCoordinateGlobe', 'Q2')
      attr('sourceCoordinatePrecisionDegrees', precision)
      attr('sourceNameKo', value('NAME_KO'))
      attr('sourceNameEn', value('NAME_EN'))
      qualityIssues.push('unreviewed-place-kind')
      if (roadAddress === undefined && jibunAddress === undefined) qualityIssues.push('missing-address')
    }
    if (source.sourceKey === 'kr-osm') {
      const objectType = value('osmObjectType')
      const objectId = value('osmObjectId')
      const version = value('osmVersion')
      const modified = value('osmModifiedAt')
      const sourceUrl = value('osmSourceUrl')
      const geometryRef = value('osmGeometryRef')
      const geometryKind = value('osmGeometryKind')
      const pointMethod = value('osmPointMethod')
      const addressMethod = value('osmAddressMethod')
      const extent = value('osmSourceExtent')
      if (!['node','way','relation'].includes(objectType ?? '') || !/^[1-9]\d*$/.test(objectId ?? '') ||
          explicitId !== `${objectType}:${objectId}` || !/^[1-9]\d*$/.test(version ?? '') ||
          sourceUrl !== `https://www.openstreetmap.org/${objectType}/${objectId}` ||
          !/^objects\.ndjson:[1-9]\d*$/.test(geometryRef ?? '') ||
          !['Point','LineString','MultiPolygon','Polygon','missing'].includes(geometryKind ?? '') ||
          !['native-node','polygon-point-on-surface','line-midpoint','missing'].includes(pointMethod ?? '') ||
          !['declared-addr:full','joined-explicit-addr-tags','none'].includes(addressMethod ?? '') ||
          extent !== 'geofabrik-south-korea-extract' ||
          (objectType === 'node' && !['Point','missing'].includes(geometryKind ?? '')) ||
          (objectType === 'node' ? pointMethod !== 'native-node' && pointMethod !== 'missing' : pointMethod === 'native-node') ||
          (pointMethod === 'native-node' && geometryKind !== 'Point') ||
          (pointMethod === 'polygon-point-on-surface' && !['Polygon','MultiPolygon'].includes(geometryKind ?? '')) ||
          (pointMethod === 'line-midpoint' && geometryKind !== 'LineString') ||
          (pointMethod === 'missing' ? latitude !== undefined || longitude !== undefined : publicCatalogWgs84(latitude,longitude) === undefined)) {
        return {outcome:'rejected',reason:'invalid-osm-provenance',fingerprint:fingerprint(row)}
      }
      try {
        for (const [field,key] of [['osmAddressTags','sourceAddressTags'],['osmNameTags','sourceNameTags'],['osmTypeTags','sourceTypeTags']] as const) {
          const parsed: unknown = JSON.parse(value(field) ?? '')
          if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) ||
              Object.values(parsed).some(text => typeof text !== 'string')) throw new Error('Invalid OSM tag evidence')
          if (field === 'osmAddressTags') {
            const addressTags = parsed as Record<string,string>
            const declared = addressTags['addr:full']?.trim()
            const components: string[] = []
            // Match the source preparation contract; country alone cannot create an address.
            for (const part of ['state','province','city','county','district','borough','suburb','quarter',
              'neighbourhood','place','street','housenumber','block','unit','floor','room','postcode']) {
              const text = addressTags[`addr:${part}`]?.trim()
              if (text && components.at(-1) !== text) components.push(text)
            }
            const expectedAddress = declared || components.join(' ') || undefined
            const expectedMethod = declared ? 'declared-addr:full' : components.length ? 'joined-explicit-addr-tags' : 'none'
            if (Object.keys(addressTags).some(tag => !tag.startsWith('addr:')) ||
                roadAddress !== expectedAddress || jibunAddress !== undefined || addressMethod !== expectedMethod) {
              throw new Error('Invalid OSM address evidence')
            }
          }
          attr(key,JSON.stringify(parsed))
        }
      } catch { return {outcome:'rejected',reason:'invalid-osm-provenance',fingerprint:fingerprint(row)} }
      sourceModifiedAt = publicCatalogTimestamp(modified)
      if (modified !== undefined && sourceModifiedAt === undefined) {
        return {outcome:'rejected',reason:'invalid-osm-provenance',fingerprint:fingerprint(row)}
      }
      attr('sourceObjectType',objectType); attr('sourceObjectId',objectId); attr('sourceObjectVersion',version)
      attr('sourceObjectUrl',sourceUrl); attr('sourceGeometryRef',geometryRef); attr('sourceGeometryKind',geometryKind)
      attr('sourcePointMethod',pointMethod); attr('sourceAddressMethod',addressMethod); attr('sourceExtent',extent)
      attr('sourceDeclaredCountry',value('osmCountryTag'))
      qualityIssues.push('unreviewed-place-kind','unverified-country-boundary','odbl-mixed-database-review-required')
      if (pointMethod === 'polygon-point-on-surface' || pointMethod === 'line-midpoint') qualityIssues.push('geometry-derived-coordinate')
      if (pointMethod === 'missing') qualityIssues.push('missing-source-geometry')
      if (roadAddress === undefined && jibunAddress === undefined) qualityIssues.push('missing-address')
    }
    if (explicitId !== undefined) externalId = explicitId
    else if (name !== undefined && (roadAddress !== undefined || jibunAddress !== undefined)) {
      externalId = `name-address-v1:${fingerprint({ name, roadAddress, jibunAddress, providerCode: attributes.providerCode, providerName: attributes.providerName })}`
      attr('identityKind', 'derived-name-address-v1')
      qualityIssues.push('derived-source-identity')
    }
  }
  if (source.family !== 'localdata') {
    attr('sourceLatitude', latitude)
    attr('sourceLongitude', longitude)
    if (latitude !== undefined || longitude !== undefined) attr('sourceCoordinateCrs', 'EPSG:4326')
    location = publicCatalogWgs84(latitude, longitude)
    if ((latitude !== undefined || longitude !== undefined) && location === undefined) qualityIssues.push('invalid-location')
  }
  if (location !== undefined && (location.latitude < 32 || location.latitude > 40 || location.longitude < 124 || location.longitude > 133)) {
    location = undefined
    qualityIssues.push('outside-korea-location')
  }
  if ((source.family === 'overture' || ['kr-camping-kto', 'kr-amusement-kto', 'kr-tourism-guides-kto'].includes(source.sourceKey)) &&
    location === undefined) qualityIssues.push('missing-location')
  if (category === undefined && source.defaultCategory !== undefined) category = { label: source.defaultCategory }
  if (externalId === undefined) return { outcome: 'rejected', reason: 'missing-source-identity', fingerprint: fingerprint(row) }
  if (name === undefined && sourceStatus.state === 'present') return { outcome: 'rejected', reason: 'missing-name', fingerprint: fingerprint(row) }
  if (name === undefined) qualityIssues.push('missing-name')
  if (source.sourceKey.trim() === '' || source.rights.profileKey.trim() === '' || !/^https?:\/\//.test(source.rights.licenseUrl) ||
    (source.family === 'overture' && (source.rights.profileKey !== 'overture-basic.v1' ||
      !['https://docs.overturemaps.org/attribution/', 'https://docs.overturemaps.org/attribution/#places'].includes(source.rights.licenseUrl))) ||
    (source.sourceKey === 'kr-wikidata' && (source.rights.profileKey !== 'wikidata-cc0.v1' ||
      source.rights.licenseUrl !== 'https://creativecommons.org/publicdomain/zero/1.0/')) ||
    (source.sourceKey === 'kr-osm' && (source.family !== 'standard' || source.rights.profileKey !== 'osm-odbl-review-required.v1' ||
      source.rights.licenseUrl !== 'https://opendatacommons.org/licenses/odbl/1-0/'))) {
    return { outcome: 'rejected', reason: 'invalid-source-policy', fingerprint: fingerprint(row) }
  }
  const normalized = {
    sourceKey: source.sourceKey,
    externalId,
    name: name ?? '',
    ...(roadAddress === undefined ? {} : { roadAddress }),
    ...(jibunAddress === undefined ? {} : { jibunAddress }),
    ...(location === undefined ? {} : { location }),
    ...(category === undefined ? {} : { category }),
    operationalStatus,
    sourceStatus,
    ...(sourceModifiedAt === undefined ? {} : { sourceModifiedAt }),
    ...(sourceBasisDate === undefined ? {} : { sourceBasisDate }),
    rights: source.rights,
    attributes,
    qualityIssues,
  }
  return { outcome: 'accepted', record: { ...normalized, fingerprint: fingerprint(normalized) } }
}
