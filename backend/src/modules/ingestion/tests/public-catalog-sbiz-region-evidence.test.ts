import { describe, expect, it } from 'vitest'
import {
  decodePublicSbizRegionEvidence,
  normalizePublicCatalogRow,
  type PublicCatalogRecord,
  type PublicCatalogRow,
  type PublicCatalogSource,
  type PublicSbizProvinceResolver,
  type PublicSbizRegionSourceBinding,
} from '../adapters/public-catalog/index.js'

const source: PublicCatalogSource = { sourceKey: 'kr-sbiz', family: 'sbiz',
  rights: { profileKey: 'korean-public-basic.v1', licenseUrl: 'https://www.data.go.kr/ugs/selectPortalPolicyView.do', attribution: '공공데이터포털 15083033' } }
const binding: PublicSbizRegionSourceBinding = {
  sourceKey: 'kr-sbiz', family: 'sbiz', rightsProfileKey: 'korean-public-basic.v1', acquisitionKind: 'dataset-file',
  runId: '37ffbf55-59a6-5a42-83b0-6c5a5a76007f', artifactSha256: 'a'.repeat(64),
  artifactRelativePath: 'extracted/소상공인시장진흥공단_상가(상권)정보_서울_202606.csv', rowNumber: 2,
  sourceBasisDate: '2026-06-30', acquiredAt: '2026-10-01T19:00:16.543Z',
  provincePolicyVersion: 'korean-public-sbiz-provinces.v1', administrativeEffectiveAt: '2026-06-30T15:00:00.000Z',
}
const row = Object.freeze({ 상가업소번호: 'MA010120220805000001', 상호명: '가게', 도로명주소: '서울특별시 종로구 종로 1',
  시도코드: '11', 시도명: '서울특별시', 시군구코드: '11110', 시군구명: '종로구',
  행정동코드: '11110530', 행정동명: '사직동', 법정동코드: '1111011500', 법정동명: '사직동', 위도: '37.57', 경도: '126.98' })
const resolveProvince: PublicSbizProvinceResolver = (code, officialName) => {
  if (typeof code !== 'string' || code === '') return { outcome: 'held', reason: 'missing-province-code' }
  if (typeof officialName !== 'string' || officialName === '') return { outcome: 'held', reason: 'missing-province-name' }
  const names: Record<string, string> = { '11': '서울특별시', '12': '전남광주통합특별시' }
  if (!names[code]) return { outcome: 'held', reason: 'unknown-province-code' }
  if (names[code] !== officialName) return { outcome: 'held', reason: 'province-code-name-mismatch' }
  return { outcome: 'accepted', code, officialName, areaReference: { key: `kr-public-sbiz:adm1:${code}`, version: 1 } }
}
function original(value: PublicCatalogRow = row, selected: PublicCatalogSource = source): PublicCatalogRecord {
  const result = normalizePublicCatalogRow(value, selected)
  if (result.outcome !== 'accepted') throw new Error('Expected an accepted original Sbiz record')
  return result.record
}
function decode(value: PublicCatalogRow = row, record = original(value), sourceBinding = binding, resolver = resolveProvince) {
  return decodePublicSbizRegionEvidence({ row: value, record, sourceBinding, resolveProvince: resolver })
}
function accepted(value: PublicCatalogRow = row, sourceBinding = binding) {
  const result = decode(value, original(value), sourceBinding)
  if (result.outcome !== 'accepted') throw new Error(`Region evidence held: ${result.reason}`)
  return result
}

