import { randomUUID } from 'node:crypto'

import { runJobs } from '../../platform/jobs/run-jobs.js'
import { openWorkerResources } from './database.js'

import {
  createProviderPlaceDetailWorker,
  PostgresIngestionStore,
  PostgresProviderPlaceDetails,
  type IngestionStore,
  type ProviderPlaceDetailJobStore,
} from '../../modules/ingestion/index.js'
import {
  GooglePlaceIdVerifier,
  OfficialProviderHttpClient,
  type ProviderJsonRequester,
  NaverTraceForgePlaceDetailSource,
  TraceForgeRunnerClient,
  type ForgeRecipeClient,
} from '../../modules/providers/index.js'
import type { ProviderDetailConfig } from './config.js'

export type { ProviderDetailConfig } from './config.js'

type ProviderDetailResources = Readonly<{
  ingestionStore: IngestionStore
  store: ProviderPlaceDetailJobStore
  close(): Promise<void>
}>

type RuntimeDependencies = Readonly<{
  createClient?: (config: ProviderDetailConfig) => Promise<ForgeRecipeClient & { close(): Promise<void> }>
  googleHttp?: ProviderJsonRequester
  createResources?: (config: ProviderDetailConfig) => Promise<ProviderDetailResources>
  now?: () => Date
  workerId?: string
}>

async function createProductionResources(
  config: ProviderDetailConfig,
): Promise<ProviderDetailResources> {
  return openWorkerResources(config.database, (pool) => {
    return {
      ingestionStore: new PostgresIngestionStore(pool),
      store: new PostgresProviderPlaceDetails(pool, config.google !== undefined),
    }
  })
}

async function createProductionClient(
  config: Extract<ProviderDetailConfig, { traceforge: object }>,
): Promise<TraceForgeRunnerClient> {
  return new TraceForgeRunnerClient({
    packFiles: [config.traceforge.naverPackFile],
    profilePrefix: 'naver-anonymous-',
    profileRoot: config.traceforge.profileRoot,
    runnerFile: config.traceforge.runnerFile,
  })
}

export async function runProviderPlaceDetails(
  config: ProviderDetailConfig,
  input: Readonly<{ continuous: boolean; signal?: AbortSignal }>,
  dependencies: RuntimeDependencies = {},
) {
  const resources = await (dependencies.createResources?.(config) ?? createProductionResources(config))
  let client: (ForgeRecipeClient & { close(): Promise<void> }) | undefined
  try {
    if (input.signal?.aborted) return { processed: 0, scheduled: 0, stopped: 'aborted' as const }
    let source: NaverTraceForgePlaceDetailSource | GooglePlaceIdVerifier
    if (config.google) {
      source = new GooglePlaceIdVerifier(config.google, dependencies.googleHttp ?? new OfficialProviderHttpClient())
    } else {
      client = await (dependencies.createClient?.(config) ?? createProductionClient(config))
      source = new NaverTraceForgePlaceDetailSource({
        client, packId: 'naver', packVersion: config.traceforge.naverPackVersion,
        parserVersion: 'naver-place-detail-dom.v1', recipeId: 'map-place-detail-dom',
        ...(dependencies.now ? { now: dependencies.now } : {}),
      })
    }
    const worker = createProviderPlaceDetailWorker({
      workerId: dependencies.workerId ?? `place-provider-detail:${randomUUID()}`,
      store: resources.store,
      ingestionStore: resources.ingestionStore,
      sources: [source],
      now: dependencies.now ?? (() => new Date()),
      leaseMilliseconds: config.leaseMilliseconds,
      maximumAttempts: config.maximumAttempts,
      retryBaseMilliseconds: config.retryBaseMilliseconds,
    })
    let scheduled = 0
    const scheduleStale = async () => {
      const scheduledAt = (dependencies.now ?? (() => new Date()))()
      scheduled += await resources.store.scheduleStale({
        providerKeys: [source.providerKey],
        staleBefore: new Date(
          scheduledAt.getTime() - config.freshnessMilliseconds,
        ).toISOString(),
        scheduledAt: scheduledAt.toISOString(),
        limit: config.refreshBatchSize,
      })
    }
    if (!input.signal?.aborted) await scheduleStale()
    const result = await runJobs(config, input, (signal) => worker.runOne(signal), scheduleStale)
    return { ...result, scheduled }
  } finally {
    const failures: unknown[] = []
    if (client !== undefined) {
      try {
        await client.close()
      } catch (error) {
        failures.push(error)
      }
    }
    try {
      await resources.close()
    } catch (error) {
      failures.push(error)
    }
    if (failures.length > 0) throw new AggregateError(failures, 'Provider detail runtime cleanup failed')
  }
}
