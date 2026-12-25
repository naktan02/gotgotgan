export type PublicCatalogFamily = 'sbiz' | 'localdata' | 'standard' | 'tourapi' | 'overture'
export type PublicCatalogRow = Readonly<Record<string, unknown>>
export type PublicCatalogRights = Readonly<{
  profileKey: string
  licenseUrl: string
  attribution?: string
}>
export type PublicCatalogSource = Readonly<{
  sourceKey: string
  family: PublicCatalogFamily
  rights: PublicCatalogRights
  serviceId?: string
  defaultCategory?: string
}>
export type PublicCatalogRecord = Readonly<{
  sourceKey: string
  externalId: string
  name: string
  roadAddress?: string
  jibunAddress?: string
  location?: Readonly<{ latitude: number; longitude: number }>
  category?: Readonly<{ code?: string; label?: string }>
  operationalStatus: 'operating' | 'temporarily-closed' | 'permanently-closed' | 'unknown'
  sourceStatus: Readonly<{
    scope: 'permit' | 'listing' | 'venue'
    state: 'present' | 'deleted' | 'hidden'
    code?: string
    label?: string
    closedOn?: string
  }>
  sourceModifiedAt?: string
  sourceBasisDate?: string
  rights: PublicCatalogRights
  attributes: Readonly<Record<string, string>>
  qualityIssues: readonly string[]
  fingerprint: string
}>
export type PublicCatalogNormalizationResult =
  | Readonly<{ outcome: 'accepted'; record: PublicCatalogRecord }>
  | Readonly<{ outcome: 'rejected'; reason: string; fingerprint: string }>
export type PublicCatalogWindow = Readonly<{
  fromInclusive: string
  toExclusive: string
}>
export type PublicCatalogFileReceipt = Readonly<{
  path: string
  sourceUrl?: string
  sha256: string
  bytes: number
  acquiredAt: string
  etag?: string
  lastModified?: string
}>
export class PublicCatalogDataError extends Error {
  override readonly name = 'PublicCatalogDataError'
}

/** API contracts and pg Date decoding use seconds; never silently truncate finer precision. */
export function isPublicCatalogApiWindowInstant(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.0+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value)) && Date.parse(value) % 1_000 === 0
}
