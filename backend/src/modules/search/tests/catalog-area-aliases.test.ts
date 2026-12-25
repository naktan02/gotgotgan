import { describe, expect, it } from 'vitest'
import { interpretCatalogSearch, resolveCatalogSearch } from '../application/search-catalog-places.js'

// Consumer-owned vocabulary fixture; the Areas policy and source bindings are verified by its owner tests.
const nativeProvinces = [
  ['11', '서울특별시', '서울'], ['12', '전남광주통합특별시', '전남광주'],
  ['26', '부산광역시', '부산'], ['27', '대구광역시', '대구'], ['28', '인천광역시', '인천'],
  ['30', '대전광역시', '대전'], ['31', '울산광역시', '울산'], ['36', '세종특별자치시', '세종'],
  ['41', '경기도', '경기'], ['43', '충청북도', '충북'], ['44', '충청남도', '충남'],
  ['47', '경상북도', '경북'], ['48', '경상남도', '경남'], ['50', '제주특별자치도', '제주'],
  ['51', '강원특별자치도', '강원'], ['52', '전북특별자치도', '전북'],
] as const
const areas = [{ key: 'kr-public-sbiz:country', version: 1, parentKey: null,
  names: [{ languageTag: 'ko', name: '대한민국' }], defaultLanguageTag: 'ko' },
  ...nativeProvinces.map(([code, name, alias]) => ({ key: `kr-public-sbiz:adm1:${code}`, version: 1,
    parentKey: 'kr-public-sbiz:country', names: [{ languageTag: 'ko', name }], defaultLanguageTag: 'ko', searchAliases: [alias] }))]
const vocabulary = { listAreas: async () => areas, listTaxonomies: async () => [] }

describe('explicit reviewed Area search aliases', () => {
  it('uses the same exact Area for a full official name, abbreviation and Korean particle', () => {
    for (const query of ['서울특별시 이마트', '서울 이마트', '서울에서 이마트']) {
      const actual = interpretCatalogSearch(query, [], areas, [])
      expect(actual.areaReference).toEqual({ key: 'kr-public-sbiz:adm1:11', version: 1 })
      expect(actual.normalizedQuery).toBe('이마트')
    }
    expect(interpretCatalogSearch('서울 이마트', [], areas, []).tokens.find(token => token.kind === 'area')?.label).toBe('서울')
  })
  it('preserves literal name intent and excluded Area and residual-query tokens', async () => {
    const initial = interpretCatalogSearch('서울 이마트', [], areas, [])
    const area = initial.tokens.find(token => token.kind === 'area')!
    const query = initial.tokens.find(token => token.kind === 'query')!
    const withoutArea = interpretCatalogSearch('서울특별시 이마트', [area.tokenId], areas, [])
    expect(withoutArea.areaReference).toBeUndefined()
    expect(withoutArea.normalizedQuery).toBe('이마트')
    expect(interpretCatalogSearch('서울 이마트', [query.tokenId], areas, []).normalizedQuery).toBe('')
    const name = await resolveCatalogSearch({ query: '서울 이마트', intent: 'name', excludedTokenIds: [] }, vocabulary)
    expect(name.interpretation.normalizedQuery).toBe('서울 이마트')
    expect(name.interpretation.areaReference).toBeUndefined()
    expect(name.areaReferences).toEqual([])
  })
  it('expands the country hierarchy to all 16 provinces using actual current exact versions', async () => {
    const result = await resolveCatalogSearch({ query: '대한민국 이마트', excludedTokenIds: [] }, vocabulary)
    expect(result.interpretation.areaReference).toEqual({ key: 'kr-public-sbiz:country', version: 1 })
    expect(result.areaReferences).toHaveLength(17)
    expect(new Set(result.areaReferences.map(node => node.key)).size).toBe(17)
    expect(result.interpretation.normalizedQuery).toBe('이마트')
  })
  it('does not expand a former province name to the combined province or infer a region from a substring', () => {
    for (const query of ['광주 이마트', '전남 이마트', '서울식물원']) {
      expect(interpretCatalogSearch(query, [], areas, []).areaReference).toBeUndefined()
      expect(interpretCatalogSearch(query, [], areas, []).normalizedQuery).toBe(query.toLocaleLowerCase())
    }
    expect(interpretCatalogSearch('전남광주 이마트', [], areas, []).areaReference).toEqual({ key: 'kr-public-sbiz:adm1:12', version: 1 })
  })
  it('leaves an alias shared by another Area or taxonomy as free text rather than choosing one', () => {
    const other = { key: 'another-area', version: 1, parentKey: null,
      names: [{ languageTag: 'ko', name: '다른 지역' }], defaultLanguageTag: 'ko', searchAliases: ['서울'] }
    const collision = interpretCatalogSearch('서울 이마트', [], [...areas, other], [])
    expect(collision.areaReference).toBeUndefined()
    expect(collision.normalizedQuery).toBe('서울 이마트')
    const taxonomyCollision = interpretCatalogSearch('서울 이마트', [], areas,
      [{ key: 'other-category', version: 1, parentKey: null, kind: 'category', label: '서울' }])
    expect(taxonomyCollision.areaReference).toBeUndefined()
    expect(taxonomyCollision.taxonomyReferences).toEqual([])
    expect(taxonomyCollision.normalizedQuery).toBe('서울 이마트')
  })
})
