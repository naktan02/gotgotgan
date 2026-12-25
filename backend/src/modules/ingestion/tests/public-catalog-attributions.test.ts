import type { Pool } from 'pg'
import { describe, expect, it, vi } from 'vitest'
import { publicCatalogAttributions } from '../domain/public-catalog-attributions.js'
import { PostgresPublicCatalogAttributions } from '../adapters/persistence/postgres-public-catalog-attributions.js'

describe('public catalog attribution disclosure', () => {
  it('uses fixed source names and URLs instead of untrusted source payload labels', async () => {
    const query = vi.fn(async (_text: string, _values: unknown[]) => ({ rows: [{ id: 'observation', source_key: 'kr-barrierfree-cultural',
      rights_profile_key: 'korean-public-basic.v1', source_datasets: null, source_license_ids: null,
      phone: 'PRIVATE', rawPayload: 'PRIVATE', attribution: 'PRIVATE', licenseUrl: 'https://private.invalid/?key=PRIVATE' }] }))
    const result = await new PostgresPublicCatalogAttributions({ query } as unknown as Pool).read([
      { sourceObservationId: 'observation', rightsProfileKey: 'korean-public-basic.v1' },
      { sourceObservationId: 'observation', rightsProfileKey: 'korean-public-basic.v1' },
    ])
    expect(result).toEqual([{ label: '한국문화정보원 · 전국 배리어프리 문화예술관광지', uri: 'https://www.data.go.kr/data/15111386/fileData.do' }])
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|observation|rightsProfileKey|rawPayload/)
    expect(query.mock.calls[0]![0]).not.toMatch(/SELECT\s+(?:\*|facts\b)|places\./)
  })

  it('resolves several profile selections in one bounded observation query', async () => {
    const ids = Array.from({ length: 132 }, (_, index) => `source-${index}`)
    const query = vi.fn(async (_text: string, _values: unknown[]) => ({ rows: ids.map(id => ({ id, source_key: 'kr-sbiz',
      rights_profile_key: 'korean-public-basic.v1', source_datasets: null, source_license_ids: null })) }))
    const reader = new PostgresPublicCatalogAttributions({ query } as unknown as Pool)
    const source = (id: string) => ({ sourceObservationId: id, rightsProfileKey: 'korean-public-basic.v1' })
    const result = await reader.readBatch([ids.slice(0, 66).map(source), ids.slice(66).map(source), []])
    expect(result.map(credits => credits.length)).toEqual([1, 1, 0])
    expect(result[0]).toEqual(result[1])
    expect(query).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[0]![1]).toEqual([ids])
  })

  it('accepts every selected source in the largest valid profile and bounds the next source before querying', async () => {
    const sources = Array.from({ length: 135 }, (_, index) => ({
      sourceObservationId: `source-${index}`, rightsProfileKey: 'korean-public-basic.v1',
    }))
    const query = vi.fn(async (_text: string, _values: unknown[]) => ({ rows: sources.map(source => ({
      id: source.sourceObservationId, source_key: 'kr-sbiz', rights_profile_key: 'korean-public-basic.v1',
      source_datasets: null, source_license_ids: null,
    })) }))
    const reader = new PostgresPublicCatalogAttributions({ query } as unknown as Pool)
    expect(await reader.read(sources)).toEqual([{ label: '소상공인시장진흥공단 · 상가(상권)정보', uri: 'https://www.data.go.kr/data/15083033/fileData.do' }])
    expect(query).toHaveBeenCalledTimes(1)
    await expect(reader.read([...sources, { ...sources[0]!, sourceObservationId: 'overflow' }]))
      .rejects.toThrow('Public attribution source read exceeds its bound')
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('does not attribute a different rights profile or a private provider observation', () => {
    expect(() => publicCatalogAttributions({ sourceKey: 'kr-sbiz', rightsProfileKey: 'restricted.v1', expectedRightsProfileKey: 'korean-public-basic.v1' }))
      .toThrow('Selected public source rights do not match')
    expect(publicCatalogAttributions({ sourceKey: 'naver', rightsProfileKey: 'basic-place-disclosure.v1', expectedRightsProfileKey: 'basic-place-disclosure.v1' })).toEqual([])
  })

  it('includes every applicable Overture source with the exact source license', () => {
    const result = publicCatalogAttributions({ sourceKey: 'kr-overture', rightsProfileKey: 'overture-basic.v1', expectedRightsProfileKey: 'overture-basic.v1',
      sourceDatasets: JSON.stringify(['Overture', 'Foursquare', 'AllThePlaces']), sourceLicenseIds: JSON.stringify(['CDLA-Permissive-2.0', 'Apache-2.0', 'CC0-1.0']) })
    expect(result).toEqual([
      { label: 'Overture Maps Foundation', uri: 'https://docs.overturemaps.org/attribution/#places' },
      { label: 'Foursquare · Apache License 2.0', uri: 'https://opensource.foursquare.com/places-notice-txt/' },
      { label: 'AllThePlaces · CC0 1.0', uri: 'https://creativecommons.org/publicdomain/zero/1.0/' },
    ])
  })

  it.each([
    ['["Overture","Foursquare"]', '["CDLA-Permissive-2.0"]'],
    ['["Overture"]', '["ODbL-1.0"]'],
    ['["private-key"]', '["CDLA-Permissive-2.0"]'],
    ['[]', '["CDLA-Permissive-2.0"]'],
    ['["Overture"]', '["CDLA-Permissive-2.0","Apache-2.0"]'],
  ])('refuses incomplete or unapproved Overture provenance', (datasets, licenses) => {
    expect(() => publicCatalogAttributions({ sourceKey: 'kr-overture', rightsProfileKey: 'overture-basic.v1', expectedRightsProfileKey: 'overture-basic.v1',
      sourceDatasets: datasets, sourceLicenseIds: licenses })).toThrow('Selected Overture source licensing is unavailable')
  })

  it.each([
    ['kr-museums', 'https://www.data.go.kr/data/15017323/standard.do'],
    ['kr-restaurants', 'https://www.data.go.kr/data/15045016/fileData.do'],
    ['kr-libraries-standard', 'https://www.data.go.kr/data/15013109/standard.do'],
  ])('preserves the official source page type for %s', (sourceKey, uri) => {
    expect(publicCatalogAttributions({ sourceKey, rightsProfileKey: 'korean-public-basic.v1', expectedRightsProfileKey: 'korean-public-basic.v1' })[0]?.uri).toBe(uri)
  })

  it.each([
    ['kr-sbiz','15012005'],['kr-tourapi','15101578'],['kr-restaurants','15154916'],['kr-cafes','15154921'],
    ['kr-bakeries','15155252'],['kr-amusement','15155157'],['kr-comprehensive-amusement','15155238'],
    ['kr-other-amusement','15155250'],['kr-lodging','15155124'],['kr-tourist-lodging','15155090'],
  ])('credits the actual API acquisition for %s', (sourceKey, apiId) => {
    expect(publicCatalogAttributions({sourceKey,rightsProfileKey:'korean-public-basic.v1',
      expectedRightsProfileKey:'korean-public-basic.v1',acquisitionKind:'documented-api'})[0]?.uri)
      .toBe(`https://www.data.go.kr/data/${apiId}/openapi.do`)
  })

  it('reads API provenance from the selected observation without exposing collection metadata', async () => {
    const query = vi.fn(async () => ({rows:[{id:'api-observation',source_key:'kr-restaurants',
      rights_profile_key:'korean-public-basic.v1',source_datasets:null,source_license_ids:null,acquisition_kind:'documented-api'}]}))
    const result = await new PostgresPublicCatalogAttributions({query} as unknown as Pool)
      .read([{sourceObservationId:'api-observation',rightsProfileKey:'korean-public-basic.v1'}])
    expect(result[0]?.uri).toBe('https://www.data.go.kr/data/15154916/openapi.do')
    expect(JSON.stringify(result)).not.toMatch(/api-observation|acquisitionKind|collection/)
  })

  it('keeps the KOGL culture-directory author distinct from portal sources', () => {
    expect(publicCatalogAttributions({ sourceKey: 'kr-mcst-culture-directory', rightsProfileKey: 'korean-public-kogl-1.v1', expectedRightsProfileKey: 'korean-public-kogl-1.v1' }))
      .toEqual([{ label: '문화체육관광부 · 2025 전국문화기반시설총람', uri: 'https://www.mcst.go.kr/site/s_policy/dept/deptView.jsp?pSeq=2078&pDataCD=0417000000&pType=02' }])
  })
})
