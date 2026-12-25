import type { PublicCatalogRun } from './public-catalog-store.js'
import type { PublicCatalogWindow } from '../../domain/public-catalog.js'

export type PublicCatalogCheckpoint = Readonly<{
  startsAt: string
  throughExclusive: string
  runId: string
}>
export type PublicCatalogChangeRun = Readonly<{
  run: PublicCatalogRun
  partitionKey: string
  window: PublicCatalogWindow
}>
export interface PublicCatalogCheckpointStore {
  read(sourceKey: string, partitionKey: string): Promise<PublicCatalogCheckpoint | undefined>
  register(input: PublicCatalogChangeRun): Promise<void>
  advance(input: PublicCatalogChangeRun & Readonly<{ expectedThrough?: string }>): Promise<Readonly<{
    outcome: 'advanced' | 'already-covered'
    checkpoint: PublicCatalogCheckpoint
  }>>
}
