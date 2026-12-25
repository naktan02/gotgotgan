import { createHash } from 'node:crypto'
import type { AreaNode, AreaNodeVersion } from '../../domain/model.js'

// Reviewed source release uses the 2026-07-01 administration even though its basis is 2026-06-30.
export const koreanPublicSbizProvincePolicy = Object.freeze({
  version: 'korean-public-sbiz-provinces.v1', sourceKey: 'kr-sbiz', sourceBasisDate: '2026-06-30',
  administrativeEffectiveAt: '2026-06-30T15:00:00.000Z',
  countryKey: 'kr-public-sbiz:country',
  sourceZipSha256: '57aa361544108ff4fc73334f87d2ced61e41fe8638dd70bcd842930f865d2386',
  sourceCsvManifestSha256: '8d15f53c187c6aa356e298e6e6a03480480d400d8bf1bee1521925433bfc2dc1',
  scopeAssessmentSha256: '1ba2d5c53d5d16981f50400a5c48eb9242da975cd8befe5f4cba0975e86dfb78',
  officialProvinceNamesSha256: 'ff939285d4ecf03ba101c851bd6f5ef89bdd88d090f1221831966e9324b886b8',
  officialMergerCodeMapSha256: '9105e99fe9de1f163c03e61033f84047a9dbd1d92815009a2957ba47110681b5',
})

// Product search abbreviations are explicit. Former Gwangju/Jeonnam are not aliases of the combined area.
const definitions = [
  ['11', '서울특별시', '서울'], ['12', '전남광주통합특별시', '전남광주'],
  ['26', '부산광역시', '부산'], ['27', '대구광역시', '대구'], ['28', '인천광역시', '인천'],
  ['30', '대전광역시', '대전'], ['31', '울산광역시', '울산'], ['36', '세종특별자치시', '세종'],
  ['41', '경기도', '경기'], ['43', '충청북도', '충북'], ['44', '충청남도', '충남'],
  ['47', '경상북도', '경북'], ['48', '경상남도', '경남'], ['50', '제주특별자치도', '제주'],
  ['51', '강원특별자치도', '강원'], ['52', '전북특별자치도', '전북'],
] as const

export const koreanPublicSbizProvinceDefinitions = Object.freeze(definitions.map(([code, officialName, alias]) =>
  Object.freeze({ code, officialName, key: `kr-public-sbiz:adm1:${code}`, version: 1,
    searchAliases: Object.freeze([alias]) })))

function areaNode(key: string, name: string, country: boolean): AreaNodeVersion {
  const content = {
    key, version: 1, parentKey: country ? null : koreanPublicSbizProvincePolicy.countryKey,
    countryCode: 'KR', kind: country ? 'country' as const : 'administrative-area' as const,
    names: Object.freeze([Object.freeze({ languageTag: 'ko', name })]), defaultLanguageTag: 'ko',
    active: true, effectiveAt: koreanPublicSbizProvincePolicy.administrativeEffectiveAt,
  }
  return Object.freeze({ ...content,
    fingerprint: createHash('sha256').update(JSON.stringify({ policy: koreanPublicSbizProvincePolicy, content })).digest('hex') })
}

/** Seed country first; publishing remains an explicit operation owned by the caller. */
export const koreanPublicSbizAreaNodes: readonly AreaNodeVersion[] = Object.freeze([
  areaNode(koreanPublicSbizProvincePolicy.countryKey, '대한민국', true),
  ...koreanPublicSbizProvinceDefinitions.map(definition => areaNode(definition.key, definition.officialName, false)),
])

export type KoreanPublicSbizProvinceResolution =
  | Readonly<{ outcome: 'accepted'; code: string; officialName: string; areaReference: Readonly<{ key: string; version: number }> }>
  | Readonly<{ outcome: 'held'; reason: 'missing-province-code' | 'missing-province-name' | 'unknown-province-code' | 'province-code-name-mismatch' }>

/** Only literal native code/name pairs establish a province; no address, ID prefix or point inference. */
export function resolveKoreanPublicSbizProvince(code: unknown, officialName: unknown): KoreanPublicSbizProvinceResolution {
  if (typeof code !== 'string' || code === '') return { outcome: 'held', reason: 'missing-province-code' }
  if (typeof officialName !== 'string' || officialName === '') return { outcome: 'held', reason: 'missing-province-name' }
  const definition = koreanPublicSbizProvinceDefinitions.find(item => item.code === code)
  if (definition === undefined) return { outcome: 'held', reason: 'unknown-province-code' }
  if (definition.officialName !== officialName) return { outcome: 'held', reason: 'province-code-name-mismatch' }
  return { outcome: 'accepted', code, officialName, areaReference: { key: definition.key, version: definition.version } }
}

type AreaSearchVocabulary = AreaNode & Readonly<{ searchAliases?: readonly string[] }>

function matchesReviewedVersion(node: AreaNodeVersion, expected: AreaNodeVersion): boolean {
  return node.key === expected.key && node.version === expected.version && node.parentKey === expected.parentKey &&
    node.countryCode === expected.countryCode && node.kind === expected.kind && node.active === true &&
    node.defaultLanguageTag === expected.defaultLanguageTag && node.effectiveAt === expected.effectiveAt &&
    node.fingerprint === expected.fingerprint && node.names.length === expected.names.length &&
    node.names.every((name, index) => name.languageTag === expected.names[index]!.languageTag && name.name === expected.names[index]!.name)
}

/** Alias metadata belongs only to this reviewed catalog version; actual localized names remain untouched. */
export function reviewedKoreanPublicSbizAreaVocabulary(nodes: readonly AreaNodeVersion[]): readonly AreaSearchVocabulary[] {
  const byKey = new Map<string, AreaNodeVersion[]>()
  for (const node of nodes) byKey.set(node.key, [...(byKey.get(node.key) ?? []), node])
  const country = byKey.get(koreanPublicSbizProvincePolicy.countryKey)
  const countryMatches = country?.length === 1 && matchesReviewedVersion(country[0]!, koreanPublicSbizAreaNodes[0]!)
  return nodes.filter(node => node.active).map(node => {
    const value: AreaNode = { key: node.key, version: node.version, parentKey: node.parentKey, countryCode: node.countryCode,
      kind: node.kind, names: node.names, defaultLanguageTag: node.defaultLanguageTag }
    const definition = koreanPublicSbizProvinceDefinitions.find(item => item.key === node.key)
    const expected = koreanPublicSbizAreaNodes.find(item => item.key === node.key)
    return countryMatches && definition && expected && byKey.get(node.key)?.length === 1 && matchesReviewedVersion(node, expected)
      ? { ...value, searchAliases: definition.searchAliases } : value
  })
}
