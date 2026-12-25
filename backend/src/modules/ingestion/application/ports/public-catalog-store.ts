import type { PublicCatalogNormalizationResult, PublicCatalogRecord } from '../../domain/public-catalog.js'

export type PublicCatalogRun = Readonly<{
  id: string
  sourceKey: string
  artifactSha256: string
  parserVersion: string
  sourceBasisDate?: string
  acquisitionKind?: 'dataset-file' | 'documented-api'
  acquiredAt: string
  staged: boolean
}>
export type PublicCatalogStagedRow = Readonly<{ rowNumber: number; result: PublicCatalogNormalizationResult }>
export type PublicCatalogPendingRow = Readonly<{ rowNumber: number; record: PublicCatalogRecord }>
export type PublicCatalogPublicationResult = Readonly<{
  outcome: 'published' | 'unchanged' | 'held'
  placeId?: string
  reason?: string
}>
export interface PublicCatalogStore {
  openRun(input: Omit<PublicCatalogRun, 'staged'>): Promise<PublicCatalogRun>
  stage(runId: string, rows: readonly PublicCatalogStagedRow[]): Promise<void>
  finishStaging(runId: string, expectedRows: number): Promise<void>
  pending(runId: string, limit: number): Promise<readonly PublicCatalogPendingRow[]>
  previous(sourceKey: string, externalId: string): Promise<Readonly<{ record: PublicCatalogRecord; placeId: string; sourceBasisDate?: string }> | undefined>
  hasPublishedSourceBefore(run: PublicCatalogRun): Promise<boolean>
  recordOutcome(runId: string, rowNumber: number, result: PublicCatalogPublicationResult): Promise<void>
  finish(runId: string): Promise<void>
  report(runId: string): Promise<Readonly<Record<string, unknown>>>
}
export interface PublicCatalogPublisher {
  isCurrentIdentity(record: PublicCatalogRecord, previousPlaceId: string): Promise<boolean>
  publish(record: PublicCatalogRecord, run: PublicCatalogRun): Promise<PublicCatalogPublicationResult>
}
