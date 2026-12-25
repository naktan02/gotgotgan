import { describe, expect, it } from 'vitest'
import {
  assertAreaNodeVersion, koreanPublicSbizAreaNodes, koreanPublicSbizProvinceDefinitions,
  koreanPublicSbizProvincePolicy, resolveKoreanPublicSbizProvince, reviewedKoreanPublicSbizAreaVocabulary,
} from '../index.js'
import type { AreaNodeVersion } from '../domain/model.js'

// Literal native pairs from the independently hash-verified 16 national CSV observations.
const nativePairs = [
  ['11', '서울특별시'], ['12', '전남광주통합특별시'], ['26', '부산광역시'], ['27', '대구광역시'],
  ['28', '인천광역시'], ['30', '대전광역시'], ['31', '울산광역시'], ['36', '세종특별자치시'],
  ['41', '경기도'], ['43', '충청북도'], ['44', '충청남도'], ['47', '경상북도'],
  ['48', '경상남도'], ['50', '제주특별자치도'], ['51', '강원특별자치도'], ['52', '전북특별자치도'],
] as const

describe('reviewed Korean Sbiz province Area policy', () => {
  it.each(nativePairs)('resolves native province %s / %s to its exact version', (code, officialName) => {
    expect(resolveKoreanPublicSbizProvince(code, officialName)).toEqual({ outcome: 'accepted', code, officialName,
      areaReference: { key: `kr-public-sbiz:adm1:${code}`, version: 1 } })
  })
  it.each([
    [undefined, '서울특별시', 'missing-province-code'], [11, '서울특별시', 'missing-province-code'],
    ['11', undefined, 'missing-province-name'], ['11', '', 'missing-province-name'],
    ['11 ', '서울특별시', 'unknown-province-code'], ['11200', '서울특별시', 'unknown-province-code'],
    ['1120011400', '서울특별시', 'unknown-province-code'], ['29', '광주광역시', 'unknown-province-code'],
    ['46', '전라남도', 'unknown-province-code'], ['11', '서울', 'province-code-name-mismatch'],
    ['11', '부산광역시', 'province-code-name-mismatch'], ['12', '광주광역시', 'province-code-name-mismatch'],
    ['12', '전라남도', 'province-code-name-mismatch'], ['52', '전라북도', 'province-code-name-mismatch'],
  ])('holds an unsupported native code/name pair without address or source-ID inference', (code, name, reason) => {
    expect(resolveKoreanPublicSbizProvince(code, name)).toEqual({ outcome: 'held', reason })
  })
  it('has one country parent and all 16 current provinces, with append-only immutable definitions', () => {
    expect(koreanPublicSbizAreaNodes).toHaveLength(17)
    expect(koreanPublicSbizProvinceDefinitions).toHaveLength(16)
    expect(new Set(koreanPublicSbizAreaNodes.map(node => node.key)).size).toBe(17)
    const country = koreanPublicSbizAreaNodes[0]!
    expect(country).toMatchObject({ key: 'kr-public-sbiz:country', kind: 'country', parentKey: null, countryCode: 'KR' })
    for (const node of koreanPublicSbizAreaNodes) {
      expect(() => assertAreaNodeVersion(node)).not.toThrow()
      if (node !== country) expect(node.parentKey).toBe(country.key)
      expect(Object.isFrozen(node)).toBe(true)
      expect(Object.isFrozen(node.names)).toBe(true)
    }
    expect(Object.isFrozen(koreanPublicSbizAreaNodes)).toBe(true)
    expect(koreanPublicSbizProvinceDefinitions.every(item => Object.isFrozen(item) && Object.isFrozen(item.searchAliases))).toBe(true)
  })
  it('keeps the release basis distinct from the July administrative integration and its source bindings', () => {
    expect(koreanPublicSbizProvincePolicy).toMatchObject({ sourceBasisDate: '2026-06-30',
      administrativeEffectiveAt: '2026-06-30T15:00:00.000Z',
      sourceCsvManifestSha256: '8d15f53c187c6aa356e298e6e6a03480480d400d8bf1bee1521925433bfc2dc1',
      scopeAssessmentSha256: '1ba2d5c53d5d16981f50400a5c48eb9242da975cd8befe5f4cba0975e86dfb78' })
    const combined = koreanPublicSbizProvinceDefinitions.find(item => item.code === '12')!
    expect(combined.searchAliases).toEqual(['전남광주'])
    expect(koreanPublicSbizProvinceDefinitions.flatMap(item => item.searchAliases)).not.toEqual(expect.arrayContaining(['광주']))
    expect(koreanPublicSbizProvinceDefinitions.flatMap(item => item.searchAliases)).not.toEqual(expect.arrayContaining(['전남']))
  })
  it('adds every reviewed search abbreviation while retaining the actual localized name objects', () => {
    const actual = reviewedKoreanPublicSbizAreaVocabulary(koreanPublicSbizAreaNodes)
    for (const definition of koreanPublicSbizProvinceDefinitions) {
      const value = actual.find(node => node.key === definition.key)!
      expect(value.searchAliases).toEqual(definition.searchAliases)
      expect(value.names).toBe(koreanPublicSbizAreaNodes.find(node => node.key === definition.key)!.names)
      expect(value.names).toEqual([{ languageTag: 'ko', name: definition.officialName }])
    }
    expect(actual[0]).not.toHaveProperty('searchAliases')
  })
  it.each([
    { key: 'geonames:1835848' }, { version: 2 }, { countryCode: 'JP' }, { parentKey: 'other-country' },
    { kind: 'locality' as const }, { effectiveAt: '2026-06-30T00:00:00.000Z' }, { fingerprint: '0'.repeat(64) },
    { names: [{ languageTag: 'ko', name: '서울' }] }, { defaultLanguageTag: 'en' },
  ])('does not take over another catalog identity or effective version', changes => {
    const seoul = koreanPublicSbizAreaNodes.find(node => node.key.endsWith(':11'))!
    const changed: AreaNodeVersion = { ...seoul, ...changes }
    const result = reviewedKoreanPublicSbizAreaVocabulary([koreanPublicSbizAreaNodes[0]!, changed])
    expect(result.find(node => node.key === changed.key)).not.toHaveProperty('searchAliases')
    expect(result.find(node => node.key === changed.key)?.names).toBe(changed.names)
  })
  it('requires the reviewed country, rejects duplicate identities and omits inactive versions', () => {
    const [country, seoul] = koreanPublicSbizAreaNodes as readonly [AreaNodeVersion, AreaNodeVersion, ...AreaNodeVersion[]]
    expect(reviewedKoreanPublicSbizAreaVocabulary([seoul])[0]).not.toHaveProperty('searchAliases')
    expect(reviewedKoreanPublicSbizAreaVocabulary([{ ...country, countryCode: 'JP' }, seoul])[1]).not.toHaveProperty('searchAliases')
    expect(reviewedKoreanPublicSbizAreaVocabulary([country, seoul, seoul]).every(node => node.searchAliases === undefined)).toBe(true)
    expect(reviewedKoreanPublicSbizAreaVocabulary([country, { ...seoul, active: false }])).toHaveLength(1)
  })
})
