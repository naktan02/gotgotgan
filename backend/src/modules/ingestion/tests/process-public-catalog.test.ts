import { describe, expect, it, vi } from 'vitest'
import { processPublicCatalog } from '../application/process-public-catalog.js'
import type {
  PublicCatalogPublicationResult,
  PublicCatalogPublisher,
  PublicCatalogRun,
  PublicCatalogStore,
} from '../application/ports/public-catalog-store.js'
import type { PublicCatalogRecord } from '../domain/public-catalog.js'

const run: PublicCatalogRun = {
  id: 'catalog-run', sourceKey: 'kr-sbiz', artifactSha256: 'a'.repeat(64),
  parserVersion: 'sbiz-v1', acquiredAt: '2026-07-01T00:00:00.000Z', staged: true,
}
const record: PublicCatalogRecord = {
  sourceKey: run.sourceKey, externalId: 'shop-1', name: '가게',
  operationalStatus: 'operating', sourceStatus: { scope: 'listing', state: 'present' },
  rights: { profileKey: 'korean-public-basic.v1', licenseUrl: 'https://example.test/license' },
  attributes: {}, qualityIssues: [], fingerprint: 'current-fingerprint',
}
type PreviousPublication = Awaited<ReturnType<PublicCatalogStore['previous']>>

function fixture(current: PublicCatalogRecord, previous: PreviousPublication, currentIdentity = true) {
  let pending = true
  const outcomes: PublicCatalogPublicationResult[] = []
  const store: PublicCatalogStore = {
    openRun: async (input) => ({ ...input, staged: false }),
    stage: async () => {},
    finishStaging: async () => {},
    pending: async () => pending ? [{ rowNumber: 1, record: current }] : [],
    previous: async () => previous,
    hasPublishedSourceBefore: async () => previous !== undefined,
    recordOutcome: async (_runId, _rowNumber, result) => {
      outcomes.push(result)
      pending = false
    },
    finish: async () => {},
    report: async () => ({ rows: outcomes.length }),
  }
  const isCurrentIdentity = vi.fn(async (_record: PublicCatalogRecord, _previousPlaceId: string) => currentIdentity)
  const publish = vi.fn(async (_record: PublicCatalogRecord, _run: PublicCatalogRun): Promise<PublicCatalogPublicationResult> => ({
    outcome: 'published', placeId: 'current-place',
  }))
  const publisher: PublicCatalogPublisher = { isCurrentIdentity, publish }
  return { store, publisher, outcomes, isCurrentIdentity, publish }
}

describe('public catalog source evidence ordering', () => {
  it.each(['record', 'run'] as const)('publishes a same-day Korean-midnight change after a date-only %s snapshot', async (basisScope) => {
    const current = { ...record, sourceModifiedAt: '2026-06-29T15:00:00.000Z' }
    const previous = {
      record: { ...record, fingerprint: 'previous-fingerprint', ...(basisScope === 'record' ? { sourceBasisDate: '2026-06-30' } : {}) },
      placeId: 'previous-place', ...(basisScope === 'run' ? { sourceBasisDate: '2026-06-30' } : {}),
    }
    const state = fixture(current, previous)

    await processPublicCatalog(run, state.store, state.publisher, 1)

    expect(state.publish).toHaveBeenCalledExactlyOnceWith(current, run)
    expect(state.outcomes).toEqual([{ outcome: 'published', placeId: 'current-place' }])
  })

  it.each(['record', 'run'] as const)('holds a date-only %s snapshot behind a same-day Korean 08:00 change', async (basisScope) => {
    const current = { ...record, ...(basisScope === 'record' ? { sourceBasisDate: '2026-06-30' } : {}) }
    const selectedRun = { ...run, ...(basisScope === 'run' ? { sourceBasisDate: '2026-06-30' } : {}) }
    const state = fixture(current, {
      record: { ...record, fingerprint: 'previous-fingerprint', sourceModifiedAt: '2026-06-29T23:00:00.000Z' },
      placeId: 'previous-place',
    })

    await processPublicCatalog(selectedRun, state.store, state.publisher, 1)

    expect(state.publish).not.toHaveBeenCalled()
    expect(state.isCurrentIdentity).not.toHaveBeenCalled()
    expect(state.outcomes).toEqual([{ outcome: 'held', reason: 'older-source-evidence', placeId: 'previous-place' }])
  })
})

describe('public catalog unchanged identity', () => {
  it('publishes unchanged evidence when the previous place is no longer the current provider identity', async () => {
    const state = fixture(record, { record, placeId: 'previous-place' }, false)

    await processPublicCatalog(run, state.store, state.publisher, 1)

    expect(state.isCurrentIdentity).toHaveBeenCalledExactlyOnceWith(record, 'previous-place')
    expect(state.publish).toHaveBeenCalledExactlyOnceWith(record, run)
    expect(state.outcomes).toEqual([{ outcome: 'published', placeId: 'current-place' }])
  })

  it('keeps the unchanged fast path when the previous place still owns the provider identity', async () => {
    const state = fixture(record, { record, placeId: 'previous-place' })

    await processPublicCatalog(run, state.store, state.publisher, 1)

    expect(state.isCurrentIdentity).toHaveBeenCalledExactlyOnceWith(record, 'previous-place')
    expect(state.publish).not.toHaveBeenCalled()
    expect(state.outcomes).toEqual([{ outcome: 'unchanged', placeId: 'previous-place' }])
  })

  it('publishes a first observation without checking a nonexistent previous identity', async () => {
    const state = fixture(record, undefined)

    await processPublicCatalog(run, state.store, state.publisher, 1)

    expect(state.isCurrentIdentity).not.toHaveBeenCalled()
    expect(state.publish).toHaveBeenCalledExactlyOnceWith(record, run)
    expect(state.outcomes).toEqual([{ outcome: 'published', placeId: 'current-place' }])
  })
})