describe('native Sbiz province evidence', () => {
  it('preserves literal region values and binds a new fact without changing the original normalization', () => {
    const record = original(), before = JSON.stringify(record)
    Object.freeze(record)
    const result = decode(row, record)
    expect(result.outcome).toBe('accepted')
    if (result.outcome !== 'accepted') return
    expect(result.areaReference).toEqual({ key: 'kr-public-sbiz:adm1:11', version: 1 })
    expect(result.facts).toMatchObject({ sourceKey: 'kr-sbiz', externalId: row.상가업소번호, rights: source.rights,
      attributes: { sourceFamily: 'sbiz' }, sourceCatalogRecordFingerprint: record.fingerprint,
      collection: { runId: binding.runId, artifactSha256: binding.artifactSha256, rowNumber: 2, acquisitionKind: 'dataset-file', acquiredAt: binding.acquiredAt },
      sourceRegion: { nativeFields: { 상가업소번호: row.상가업소번호, 시도코드: '11', 시도명: '서울특별시',
        시군구코드: '11110', 시군구명: '종로구', 행정동코드: '11110530',
        행정동명: '사직동', 법정동코드: '1111011500', 법정동명: '사직동' },
        city: { code: '11110', name: '종로구' }, administrativeDong: { code: '11110530', name: '사직동' },
        legalDong: { code: '1111011500', name: '사직동' }, qualityIssues: [] } })
    expect(Object.keys(result.facts.sourceRegion.nativeFields)).toHaveLength(9)
    expect(JSON.stringify(record)).toBe(before)
    const { 시도코드: _p, 시도명: _n, 시군구코드: _c, 시군구명: _cn, ...unrelated } = row
    expect(original(unrelated).fingerprint).toBe(record.fingerprint)
    expect(result.facts.sourceRegion).not.toHaveProperty('location')
    expect(result.facts.sourceRegion).not.toHaveProperty('operationalStatus')
  })

  it('keeps observation acquisition, source basis and administrative effective date distinct', () => {
    const result = accepted()
    expect(result.facts.collection.acquiredAt).toBe('2026-10-01T19:00:16.543Z')
    expect(result.facts.sourceRegion.sourceBasisDate).toBe('2026-06-30')
    expect(result.facts.sourceRegion.administrativeEffectiveAt).toBe('2026-06-30T15:00:00.000Z')
    expect(result.facts.sourceRegion.provincePolicyVersion).toBe('korean-public-sbiz-provinces.v1')
  })

  it('uses the new literal province 12 pair and holds its former province names', () => {
    const provinceOnly = { 상가업소번호: row.상가업소번호, 상호명: '시설', 시도코드: '12', 시도명: '전남광주통합특별시' }
    expect(accepted(provinceOnly).areaReference.key).toBe('kr-public-sbiz:adm1:12')
    for (const formerName of ['광주광역시', '전라남도']) {
      expect(decode({ ...provinceOnly, 시도명: formerName })).toEqual({ outcome: 'held', reason: 'province-code-name-mismatch' })
    }
    expect(decode({ ...provinceOnly, 시도코드: '29' })).toEqual({ outcome: 'held', reason: 'unknown-province-code' })
  })

  it('assigns a valid province without manufacturing absent lower codes or names', () => {
    const provinceOnly = { 상가업소번호: row.상가업소번호, 상호명: '시설', 시도코드: '11', 시도명: '서울특별시' }
    const result = accepted(provinceOnly)
    expect(result.facts.sourceRegion.nativeFields).toEqual({ 상가업소번호: row.상가업소번호, 시도코드: '11', 시도명: '서울특별시' })
    expect(result.facts.sourceRegion.city).toBeUndefined()
    expect(result.facts.sourceRegion.administrativeDong).toBeUndefined()
    expect(result.facts.sourceRegion.legalDong).toBeUndefined()
  })

  it('preserves code-only administrative evidence and name-only lower fields without inferring a unit', () => {
    const result = accepted({ ...row, 행정동명: '', 법정동코드: '' })
    expect(result.facts.sourceRegion.nativeFields.행정동명).toBe('')
    expect(result.facts.sourceRegion.nativeFields.법정동코드).toBe('')
    expect(result.facts.sourceRegion.administrativeDong).toEqual({ code: '11110530' })
    expect(result.facts.sourceRegion.legalDong).toBeUndefined()
    expect(result.facts.sourceRegion.qualityIssues).toEqual(['administrativeDong-missing-name', 'legalDong-name-without-code'])
  })

  it.each([
    [{ 시군구코드: '21110' }, 'native-city-province-code-conflict'],
    [{ 행정동코드: '11200530' }, 'native-administrativeDong-city-code-conflict'],
    [{ 법정동코드: '1120011500' }, 'native-legalDong-city-code-conflict'],
    [{ 행정동코드: '21110530' }, 'native-administrativeDong-province-code-conflict'],
    [{ 법정동코드: '2111011500' }, 'native-legalDong-province-code-conflict'],
    [{ 시군구코드: '111100' }, 'invalid-native-city-code'],
    [{ 행정동코드: '1111053000' }, 'invalid-native-administrativeDong-code'],
    [{ 법정동코드: '11110115' }, 'invalid-native-legalDong-code'],
  ])('holds conflicting or conflated code levels: %j', (change, reason) => {
    expect(decode({ ...row, ...change })).toEqual({ outcome: 'held', reason })
  })

  it('does not infer missing native province values from addresses, ID prefixes, point or API aliases', () => {
    const value = { ...row, 시도코드: '', 시도명: '', ctprvnCd: '11', ctprvnNm: '서울특별시' }
    expect(decode(value)).toEqual({ outcome: 'held', reason: 'missing-province-code' })
    const { 시도코드: _c, 시도명: _n, 상가업소번호: _id, ...onlyAliases } = row
    expect(decode({ ...onlyAliases, bizesId: row.상가업소번호, ctprvnCd: '11', ctprvnNm: '서울특별시' }))
      .toEqual({ outcome: 'held', reason: 'native-source-identity-mismatch' })
  })

  it('requires the literal native identity to match the original accepted record', () => {
    expect(decode(row, original({ ...row, 상가업소번호: 'MA010120220805000002' })))
      .toEqual({ outcome: 'held', reason: 'native-source-identity-mismatch' })
    expect(decode({ ...row, 상가업소번호: ` ${row.상가업소번호}` }))
      .toEqual({ outcome: 'held', reason: 'native-source-identity-mismatch' })
  })

  it('rejects a tampered original accepted record independently of native region decoding', () => {
    const record = original()
    expect(decode(row, { ...record, name: '새 이름' })).toEqual({ outcome: 'held', reason: 'source-record-fingerprint-mismatch' })
  })

  it.each([
    { sourceKey: 'kr-tourapi' }, { family: 'standard' as const }, { rightsProfileKey: 'wikidata-cc0.v1' },
    { acquisitionKind: 'documented-api' as const }, { artifactSha256: 'A'.repeat(64) }, { runId: 'not-a-run' },
    { rowNumber: 1 }, { rowNumber: 2.5 }, { artifactRelativePath: '../source.csv' },
    { artifactRelativePath: 'C:\\capture\\source.csv' }, { artifactRelativePath: '/source.csv' },
    { sourceBasisDate: '2026-07-01' }, { provincePolicyVersion: 'unreviewed.v2' },
    { administrativeEffectiveAt: '2026-06-30T00:00:00.000Z' }, { acquiredAt: '2026-02-30T00:00:00.000Z' },
  ])('holds a wrong source, rights or artifact/run/row binding: %j', change => {
    expect(decode(row, original(), { ...binding, ...change })).toEqual({ outcome: 'held', reason: 'invalid-source-binding' })
  })

  it('rejects a wrong source family or license in the accepted record', () => {
    const nonSbiz = original(row, { ...source, sourceKey: 'kr-other' })
    expect(decode(row, nonSbiz)).toEqual({ outcome: 'held', reason: 'invalid-source-record' })
    const wrongFamily = { ...original(), attributes: { sourceFamily: 'standard' } }
    expect(decode(row, wrongFamily)).toEqual({ outcome: 'held', reason: 'invalid-source-record' })
    for (const rights of [
      { ...source.rights, profileKey: 'korean-public-review-required.v1' },
      { ...source.rights, licenseUrl: 'https://example.com/unreviewed' },
    ]) expect(decode(row, original(row, { ...source, rights }))).toEqual({ outcome: 'held', reason: 'invalid-source-record' })
  })

  it('rejects numeric native code coercion and an inconsistent injected approved reference', () => {
    expect(decode({ ...row, 시도코드: 11 })).toEqual({ outcome: 'held', reason: 'invalid-native-region-field' })
    const wrongReference: PublicSbizProvinceResolver = () => ({ outcome: 'accepted', code: '12', officialName: '전남광주통합특별시',
      areaReference: { key: 'kr-public-sbiz:adm1:12', version: 1 } })
    expect(decode(row, original(), binding, wrongReference)).toEqual({ outcome: 'held', reason: 'invalid-approved-province-reference' })
  })

  it('is stable across object order and private storage paths while binding source bytes, run and CSV row', () => {
    const first = accepted(), reordered = Object.fromEntries(Object.entries(row).reverse())
    expect(accepted(reordered).fingerprint).toBe(first.fingerprint)
    const moved = accepted(row, { ...binding, artifactRelativePath: 'different-private-folder/source.csv' })
    expect(moved.fingerprint).toBe(first.fingerprint)
    expect(JSON.stringify(first.facts)).not.toContain(binding.artifactRelativePath)
    for (const change of [{ artifactSha256: 'b'.repeat(64) }, { rowNumber: 3 },
      { runId: '47ffbf55-59a6-5a42-83b0-6c5a5a76007f' }]) {
      expect(accepted(row, { ...binding, ...change }).fingerprint).not.toBe(first.fingerprint)
    }
    expect(Object.isFrozen(first.facts)).toBe(true)
    expect(Object.isFrozen(first.facts.sourceRegion.nativeFields)).toBe(true)
    expect(Object.isFrozen(first.facts.sourceRegion.province)).toBe(true)
    expect(Object.isFrozen(first.facts.sourceRegion.qualityIssues)).toBe(true)
  })
})
