import { randomUUID } from 'node:crypto'

import { runJobs } from '../../platform/jobs/run-jobs.js'
import { openWorkerResources } from './database.js'

import {
  createImportedPlaceFulfillmentWorker,
  PostgresImportedPlaceFulfillment,
  PostgresIngestionStore,
  type CanonicalPlaceMaterializationPort,
  type ImportedPlaceFulfillmentStore,
  type ImportedPlaceLibraryPort,
  type IngestionStore,
} from '../../modules/ingestion/index.js'
import { PostgresLibraryStore, saveImportedPlace } from '../../modules/library/index.js'
import {
  applyCanonicalResolution,
  PostgresCanonicalResolutionStore,
} from '../../modules/places/index.js'
import type { ImportMaterializationConfig } from './config.js'

export type { ImportMaterializationConfig } from './config.js'

type MaterializationResources = Readonly<{
  store: ImportedPlaceFulfillmentStore
  ingestionStore: IngestionStore
  canonical: CanonicalPlaceMaterializationPort
  library: ImportedPlaceLibraryPort
  close: () => Promise<void>
}>

type RuntimeDependencies = Readonly<{
  now?: () => Date
  workerId?: string
  createResources?: (config: ImportMaterializationConfig) => Promise<MaterializationResources>
}>

async function createProductionResources(
  config: ImportMaterializationConfig,
): Promise<MaterializationResources> {
  return openWorkerResources(config.database, (pool) => {
    const canonicalStore = new PostgresCanonicalResolutionStore(pool)
    const libraryStore = new PostgresLibraryStore(pool)
    return {
      store: new PostgresImportedPlaceFulfillment(pool),
      ingestionStore: new PostgresIngestionStore(pool),
      canonical: {
        resolveProviderIdentity: (identity) => canonicalStore.resolveProviderIdentity(identity),
        apply: (attempt) => applyCanonicalResolution({ ...attempt, store: canonicalStore }),
      },
      library: {
        saveImportedPlace: (input) => saveImportedPlace({ ...input, store: libraryStore }),
      },
    }
  })
}

export async function runImportMaterialization(
  config: ImportMaterializationConfig,
  input: Readonly<{ continuous: boolean; signal?: AbortSignal }>,
  dependencies: RuntimeDependencies = {},
) {
  const resources = await (
    dependencies.createResources?.(config) ?? createProductionResources(config)
  )
  try {
    const worker = createImportedPlaceFulfillmentWorker({
      workerId: dependencies.workerId ?? `place-import-materialization:${randomUUID()}`,
      store: resources.store,
      ingestionStore: resources.ingestionStore,
      canonical: resources.canonical,
      library: resources.library,
      now: dependencies.now ?? (() => new Date()),
      leaseMilliseconds: config.leaseMilliseconds,
    })
    return await runJobs(config, input, () => worker.runOne())
  } finally {
    await resources.close()
  }
}
