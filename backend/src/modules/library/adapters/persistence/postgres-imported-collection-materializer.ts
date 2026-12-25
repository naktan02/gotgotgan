import type { Pool } from 'pg'

import { canonicalItemsSql, recordImportProvenance } from './canonical-items.js'
import { openImportTarget } from './import-target.js'
import type { ImportedCollectionMaterializer } from '../../application/ports/collection-first.js'
import {
  type ImportedCollectionMaterialization,
  type ImportedCollectionReceipt,
  type LibraryWriteResult,
} from '../../domain/collection-first.js'
import {
  runLibraryOperation,
  recordAppliedLibraryOperation,
  recordRejectedLibraryOperation,
} from './postgres-library-operation-receipts.js'

/**
 * Applies only canonical Place identities and source order. Personal annotations are not accepted
 * by the port and therefore cannot cross the import boundary.
 */
export class PostgresImportedCollectionMaterializer implements ImportedCollectionMaterializer {
  constructor(private readonly pool: Pool) {}

  async materialize(
    input: ImportedCollectionMaterialization,
  ): Promise<LibraryWriteResult<ImportedCollectionReceipt>> {
    const kind = 'imported-collection-materialization'
    const { context, ...payload } = input
    return runLibraryOperation<ImportedCollectionReceipt>(this.pool, context, kind, payload, async (client, fingerprint) => {
      const uniquePlaceIds = [...new Set(input.items.map((item) => item.placeId))]
      const existingPlaces = await client.query<{ id: string }>(
        'SELECT id FROM places.canonical_places WHERE id = ANY($1::uuid[])',
        [uniquePlaceIds],
      )
      if (existingPlaces.rows.length !== uniquePlaceIds.length) {
        const rejected = await recordRejectedLibraryOperation<ImportedCollectionReceipt>(client, {
          operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
          occurredAt: context.occurredAt, rejection: { code: 'invalid-selection' },
        })
        return rejected
      }

      const target = await openImportTarget(client, input)
      if ('code' in target) return recordRejectedLibraryOperation<ImportedCollectionReceipt>(client, {
        ...context, kind, fingerprint, rejection: { code: target.code },
      })
      const orderedItems = [...input.items].sort((left, right) => (
        left.sourcePosition - right.sourcePosition || left.sourceItemId.localeCompare(right.sourceItemId)
      ))
      const inserted = await client.query<{ count: number }>(
        'SELECT library.add_canonical_items($1, $2, $3, $4) AS count',
        [context.memberId, input.target.collectionId, orderedItems.map((item) => item.placeId), context.occurredAt],
      )
      const membershipChanged = inserted.rows[0]!.count > 0
      await recordImportProvenance(client, context, input.target.collectionId, input.source, orderedItems)

      const receipt = await target.finish(membershipChanged)
      const membershipCount = Number((await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM ${canonicalItemsSql}
         WHERE collection_id = $1::uuid`,
        [input.target.collectionId],
      )).rows[0]!.count)
      const value: ImportedCollectionReceipt = { ...receipt, membershipCount }
      const result = await recordAppliedLibraryOperation(client, {
        operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
        occurredAt: context.occurredAt, value,
      })
      return result
    })
  }
}
