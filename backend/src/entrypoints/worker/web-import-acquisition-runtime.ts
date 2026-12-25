import { runJobs } from '../../platform/jobs/run-jobs.js'
import { openWorkerResources } from './database.js'

import { EncryptedFileCaptureArtifactStore } from '../../modules/ingestion/index.js'
import {
  NaverSharedListSource,
  PinnedNaverHttpsClient,
} from '../../modules/providers/index.js'
import {
  createWebImportAcquisitionWorker,
  PostgresWebImportAcquisitions,
  type SharedLinkImportSource,
  type WebImportAcquisitionStore,
  type WebImportArtifactStore,
} from '../../modules/transfers/index.js'
import type { WebImportAcquisitionConfig } from './config.js'

export type { WebImportAcquisitionConfig } from './config.js'

type Resources = Readonly<{
  store: WebImportAcquisitionStore
  artifacts: WebImportArtifactStore
  source: SharedLinkImportSource
  close: () => Promise<void>
}>

type Dependencies = Readonly<{
  now?: () => Date
  createResources?: (config: WebImportAcquisitionConfig, now: () => Date) => Promise<Resources>
}>

async function createProductionResources(
  config: WebImportAcquisitionConfig,
  now: () => Date,
): Promise<Resources> {
  return openWorkerResources(config.database, (pool) => {
    return {
      store: new PostgresWebImportAcquisitions(pool, now),
      artifacts: new EncryptedFileCaptureArtifactStore({ ...config.artifacts, now }),
      source: new NaverSharedListSource(new PinnedNaverHttpsClient()),
    }
  })
}

export async function runWebImportAcquisitions(
  config: WebImportAcquisitionConfig,
  input: Readonly<{ continuous: boolean; signal?: AbortSignal }>,
  dependencies: Dependencies = {},
) {
  const now = dependencies.now ?? (() => new Date())
  const resources = await (
    dependencies.createResources?.(config, now) ?? createProductionResources(config, now)
  )
  try {
    const worker = createWebImportAcquisitionWorker({
      workerId: config.workerId,
      leaseMilliseconds: config.leaseMilliseconds,
      store: resources.store,
      artifacts: resources.artifacts,
      source: resources.source,
      now,
    })
    return await runJobs(config, input, (signal) => worker.runOne(signal))
  } finally {
    await resources.close()
  }
}
