import { personalImportResultV1Schema } from '@place/contracts/transfers'

import { inTransaction } from '../../../../../platform/database/transaction.js'
import { deterministicOperationId, snapshotVersion } from '../../../application/identity.js'
import type { SavePersonalBatch } from '../../../application/personal-import.js'
import { recordOneShotSourceSnapshot } from './one-shot-source-snapshots.js'
import type { ProviderTransferContext } from './provider-transfer-context.js'

export function personalBatchWriter(context: ProviderTransferContext): SavePersonalBatch {
  return async (memberId, batch) => inTransaction(context.pool, async client => {
    const sourceId = deterministicOperationId('member-capture', memberId, batch.commandId)
    const revision = context.fingerprint(batch)
    const sourceRevision = (index: number) => `${revision}.${index}`
    const at = context.now().toISOString()
    const { providerKey, provenance, groups } = batch
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('personal-import:' || $1, 0))", [sourceId])
    const prior = (await client.query<{ id: string; source_revision: string; content_digest: string }>(
      `SELECT id, source_revision, content_digest FROM transfers.source_snapshots
       WHERE owner_membership_id = $1 AND import_source_id = $2`, [memberId, sourceId],
    )).rows
    if (prior.length && (prior.length !== groups.length || groups.some((_, index) =>
        !prior.some(row => row.source_revision === sourceRevision(index))))) {
      return 'conflict' as const
    }
    if (!prior.length) {
      await client.query(
        `INSERT INTO transfers.import_sources
           (id, owner_membership_id, provider_key, source_kind, acquisition_method, authorization_basis, created_at)
         VALUES ($1, $2, $3, 'one-shot', 'member-capture', 'member-submission', $4)`,
        [sourceId, memberId, providerKey, at],
      )
    }
    const snapshots = []
    for (const [index, lists] of groups.entries()) {
      const snapshotId = deterministicOperationId('personal-snapshot', sourceId, String(index))
      if (!prior.length) {
        await recordOneShotSourceSnapshot(client, context, {
          snapshotId, ownerMemberId: memberId, providerKey, lists, sourceRevision: sourceRevision(index), provenance,
          observedAt: at, capturedAt: at,
          source: { kind: 'one-shot', importSourceId: sourceId, acquisitionMethod: 'member-capture',
            authorizationBasis: 'member-submission', accountAssurance: 'unverified' },
        })
      }
      const row = prior.find(r => r.id === snapshotId) ?? (await client.query<{ content_digest: string }>(
        'SELECT content_digest FROM transfers.source_snapshots WHERE id = $1 AND owner_membership_id = $2',
        [snapshotId, memberId],
      )).rows[0]
      if (!row) throw new Error('Incomplete personal capture')
      snapshots.push({ snapshotId, snapshotVersion: snapshotVersion(snapshotId, row.content_digest),
        lists: lists.map(l => ({ sourceListId: l.sourceListId, name: l.observedName, itemCount: l.items.length })) })
    }
    return personalImportResultV1Schema.parse({
      schemaVersion: 'personal-import-result.v1', status: prior.length ? 'replayed' : 'applied', snapshots,
    })
  })
}
