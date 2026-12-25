import type { PublicCatalogNormalizationResult } from '../domain/public-catalog.js'
import type { PublicCatalogPublisher, PublicCatalogRun, PublicCatalogStagedRow, PublicCatalogStore } from './ports/public-catalog-store.js'

export async function stagePublicCatalog(
  run: PublicCatalogRun,
  input: AsyncIterable<Readonly<{ rowNumber: number; result: PublicCatalogNormalizationResult }>>,
  store: PublicCatalogStore,
  verifyArtifact?: () => Promise<void>,
  allowEmptyChanges = false,
): Promise<number> {
  let count = 0
  let previousRow = 0
  let batch: PublicCatalogStagedRow[] = []
  for await (const row of input) {
    if (!Number.isSafeInteger(row.rowNumber) || row.rowNumber <= previousRow) throw new Error('Public source rows are unordered')
    previousRow = row.rowNumber
    count += 1
    batch.push(row)
    if (batch.length === 1_000) {
      await store.stage(run.id, batch)
      batch = []
    }
  }
  if (batch.length) await store.stage(run.id, batch)
  if (count === 0 && !allowEmptyChanges) throw new Error('Empty public source is not a complete snapshot')
  await verifyArtifact?.()
  await store.finishStaging(run.id, count)
  return count
}

function sourceEvidenceTime(value: string): number {
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+09:00` : value)
}

export async function processPublicCatalog(
  run: PublicCatalogRun,
  store: PublicCatalogStore,
  publisher: PublicCatalogPublisher,
  concurrency = 4,
): Promise<Readonly<Record<string, unknown>>> {
  if (!run.staged) throw new Error('Publish requires a fully staged dataset')
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error('Invalid public collection concurrency')
  const hasPublishedSourceBefore = await store.hasPublishedSourceBefore(run)
  for (;;) {
    const rows = await store.pending(run.id, 100)
    if (rows.length === 0) break
    let next = 0
    // Wait for every in-flight row before reporting failure; completed rows remain resumable.
    const results = await Promise.allSettled(Array.from({ length: concurrency }, async () => {
      for (;;) {
        const row = rows[next++]
        if (!row) return
        try {
          const previous = await store.previous(row.record.sourceKey, row.record.externalId)
          if (!previous && hasPublishedSourceBefore && row.record.qualityIssues.includes('derived-source-identity')) {
            await store.recordOutcome(run.id, row.rowNumber, {outcome:'held',reason:'derived-identity-requires-resolution'})
            continue
          }
          const sourceDate = row.record.sourceModifiedAt ?? row.record.sourceBasisDate ?? run.sourceBasisDate
          const previousDate = previous?.record.sourceModifiedAt ?? previous?.record.sourceBasisDate ?? previous?.sourceBasisDate
          if (sourceDate && previousDate && sourceEvidenceTime(sourceDate) < sourceEvidenceTime(previousDate)) {
            await store.recordOutcome(run.id, row.rowNumber, {outcome:'held',reason:'older-source-evidence',...(previous ? {placeId:previous.placeId} : {})})
            continue
          }
          if (previous?.record.fingerprint === row.record.fingerprint && await publisher.isCurrentIdentity(row.record, previous.placeId)) {
            await store.recordOutcome(run.id, row.rowNumber, {outcome:'unchanged',placeId:previous.placeId})
            continue
          }
          const result = await publisher.publish(row.record, run)
          await store.recordOutcome(run.id, row.rowNumber, result)
        } catch (error) {
          throw Object.assign(new Error('Public catalog row failed', {cause:error}), {
            code:'PUBLIC_CATALOG_ROW_FAILED', rowNumber:row.rowNumber,
          })
        }
      }
    }))
    const failure = results.find((result) => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
  }
  await store.finish(run.id)
  return store.report(run.id)
}
