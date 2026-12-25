import { describe, expect, it } from 'vitest'
import { normalizePublicCatalogRow } from '../adapters/public-catalog/normalizers.js'
import type { PublicCatalogRow, PublicCatalogSource } from '../domain/public-catalog.js'

const source: PublicCatalogSource = {sourceKey:'kr-osm',family:'standard',rights:{
  profileKey:'osm-odbl-review-required.v1',licenseUrl:'https://opendatacommons.org/licenses/odbl/1-0/'}}
const row: PublicCatalogRow = {'시설관리번호':'node:123','시설명':'공원 카페',ADDRESS:'서울 중구 테스트로 1',
  latitude:'37.5',longitude:'127','카테고리3':'amenity=cafe',osmObjectType:'node',osmObjectId:'123',osmVersion:'7',
  osmModifiedAt:'2026-09-30T20:00:00Z',osmGeometryKind:'Point',osmPointMethod:'native-node',
  osmAddressTags:'{"addr:full":"서울 중구 테스트로 1","addr:country":"KR"}',osmNameTags:'{"name":"공원 카페","name:en":"Park cafe"}',
  osmTypeTags:'{"amenity":"cafe"}',osmSourceExtent:'geofabrik-south-korea-extract',osmCountryTag:'KR',
  osmAddressMethod:'declared-addr:full',osmGeometryRef:'objects.ndjson:1',osmSourceUrl:'https://www.openstreetmap.org/node/123',
  phone:'010-1234-5678',website:'https://example.test',opening_hours:'24/7'}
function accepted(input: PublicCatalogRow) {
  const result = normalizePublicCatalogRow(input,source)
  if (result.outcome !== 'accepted') throw new Error(result.reason)
  return result.record
}
describe('private OSM source evidence',()=>{
  it('keeps original stable identity, native point and provenance without promoting contact tags',()=>{
    const actual=accepted(row)
    expect(actual.externalId).toBe('node:123')
    expect(actual.location).toEqual({latitude:37.5,longitude:127})
    expect(actual.sourceModifiedAt).toBe('2026-09-30T20:00:00.000Z')
    expect(actual.operationalStatus).toBe('unknown')
    expect(actual.attributes).toMatchObject({sourceObjectVersion:'7',sourcePointMethod:'native-node',
      sourceGeometryRef:'objects.ndjson:1',sourceAddressMethod:'declared-addr:full'})
    expect(actual.qualityIssues).toEqual(expect.arrayContaining(['unverified-country-boundary','unreviewed-place-kind','odbl-mixed-database-review-required']))
    expect(JSON.stringify(actual)).not.toMatch(/010-1234|example\.test|24\/7/)
  })
  it.each(['Polygon','MultiPolygon'])('labels %s representative points as derived geometry',kind=>{
    const actual=accepted({...row,'시설관리번호':'way:123',osmObjectType:'way',osmGeometryKind:kind,
      osmPointMethod:'polygon-point-on-surface',osmSourceUrl:'https://www.openstreetmap.org/way/123'})
    expect(actual.attributes.sourcePointMethod).toBe('polygon-point-on-surface')
    expect(actual.qualityIssues).toContain('geometry-derived-coordinate')
  })
  it('retains named evidence when geometry and explicit address are absent',()=>{
    const actual=accepted({...row,ADDRESS:'',latitude:'',longitude:'',osmGeometryKind:'missing',osmPointMethod:'missing',
      osmAddressMethod:'none',osmAddressTags:'{}',osmCountryTag:''})
    expect(actual.location).toBeUndefined()
    expect(actual.roadAddress).toBeUndefined()
    expect(actual.qualityIssues).toEqual(expect.arrayContaining(['missing-address','missing-source-geometry']))
  })
  it.each([
    {'시설관리번호':'123'}, {osmObjectId:'0'}, {osmVersion:'0'}, {osmModifiedAt:'2026-02-30T00:00:00Z'},
    {osmSourceUrl:'https://example.test/node/123'}, {osmGeometryRef:'../objects.ndjson:1'},
    {osmPointMethod:'polygon-point-on-surface'}, {osmGeometryKind:'Polygon'}, {longitude:''},
    {osmPointMethod:'missing'}, {osmAddressTags:'{"addr:full":"다른 주소"}'},
    {osmAddressTags:'{"phone":"010-1234"}'}, {osmTypeTags:'[]'}, {osmNameTags:'{"name":12}'},
    {osmAddressMethod:'none'}, {osmAddressMethod:'joined-explicit-addr-tags'},
    {osmAddressMethod:'joined-explicit-addr-tags',osmAddressTags:'{"addr:country":"KR"}'},
    {ADDRESS:'',osmAddressMethod:'none'},
  ])('rejects malformed or contradictory provenance %j',changes=>{
    expect(normalizePublicCatalogRow({...row,...changes},source)).toMatchObject({outcome:'rejected',reason:'invalid-osm-provenance'})
  })
  it('keeps partial native address tags and source country separate from nationwide coverage',()=>{
    const actual=accepted({...row,ADDRESS:'중구 테스트로 1',osmAddressTags:'{"addr:district":"중구","addr:street":"테스트로","addr:housenumber":"1"}',
      osmAddressMethod:'joined-explicit-addr-tags',osmCountryTag:''})
    expect(actual.roadAddress).toBe('중구 테스트로 1')
    expect(actual.attributes.sourceDeclaredCountry).toBeUndefined()
    expect(actual.qualityIssues).toContain('unverified-country-boundary')
  })
  it('does not relabel ODbL as unrestricted public basic data',()=>{
    expect(normalizePublicCatalogRow(row,{...source,rights:{...source.rights,profileKey:'korean-public-basic.v1'}}))
      .toMatchObject({outcome:'rejected',reason:'invalid-source-policy'})
  })
})
