import { createHash } from 'node:crypto'
import { fingerprint } from '../../application/fingerprint.js'
import type { PublicCatalogNormalizationResult, PublicCatalogRecord, PublicCatalogRow, PublicCatalogSource } from '../../domain/public-catalog.js'
import { publicCatalogWgs84 } from './coordinates.js'

type JsonObject = Record<string, unknown>
const object = (value: unknown): value is JsonObject => value !== null && typeof value === 'object' && !Array.isArray(value)
// Wikibase legacy JSON serializes an empty dictionary as []; retain the original bytes.
function dictionary(value: unknown): JsonObject | undefined {
  return object(value) ? value : Array.isArray(value) && value.length === 0 ? {} : undefined
}
const qid = (value: unknown): value is string => typeof value === 'string' && /^Q[1-9]\d*$/.test(value)
const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
function instant(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === value.slice(0, 19)
}
function json(value: unknown): unknown {
  if (typeof value !== 'string') throw new Error('Missing native JSON')
  return JSON.parse(value)
}
function claims(entity: JsonObject, property: string): JsonObject[] {
  const all = dictionary(entity.claims)
  if (all === undefined) throw new Error('Missing native claims')
  const list = all[property] ?? []
  if (!Array.isArray(list)) throw new Error('Invalid native claims')
  for (const statement of list) {
    if (!object(statement) || statement.type !== 'statement' || typeof statement.id !== 'string' ||
      !new RegExp(`^[Qq]${String(entity.id).slice(1)}\\$[A-Za-z0-9-]+$`).test(statement.id) ||
      !['normal', 'preferred', 'deprecated'].includes(String(statement.rank)) || !object(statement.mainsnak) ||
      statement.mainsnak.property !== property || !['value', 'somevalue', 'novalue'].includes(String(statement.mainsnak.snaktype)) ||
      (statement.qualifiers !== undefined && !object(statement.qualifiers)) ||
      (statement.references !== undefined && (!Array.isArray(statement.references) || !statement.references.every(object)))) {
      throw new Error('Invalid native statement provenance')
    }
  }
  return list as JsonObject[]
}
function ranked(statements: JsonObject[]): JsonObject[] {
  const current = statements.filter(statement => statement.rank !== 'deprecated')
  const preferred = current.filter(statement => statement.rank === 'preferred')
  return preferred.length ? preferred : current
}
function value(statement: JsonObject): unknown {
  const snak = statement.mainsnak as JsonObject
  if (snak.snaktype !== 'value') return undefined
  if (!object(snak.datavalue)) throw new Error('Missing native data value')
  return snak.datavalue.value
}
function ids(statements: JsonObject[]): string[] {
  return [...new Set(ranked(statements).flatMap(statement => {
    const data = value(statement)
    if (data === undefined) return []
    if (!object(data) || !qid(data.id) || data['entity-type'] !== 'item') throw new Error('Invalid native item claim')
    return [data.id]
  }))].sort()
}
function label(entity: JsonObject, language: string): string | undefined {
  const labels = dictionary(entity.labels)
  if (labels === undefined) throw new Error('Missing native labels')
  const entry = labels[language]
  if (entry === undefined) return undefined
  if (!object(entry) || entry.language !== language || typeof entry.value !== 'string') throw new Error('Invalid native label')
  return text(entry.value)
}

