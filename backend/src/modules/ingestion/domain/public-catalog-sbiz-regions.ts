import type { AcquisitionKind } from './model.js'
import type { PublicCatalogFamily, PublicCatalogRights } from './public-catalog.js'

export type PublicSbizRegionAreaReference = Readonly<{ key: string; version: number }>
type NativeRegionLevel = Readonly<{ code: string; name?: string }>
type NativeHeader = '상가업소번호' | '시도코드' | '시도명' | '시군구코드' | '시군구명' |
  '행정동코드' | '행정동명' | '법정동코드' | '법정동명'

export type PublicSbizRegionSourceBinding = Readonly<{
  sourceKey: string
  family: PublicCatalogFamily
  rightsProfileKey: string
  acquisitionKind: AcquisitionKind
  runId: string
  artifactSha256: string
  artifactRelativePath: string
  rowNumber: number
  sourceBasisDate: string
  acquiredAt: string
  provincePolicyVersion: string
  administrativeEffectiveAt: string
}>

export type PublicSbizRegionEvidenceFacts = Readonly<{
  sourceKey: 'kr-sbiz'
  externalId: string
  rights: PublicCatalogRights
  attributes: Readonly<{ sourceFamily: 'sbiz' }>
  sourceCatalogRecordFingerprint: string
  collection: Readonly<{
    runId: string
    artifactSha256: string
    rowNumber: number
    acquisitionKind: 'dataset-file'
    acquiredAt: string
  }>
  sourceRegion: Readonly<{
    schemaVersion: 'public-catalog.sbiz-region-evidence.v1'
    nativeFields: Readonly<Partial<Record<NativeHeader, string>>>
    province: NativeRegionLevel
    city?: NativeRegionLevel
    administrativeDong?: NativeRegionLevel
    legalDong?: NativeRegionLevel
    areaReference: PublicSbizRegionAreaReference
    provincePolicyVersion: string
    sourceBasisDate: string
    administrativeEffectiveAt: string
    qualityIssues: readonly string[]
  }>
}>

export type PublicSbizRegionEvidence = Readonly<{
  areaReference: PublicSbizRegionAreaReference
  facts: PublicSbizRegionEvidenceFacts
  fingerprint: string
}>

export type PublicSbizRegionEvidenceResult =
  | (PublicSbizRegionEvidence & Readonly<{ outcome: 'accepted' }>)
  | Readonly<{ outcome: 'held'; reason: string }>
