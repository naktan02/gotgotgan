import { fingerprint } from '../../application/fingerprint.js'
import type { PublicCatalogRecord, PublicCatalogRow } from '../../domain/public-catalog.js'
import type {
  PublicSbizRegionAreaReference,
  PublicSbizRegionEvidenceFacts,
  PublicSbizRegionEvidenceResult,
  PublicSbizRegionSourceBinding,
} from '../../domain/public-catalog-sbiz-regions.js'

const nativeHeaders = [
  '상가업소번호', '시도코드', '시도명', '시군구코드', '시군구명',
  '행정동코드', '행정동명', '법정동코드', '법정동명',
] as const
type NativeHeader = (typeof nativeHeaders)[number]
type NativeRegionLevel = Readonly<{ code: string; name?: string }>

export type PublicSbizProvinceResolver = (code: unknown, officialName: unknown) =>
  | Readonly<{ outcome: 'accepted'; code: string; officialName: string; areaReference: PublicSbizRegionAreaReference }>
  | Readonly<{ outcome: 'held'; reason: string }>

function validSourceBinding(binding: PublicSbizRegionSourceBinding): boolean {
  return binding.sourceKey === 'kr-sbiz' && binding.family === 'sbiz' &&
    binding.rightsProfileKey === 'korean-public-basic.v1' && binding.acquisitionKind === 'dataset-file' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(binding.runId) &&
    /^[a-f0-9]{64}$/.test(binding.artifactSha256) &&
    binding.artifactRelativePath.endsWith('.csv') && !/[\\:?#\u0000-\u001f\u007f]/.test(binding.artifactRelativePath) &&
    binding.artifactRelativePath.split('/').every(part => part !== '' && part !== '.' && part !== '..') &&
    Number.isSafeInteger(binding.rowNumber) && binding.rowNumber >= 2 &&
    binding.sourceBasisDate === '2026-06-30' &&
    binding.provincePolicyVersion === 'korean-public-sbiz-provinces.v1' &&
    binding.administrativeEffectiveAt === '2026-06-30T15:00:00.000Z' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(binding.acquiredAt) &&
    Number.isFinite(Date.parse(binding.acquiredAt)) && new Date(binding.acquiredAt).toISOString() === binding.acquiredAt
}

/** Caller verifies the complete artifact and its original run before decoding its literal CSV row. */
export function decodePublicSbizRegionEvidence(input: Readonly<{
  row: PublicCatalogRow
  record: PublicCatalogRecord
  sourceBinding: PublicSbizRegionSourceBinding
  resolveProvince: PublicSbizProvinceResolver
}>): PublicSbizRegionEvidenceResult {
  const { row, record, sourceBinding: binding } = input
  if (!validSourceBinding(binding)) return { outcome: 'held', reason: 'invalid-source-binding' }
  if (record.sourceKey !== 'kr-sbiz' || record.attributes.sourceFamily !== 'sbiz' ||
    record.rights.profileKey !== binding.rightsProfileKey ||
    !['https://www.data.go.kr/ugs/selectPortalPolicyView.do', 'https://www.data.go.kr/data/15083033/fileData.do'].includes(record.rights.licenseUrl) ||
    (record.sourceBasisDate !== undefined && record.sourceBasisDate !== binding.sourceBasisDate)) {
    return { outcome: 'held', reason: 'invalid-source-record' }
  }
  const { fingerprint: originalFingerprint, ...originalContent } = record
  if (!/^[a-f0-9]{64}$/.test(originalFingerprint) || fingerprint(originalContent) !== originalFingerprint) {
    return { outcome: 'held', reason: 'source-record-fingerprint-mismatch' }
  }
  const fields: Partial<Record<NativeHeader, string>> = {}
  for (const header of nativeHeaders) {
    if (!Object.hasOwn(row, header)) continue
    const value = row[header]
    if (typeof value !== 'string') return { outcome: 'held', reason: 'invalid-native-region-field' }
    fields[header] = value
  }
  const nativeFields = Object.freeze(fields)
  if (!nativeFields.상가업소번호 || nativeFields.상가업소번호 !== record.externalId) {
    return { outcome: 'held', reason: 'native-source-identity-mismatch' }
  }
  const province = input.resolveProvince(nativeFields.시도코드, nativeFields.시도명)
  if (province.outcome === 'held') return { outcome: 'held', reason: province.reason }
  if (!/^\d{2}$/.test(province.code) || province.code !== nativeFields.시도코드 || province.officialName !== nativeFields.시도명 ||
    province.officialName.trim() === '' ||
    !/^[a-z0-9](?:[a-z0-9._:-]{0,126}[a-z0-9])?$/.test(province.areaReference.key) ||
    !Number.isSafeInteger(province.areaReference.version) || province.areaReference.version < 1) {
    return { outcome: 'held', reason: 'invalid-approved-province-reference' }
  }
  const qualityIssues: string[] = []
  const levels: Partial<Record<'city' | 'administrativeDong' | 'legalDong', NativeRegionLevel>> = {}
  for (const [level, codeHeader, nameHeader, width] of [
    ['city', '시군구코드', '시군구명', 5],
    ['administrativeDong', '행정동코드', '행정동명', 8],
    ['legalDong', '법정동코드', '법정동명', 10],
  ] as const) {
    const code = nativeFields[codeHeader], name = nativeFields[nameHeader]
    if (code === undefined || code === '') {
      if (name !== undefined && name !== '') qualityIssues.push(`${level}-name-without-code`)
      continue
    }
    if (!new RegExp(`^\\d{${width}}$`).test(code)) return { outcome: 'held', reason: `invalid-native-${level}-code` }
    if (!code.startsWith(province.code)) return { outcome: 'held', reason: `native-${level}-province-code-conflict` }
    if (level !== 'city' && levels.city !== undefined && !code.startsWith(levels.city.code)) {
      return { outcome: 'held', reason: `native-${level}-city-code-conflict` }
    }
    if (name === undefined || name === '') qualityIssues.push(`${level}-missing-name`)
    levels[level] = Object.freeze({ code, ...(name === undefined || name === '' ? {} : { name }) })
  }
  const areaReference = Object.freeze({ ...province.areaReference })
  const facts: PublicSbizRegionEvidenceFacts = Object.freeze({
    sourceKey: 'kr-sbiz', externalId: record.externalId, rights: Object.freeze({ ...record.rights }),
    attributes: Object.freeze({ sourceFamily: 'sbiz' }), sourceCatalogRecordFingerprint: originalFingerprint,
    collection: Object.freeze({ runId: binding.runId, artifactSha256: binding.artifactSha256,
      rowNumber: binding.rowNumber,
      acquisitionKind: 'dataset-file', acquiredAt: binding.acquiredAt }),
    sourceRegion: Object.freeze({ schemaVersion: 'public-catalog.sbiz-region-evidence.v1', nativeFields,
      province: Object.freeze({ code: province.code, name: province.officialName }), ...levels, areaReference,
      provincePolicyVersion: binding.provincePolicyVersion, sourceBasisDate: binding.sourceBasisDate,
      administrativeEffectiveAt: binding.administrativeEffectiveAt, qualityIssues: Object.freeze(qualityIssues) }),
  })
  return Object.freeze({ outcome: 'accepted', areaReference, facts, fingerprint: fingerprint(facts) })
}