/** A new native API observation; this never fills the revision of an older SPARQL observation. */
export function normalizeWikidataNativeRow(row: PublicCatalogRow, source: PublicCatalogSource): PublicCatalogNormalizationResult {
  const rejected = (reason: string): PublicCatalogNormalizationResult => ({outcome: 'rejected', reason, fingerprint: fingerprint(row)})
  if (source.sourceKey !== 'kr-wikidata' || source.family !== 'standard' || source.rights.profileKey !== 'wikidata-cc0.v1' ||
    source.rights.licenseUrl !== 'https://creativecommons.org/publicdomain/zero/1.0/') return rejected('invalid-source-policy')
  if (row.WIKIDATA_NATIVE_SCHEMA !== 'wikidata-native-entity.v1') return rejected('invalid-wikidata-native-schema')
  try {
    const entityJson = row.NATIVE_ENTITY_JSON
    if (typeof entityJson !== 'string' || createHash('sha256').update(entityJson, 'utf8').digest('hex') !== row.NATIVE_ENTITY_SHA256) {
      return rejected('invalid-wikidata-native-checksum')
    }
    const entity = json(entityJson)
    if (!object(entity) || !qid(entity.id) || entity.id !== row.ENTITY_ID) return rejected('invalid-wikidata-identity')
    if ('missing' in entity) return rejected('missing-wikidata-native-entity')
    if (entity.type !== 'item' || !Number.isSafeInteger(entity.lastrevid) || Number(entity.lastrevid) < 1 ||
      !instant(entity.modified) || !instant(row.SOURCE_OBSERVED_AT) || dictionary(entity.claims) === undefined || dictionary(entity.aliases) === undefined ||
      !Object.entries(dictionary(entity.claims)!).every(([property, statements]) => /^P[1-9]\d*$/.test(property) && Array.isArray(statements))) {
      return rejected('invalid-wikidata-native-provenance')
    }
    const rawRef = row.SOURCE_RESPONSE_REF
    if (typeof rawRef !== 'string' || rawRef.length > 500 ||
      !/^[A-Za-z0-9._/-]+#entities\.Q[1-9]\d*$/.test(rawRef) || rawRef.startsWith('/') ||
      rawRef.split('#')[0]!.split('/').some(part => part === '..' || part === '.' || part === '') ||
      !rawRef.endsWith(`#entities.${entity.id}`) || typeof row.SOURCE_RESPONSE_SHA256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(row.SOURCE_RESPONSE_SHA256)) return rejected('invalid-wikidata-native-provenance')
    const requested = json(row.REQUESTED_IDS)
    const redirects = json(row.REDIRECTS_JSON)
    if (!Array.isArray(requested) || requested.length === 0 || !requested.every(qid) || new Set(requested).size !== requested.length ||
      !Array.isArray(redirects) || !redirects.every(item => object(item) && qid(item.from) && qid(item.to))) {
      return rejected('invalid-wikidata-native-provenance')
    }
    const redirectMap = new Map<string, string>()
    for (const entry of redirects as Array<{from: string; to: string}>) {
      if (redirectMap.has(entry.from)) return rejected('invalid-wikidata-native-provenance')
      redirectMap.set(entry.from, entry.to)
    }
    for (const requestedId of requested as string[]) {
      let resolved = requestedId
      const visited = new Set<string>()
      while (redirectMap.has(resolved)) {
        if (visited.has(resolved)) return rejected('invalid-wikidata-native-provenance')
        visited.add(resolved)
        resolved = redirectMap.get(resolved)!
      }
      if (resolved !== entity.id) return rejected('invalid-wikidata-native-provenance')
    }
    const nameKo = label(entity, 'ko'), nameEn = label(entity, 'en')
    const name = nameKo ?? nameEn
    if (name === undefined) return rejected('missing-name')
    const typeIds = ids(claims(entity, 'P31')), countryIds = ids(claims(entity, 'P17'))
    const coordinateClaims = ranked(claims(entity, 'P625'))
    const addressClaims = [...ranked(claims(entity, 'P6375')), ...ranked(claims(entity, 'P969'))]
    const qualityIssues = ['unreviewed-place-kind', 'coordinate-accuracy-unverified']
    if (requested.some(id => id !== entity.id)) qualityIssues.push('redirected-native-identity')
    if (typeIds.length === 0) qualityIssues.push('unknown-P31-type')
    if (!countryIds.includes('Q884')) qualityIssues.push(countryIds.length ? 'outside-korea-country' : 'missing-native-country')
    const attributes: Record<string, string> = {
      sourceFamily: source.family, sourceNativeSchema: 'wikidata-native-entity.v1', sourceNativeEntity: entityJson,
      sourceNativeEntitySha256: String(row.NATIVE_ENTITY_SHA256), sourceResponseRef: rawRef,
      sourceResponseSha256: row.SOURCE_RESPONSE_SHA256, sourceObservedAt: row.SOURCE_OBSERVED_AT,
      sourceRevisionId: String(entity.lastrevid), sourceEntityModifiedAt: entity.modified,
      sourceAcquisitionMethod: 'wbgetentities', sourceRequestedIds: JSON.stringify([...requested].sort()),
      sourceRedirects: JSON.stringify(redirects), sourceTypeIds: JSON.stringify(typeIds), sourceCountryIds: JSON.stringify(countryIds),
      ...(nameKo === undefined ? {} : {sourceNameKo: nameKo}), ...(nameEn === undefined ? {} : {sourceNameEn: nameEn}),
    }
    const coordinates = new Map<string, {latitude: number; longitude: number; precision: number; statements: JsonObject[]}>()
    for (const statement of coordinateClaims) {
      const coordinate = value(statement)
      if (coordinate === undefined) continue
      if (!object(coordinate) || typeof coordinate.latitude !== 'number' || typeof coordinate.longitude !== 'number' ||
        typeof coordinate.precision !== 'number' || !Number.isFinite(coordinate.precision) || coordinate.precision < 0) {
        qualityIssues.push('invalid-native-coordinate')
        continue
      }
      if (!['Q2', 'http://www.wikidata.org/entity/Q2', 'https://www.wikidata.org/entity/Q2'].includes(String(coordinate.globe))) {
        qualityIssues.push('non-earth-coordinate')
        continue
      }
      const point = publicCatalogWgs84(coordinate.latitude, coordinate.longitude)
      if (point === undefined) {qualityIssues.push('invalid-native-coordinate'); continue}
      const key = `${point.latitude}/${point.longitude}/${coordinate.precision}`
      const existing = coordinates.get(key)
      if (existing) existing.statements.push(statement)
      else coordinates.set(key, {...point, precision: coordinate.precision, statements: [statement]})
    }
    let location: PublicCatalogRecord['location']
    if (coordinates.size === 1 && !qualityIssues.includes('invalid-native-coordinate') && !qualityIssues.includes('non-earth-coordinate')) {
      const coordinate = [...coordinates.values()][0]!
      const {latitude, longitude} = coordinate
      attributes.sourceLatitude = String(latitude); attributes.sourceLongitude = String(longitude)
      attributes.sourceCoordinateCrs = 'EPSG:4326'; attributes.sourceCoordinateGlobe = 'Q2'
      attributes.sourceCoordinatePrecisionDegrees = String(coordinate.precision)
      attributes.sourceCoordinateStatementIds = JSON.stringify(coordinate.statements.map(statement => statement.id).sort())
      attributes.sourceCoordinateRank = String(coordinate.statements[0]!.rank)
      if (coordinate.statements.some(statement => object(statement.qualifiers) && Object.keys(statement.qualifiers).length > 0)) {
        qualityIssues.push('coordinate-scope-review-required')
      }
      if (latitude < 32 || latitude > 40 || longitude < 124 || longitude > 133) qualityIssues.push('outside-korea-location')
      else location = {latitude, longitude}
    } else {
      if (coordinates.size > 1) qualityIssues.push('multiple-native-points-or-precision')
      qualityIssues.push('missing-location')
    }
    const addresses = [...new Set(addressClaims.flatMap(statement => {
      const address = value(statement)
      if (address === undefined) return []
      const property = (statement.mainsnak as JsonObject).property
      if (property === 'P6375' && (!object(address) || typeof address.text !== 'string' || text(address.language) === undefined)) {
        throw new Error('Invalid native monolingual address')
      }
      if (property === 'P969' && typeof address !== 'string') throw new Error('Invalid native address')
      const result = text(object(address) ? address.text : address)
      return result === undefined ? [] : [result]
    }))].sort()
    const roadAddress = addresses.length === 1 ? addresses[0] : undefined
    attributes.sourceNativeAddresses = JSON.stringify(addresses)
    attributes.sourceAddressStatementIds = JSON.stringify(addressClaims.map(statement => statement.id).sort())
    if (roadAddress !== undefined) {attributes.sourceAddressKind = 'freeform'; attributes.sourceFullAddress = roadAddress}
    else qualityIssues.push('missing-address')
    if (addresses.length > 1) qualityIssues.push('multiple-native-addresses')
    if (addressClaims.some(statement => object(statement.qualifiers) && Object.keys(statement.qualifiers).length > 0)) {
      qualityIssues.push('address-scope-review-required')
    }
    const normalized = {
      sourceKey: source.sourceKey, externalId: entity.id, name,
      ...(roadAddress === undefined ? {} : {roadAddress}), ...(location === undefined ? {} : {location}),
      ...(source.defaultCategory === undefined ? {} : {category: {label: source.defaultCategory}}),
      operationalStatus: 'unknown' as const, sourceStatus: {scope: 'listing' as const, state: 'present' as const},
      sourceModifiedAt: new Date(entity.modified).toISOString(), rights: source.rights, attributes,
      qualityIssues: [...new Set(qualityIssues)],
    }
    return {outcome: 'accepted', record: {...normalized, fingerprint: fingerprint(normalized)}}
  } catch {return rejected('invalid-wikidata-native-provenance')}
}
