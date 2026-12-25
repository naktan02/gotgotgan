import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { normalizePublicCatalogRow } from '../adapters/public-catalog/normalizers.js'
import type { PublicCatalogRow, PublicCatalogSource } from '../domain/public-catalog.js'

const source: PublicCatalogSource = {sourceKey: 'kr-wikidata', family: 'standard', defaultCategory: '지리 항목(유형 미검토)',
  rights: {profileKey: 'wikidata-cc0.v1', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/'}}
type NativeStatement = {id: string; type: string; rank: string;
  mainsnak: {property: string; snaktype: string; datavalue: {value: unknown}}; [key: string]: unknown}
function statement(property: string, data: unknown, rank = 'normal', suffix = '1'): NativeStatement {
  return {id: `Q22968$00000000-0000-4000-8000-00000000000${suffix}`, type: 'statement', rank,
    mainsnak: {property, snaktype: 'value', datavalue: {value: data}}}
}
function entity(): {id: string; type: string; lastrevid: number; modified: string;
  labels: Record<string, {language: string; value: string}>; aliases: Record<string, {language: string; value: string}[]>;
  claims: {P31: NativeStatement[]; P17: NativeStatement[]; P625: NativeStatement[]; P969?: NativeStatement[]; P6375?: NativeStatement[]}} {
  return {id: 'Q22968', type: 'item', lastrevid: 2485957572, modified: '2026-05-01T02:30:42Z',
    labels: {ko: {language: 'ko', value: '63빌딩'}, en: {language: 'en', value: '63 Building'}},
    aliases: {en: [{language: 'en', value: 'Golden Tower'}]}, claims: {
      P31: [statement('P31', {id: 'Q11303', 'entity-type': 'item'})],
      P17: [statement('P17', {id: 'Q884', 'entity-type': 'item'})],
      P625: [{...statement('P625', {latitude: 37.51972222222222, longitude: 126.94, precision: 0.0002777777777777778,
        globe: 'http://www.wikidata.org/entity/Q2'}), references: [{hash: 'fixture-reference', snaks: {P143: [{snaktype: 'value', property: 'P143'}]}}]}],
    }}
}
function row(native: unknown = entity(), extra: PublicCatalogRow = {}): PublicCatalogRow {
  const nativeJson = JSON.stringify(native)
  return {WIKIDATA_NATIVE_SCHEMA: 'wikidata-native-entity.v1', ENTITY_ID: 'Q22968', NATIVE_ENTITY_JSON: nativeJson,
    NATIVE_ENTITY_SHA256: createHash('sha256').update(nativeJson).digest('hex'),
    SOURCE_RESPONSE_REF: 'batches/000001/response.json#entities.Q22968', SOURCE_RESPONSE_SHA256: 'a'.repeat(64),
    SOURCE_OBSERVED_AT: '2026-10-02T05:00:00.123456+00:00', REQUESTED_IDS: '["Q22968"]', REDIRECTS_JSON: '[]', ...extra}
}
function accepted(input: PublicCatalogRow) {
  const actual = normalizePublicCatalogRow(input, source)
  if (actual.outcome !== 'accepted') throw new Error(actual.reason)
  return actual.record
}
describe('new native Wikidata observations', () => {
  it('accepts legacy empty dictionaries while retaining the original entity JSON', () => {
    const emptyAliases = accepted(row({...entity(), aliases: []}))
    expect(JSON.parse(emptyAliases.attributes.sourceNativeEntity!).aliases).toEqual([])
    const emptyClaims = accepted(row({...entity(), claims: []}))
    expect(emptyClaims.location).toBeUndefined()
    expect(emptyClaims.qualityIssues).toContain('unknown-P31-type')
    expect(normalizePublicCatalogRow(row({...entity(), claims: [entity().claims.P625[0]]}), source).outcome).toBe('rejected')
  })
  it('keeps the actual entity revision, complete captured claims and references as a new observation', () => {
    const input = row(), actual = accepted(input)
    expect(actual).toMatchObject({externalId: 'Q22968', name: '63빌딩', operationalStatus: 'unknown',
      sourceModifiedAt: '2026-05-01T02:30:42.000Z', location: {latitude: 37.51972222222222, longitude: 126.94},
      attributes: {sourceRevisionId: '2485957572', sourceObservedAt: '2026-10-02T05:00:00.123456+00:00',
        sourceAcquisitionMethod: 'wbgetentities', sourceNativeEntity: input.NATIVE_ENTITY_JSON,
        sourceCountryIds: '["Q884"]', sourceTypeIds: '["Q11303"]'}})
    expect(JSON.parse(actual.attributes.sourceNativeEntity!).claims.P625[0].references).toHaveLength(1)
    expect(actual.qualityIssues).toEqual(expect.arrayContaining(['unreviewed-place-kind', 'coordinate-accuracy-unverified', 'missing-address']))
    expect(actual.sourceBasisDate).toBeUndefined()
  })
  it('does not copy stale CSV label, address, coordinate or revision projections into the current entity', () => {
    const actual = accepted(row(entity(), {NAME_KO: '옛 이름', ADDRESS: '허위 주소', LATITUDE: '35', LONGITUDE: '129', REVISION_IDS: '999'}))
    expect(actual.name).toBe('63빌딩'); expect(actual.roadAddress).toBeUndefined()
    expect(actual.location?.latitude).toBe(37.51972222222222)
    expect(actual.attributes.sourceRevisionId).toBe('2485957572')
  })
  it('follows native preferred rank and preserves normal/deprecated statements in the original entity', () => {
    const native = entity()
    native.claims.P625.push(statement('P625', {latitude: 35, longitude: 129, precision: 1, globe: 'Q2'}, 'deprecated', '2'))
    native.claims.P625.push(statement('P625', {latitude: 37.52, longitude: 126.94, precision: 0.001, globe: 'Q2'}, 'preferred', '3'))
    const actual = accepted(row(native))
    expect(actual.location).toEqual({latitude: 37.52, longitude: 126.94})
    expect(actual.attributes.sourceCoordinateRank).toBe('preferred')
    expect(JSON.parse(actual.attributes.sourceNativeEntity!).claims.P625).toHaveLength(3)
  })
  it.each([
    {latitude: 37.6, longitude: 127, precision: 0.001, globe: 'Q2'},
    {latitude: 37.51972222222222, longitude: 126.94, precision: 1, globe: 'Q2'},
  ])('leaves a point or precision conflict unresolved', coordinate => {
    const native = entity()
    native.claims.P625.push(statement('P625', coordinate, 'normal', '2'))
    const actual = accepted(row(native))
    expect(actual.location).toBeUndefined()
    expect(actual.qualityIssues).toContain('multiple-native-points-or-precision')
    expect(JSON.parse(actual.attributes.sourceNativeEntity!).claims.P625).toHaveLength(2)
  })
  it('retains original scope qualifiers without calling their coordinates current or precise', () => {
    const native = entity()
    const selected = native.claims.P625[0] as Record<string, unknown>
    selected.qualifiers = {P518: [{property: 'P518', snaktype: 'value', datavalue: {value: {id: 'Q1'}}}]}
    const actual = accepted(row(native))
    expect(actual.qualityIssues).toContain('coordinate-scope-review-required')
    expect(JSON.parse(actual.attributes.sourceNativeEntity!).claims.P625[0].qualifiers.P518).toHaveLength(1)
  })
  it('saves missing and non-Earth source points without manufacturing a usable coordinate', () => {
    const native = entity()
    native.claims.P625 = [statement('P625', {latitude: 37, longitude: 126, precision: 1, globe: 'Q111'})]
    const actual = accepted(row(native))
    expect(actual.location).toBeUndefined(); expect(actual.qualityIssues).toContain('non-earth-coordinate')
    native.claims.P625 = []
    expect(accepted(row(native)).qualityIssues).toContain('missing-location')
  })
  it('preserves an out-of-range native point while withholding it from the Korean location projection', () => {
    const native = entity()
    native.claims.P625 = [statement('P625', {latitude: 35, longitude: 137, precision: 1, globe: 'Q2'})]
    const actual = accepted(row(native))
    expect(actual.location).toBeUndefined(); expect(actual.attributes.sourceLongitude).toBe('137')
    expect(actual.qualityIssues).toContain('outside-korea-location')
  })
  it('uses only one distinct literal P969 address and preserves conflicting addresses', () => {
    const native = entity()
    native.claims.P969 = [statement('P969', '서울 영등포구 63로 50')]
    expect(accepted(row(native)).roadAddress).toBe('서울 영등포구 63로 50')
    native.claims.P969.push(statement('P969', '별도 사무실 주소', 'normal', '2'))
    const actual = accepted(row(native))
    expect(actual.roadAddress).toBeUndefined(); expect(actual.qualityIssues).toContain('multiple-native-addresses')
    expect(JSON.parse(actual.attributes.sourceNativeAddresses!)).toHaveLength(2)
  })
  it('retains native monolingual street addresses and resolves only a sole distinct text across both properties', () => {
    const native = entity()
    native.claims.P6375 = [statement('P6375', {text: '서울 영등포구 63로 50', language: 'ko'})]
    native.claims.P969 = [statement('P969', '서울 영등포구 63로 50')]
    const sole = accepted(row(native))
    expect(sole.roadAddress).toBe('서울 영등포구 63로 50')
    expect(JSON.parse(sole.attributes.sourceNativeEntity!).claims.P6375[0].mainsnak.datavalue.value.language).toBe('ko')
    native.claims.P6375.push(statement('P6375', {text: '50 63-ro, Seoul', language: 'en'}, 'normal', '2'))
    const multiple = accepted(row(native))
    expect(multiple.roadAddress).toBeUndefined()
    expect(multiple.qualityIssues).toContain('multiple-native-addresses')
    expect(JSON.parse(multiple.attributes.sourceNativeAddresses!)).toHaveLength(2)
  })
  it('keeps source redirects separate from the resolved stable native identity', () => {
    const actual = accepted(row(entity(), {REQUESTED_IDS: '["Q1","Q2","Q22968"]',
      REDIRECTS_JSON: '[{"from":"Q1","to":"Q2"},{"from":"Q2","to":"Q22968"}]'}))
    expect(actual.externalId).toBe('Q22968')
    expect(actual.qualityIssues).toContain('redirected-native-identity')
    expect(JSON.parse(actual.attributes.sourceRequestedIds!)).toEqual(['Q1', 'Q2', 'Q22968'])
  })
  it.each([
    {NATIVE_ENTITY_SHA256: 'b'.repeat(64)}, {WIKIDATA_NATIVE_SCHEMA: 'future.v2'},
    {SOURCE_RESPONSE_REF: '../response.json#entities.Q22968'}, {SOURCE_RESPONSE_REF: '/response.json#entities.Q22968'},
    {SOURCE_RESPONSE_REF: 'response.json#entities.Q1'}, {SOURCE_RESPONSE_SHA256: 'bad'},
    {SOURCE_OBSERVED_AT: '2026-02-30T00:00:00Z'}, {REQUESTED_IDS: '["Q1"]'},
    {REQUESTED_IDS: '["Q22968","Q22968"]'}, {REDIRECTS_JSON: '[{"from":"Q1","to":"Q1"}]', REQUESTED_IDS: '["Q1"]'},
  ])('rejects artifact identity, hash, redirect and timestamp corruption', extra => {
    expect(normalizePublicCatalogRow(row(entity(), extra), source).outcome).toBe('rejected')
  })
  it.each([
    {lastrevid: 0}, {modified: '2026-02-30T00:00:00Z'}, {id: 'Q1'}, {type: 'property'}, {missing: ''},
  ])('rejects invalid revision or entity state without changing existing observations', change => {
    expect(normalizePublicCatalogRow(row({...entity(), ...change}), source).outcome).toBe('rejected')
  })
  it('rejects a coordinate statement owned by another native entity', () => {
    const native = entity(); native.claims.P625[0]!.id = 'Q1$00000000-0000-4000-8000-000000000001'
    expect(normalizePublicCatalogRow(row(native), source)).toMatchObject({outcome: 'rejected', reason: 'invalid-wikidata-native-provenance'})
  })
  it('rejects family or rights relabeling and a payload lacking its native schema marker', () => {
    const input = row()
    for (const selected of [{...source, family: 'sbiz' as const}, {...source, sourceKey: 'kr-museums-standard'},
      {...source, rights: {...source.rights, profileKey: 'korean-public-basic.v1'}}]) {
      expect(normalizePublicCatalogRow(input, selected)).toMatchObject({outcome: 'rejected', reason: 'invalid-source-policy'})
    }
    expect(normalizePublicCatalogRow({...input, WIKIDATA_NATIVE_SCHEMA: undefined}, source)).toMatchObject({outcome: 'rejected', reason: 'invalid-wikidata-native-schema'})
  })
})
