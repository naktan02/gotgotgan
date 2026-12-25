import type { PublicCatalogCheckpointStore, PublicCatalogChangeRun } from './ports/public-catalog-checkpoints.js'
import type { PublicCatalogStore, PublicCatalogPublisher } from './ports/public-catalog-store.js'
import { PublicCatalogDataError, isPublicCatalogApiWindowInstant } from '../domain/public-catalog.js'
import { processPublicCatalog } from './process-public-catalog.js'

/** The watermark proves processing of this source/partition, including explicit held/rejected outcomes. */
export async function processPublicCatalogChanges(
  input: PublicCatalogChangeRun & Readonly<{ initialize?: boolean }>,
  store: PublicCatalogStore,
  publisher: PublicCatalogPublisher,
  checkpoints: PublicCatalogCheckpointStore,
  concurrency = 4,
) {
  const { run, partitionKey, window } = input
  const from = Date.parse(window.fromInclusive), to = Date.parse(window.toExclusive)
  if (!isPublicCatalogApiWindowInstant(window.fromInclusive) || !isPublicCatalogApiWindowInstant(window.toExclusive) || from >= to || to > Date.parse(run.acquiredAt) ||
      !/^[a-f0-9]{64}$/.test(partitionKey) || run.acquisitionKind !== 'documented-api') {
    throw new PublicCatalogDataError('Invalid completed API change window')
  }
  const before = await checkpoints.read(run.sourceKey, partitionKey)
  if (before === undefined ? !input.initialize :
      from < Date.parse(before.startsAt) || from > Date.parse(before.throughExclusive)) {
    throw new PublicCatalogDataError('Change window requires an explicit initial boundary or overlaps the processed range without a gap')
  }
  await checkpoints.register(input)
  const report = await processPublicCatalog(run, store, publisher, concurrency)
  const progress = await checkpoints.advance({ run, partitionKey, window,
    ...(before === undefined ? {} : { expectedThrough: before.throughExclusive }) })
  return { ...report, changeWindow: window, partitionKey, ...progress,
    checkpointScope: 'processed-source-window; held/rejected are reported separately from search publication' }
}
