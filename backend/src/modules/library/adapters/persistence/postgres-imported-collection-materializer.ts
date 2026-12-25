import type { Pool } from 'pg'

import { canonicalItemsSql, recordImportProvenance } from './canonical-items.js'
import { collectionVersion, importBindingVersion, readCollectionRevision } from '../../application/collection-version.js'
import { collectionColorForId } from '../../application/collection-color.js'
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

type BindingRow = Readonly<{
  collection_id: string
  binding_revision: string
}>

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
      const binding = (await client.query<BindingRow>(
        `SELECT collection_id, binding_revision::text
         FROM library.import_source_list_bindings
         WHERE provider_key = $1
           AND import_source_id = $2::uuid
           AND source_list_id = $3
           AND owner_membership_id = $4::uuid
         FOR UPDATE`,
        [input.source.providerKey, input.source.importSourceId, input.source.sourceListId,
          context.memberId],
      )).rows[0]
      if (binding !== undefined && binding.collection_id !== input.target.collectionId) {
        const rejected = await recordRejectedLibraryOperation<ImportedCollectionReceipt>(client, {
          operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
          occurredAt: context.occurredAt, rejection: { code: 'binding-version-conflict' },
        })
        return rejected
      }
      if (input.expectedBindingVersion !== undefined && (
        binding === undefined || importBindingVersion({
          providerKey: input.source.providerKey,
          importSourceId: input.source.importSourceId,
          sourceListId: input.source.sourceListId,
          revision: binding.binding_revision,
        }) !== input.expectedBindingVersion
      )) {
        const rejected = await recordRejectedLibraryOperation<ImportedCollectionReceipt>(client, {
          operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
          occurredAt: context.occurredAt, rejection: { code: 'binding-version-conflict' },
        })
        return rejected
      }

      let collectionRevision: string
      let created = false
      if (input.target.kind === 'new' && binding === undefined) {
        const inserted = await client.query<{ revision: string }>(
          `INSERT INTO library.collections (
             id, owner_membership_id, name, description, visibility, publication_id,
             color_token, revision, created_at, updated_at
           ) VALUES ($1::uuid,$2::uuid,$3,NULL,'private',NULL,$4,1,$5::timestamptz,$5::timestamptz)
           ON CONFLICT (id) DO NOTHING
           RETURNING revision::text`,
          [input.target.collectionId, context.memberId, input.target.name,
            collectionColorForId(input.target.collectionId), context.occurredAt],
        )
        if (inserted.rows[0] === undefined) {
          const rejected = await recordRejectedLibraryOperation<ImportedCollectionReceipt>(client, {
            operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
            occurredAt: context.occurredAt, rejection: { code: 'not-found' },
          })
          return rejected
        }
        collectionRevision = inserted.rows[0].revision
        created = true
      } else {
        const collection = await client.query<{ revision: string }>(
          `SELECT revision::text FROM library.collections
           WHERE id = $1::uuid AND owner_membership_id = $2::uuid FOR UPDATE`,
          [input.target.collectionId, context.memberId],
        )
        const row = collection.rows[0]
        if (row === undefined) {
          const rejected = await recordRejectedLibraryOperation<ImportedCollectionReceipt>(client, {
            operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
            occurredAt: context.occurredAt, rejection: { code: 'not-found' },
          })
          return rejected
        }
        if (
          input.target.kind === 'existing' &&
          readCollectionRevision(input.target.expectedVersion, input.target.collectionId) !== row.revision
        ) {
          const rejected = await recordRejectedLibraryOperation<ImportedCollectionReceipt>(client, {
            operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
            occurredAt: context.occurredAt, rejection: { code: 'version-conflict' },
          })
          return rejected
        }
        collectionRevision = row.revision
      }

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

      const orderedItems = [...input.items].sort((left, right) => (
        left.sourcePosition - right.sourcePosition || left.sourceItemId.localeCompare(right.sourceItemId)
      ))
      const inserted = await client.query<{ count: number }>(
        'SELECT library.add_canonical_items($1, $2, $3, $4) AS count',
        [context.memberId, input.target.collectionId, orderedItems.map((item) => item.placeId), context.occurredAt],
      )
      const membershipChanged = inserted.rows[0]!.count > 0
      await recordImportProvenance(client, context, input.target.collectionId, input.source, orderedItems)

      const persistedBinding = await client.query<{ binding_revision: string }>(
        `INSERT INTO library.import_source_list_bindings (
           provider_key, import_source_id, import_source_kind, source_connection_reference,
           source_list_id, owner_membership_id, collection_id, source_name_snapshot,
           source_position, binding_revision, first_bound_at, last_materialized_at
         ) VALUES ($1,$2::uuid,$3,$4::uuid,$5,$6::uuid,$7::uuid,$8,$9,
           1,$10::timestamptz,$10::timestamptz)
         ON CONFLICT (provider_key, import_source_id, source_list_id)
         DO UPDATE SET source_name_snapshot = EXCLUDED.source_name_snapshot,
                       source_position = EXCLUDED.source_position,
                       binding_revision = library.import_source_list_bindings.binding_revision + 1,
                       last_materialized_at = EXCLUDED.last_materialized_at
         RETURNING binding_revision::text`,
        [input.source.providerKey, input.source.importSourceId, input.source.importSourceKind,
          input.source.connectionId, input.source.sourceListId,
          context.memberId, input.target.collectionId, input.source.observedName,
          input.source.sourcePosition, context.occurredAt],
      )

      if (!created && membershipChanged) {
        collectionRevision = (await client.query<{ revision: string }>(
          `UPDATE library.collections
           SET revision = revision + 1,
               updated_at = greatest(updated_at + interval '1 millisecond', $2::timestamptz)
           WHERE id = $1::uuid RETURNING revision::text`,
          [input.target.collectionId, context.occurredAt],
        )).rows[0]!.revision
      }
      const membershipCount = Number((await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM ${canonicalItemsSql}
         WHERE collection_id = $1::uuid`,
        [input.target.collectionId],
      )).rows[0]!.count)
      const value: ImportedCollectionReceipt = {
        collectionId: input.target.collectionId,
        version: collectionVersion(input.target.collectionId, collectionRevision),
        bindingVersion: importBindingVersion({
          providerKey: input.source.providerKey,
          importSourceId: input.source.importSourceId,
          sourceListId: input.source.sourceListId,
          revision: persistedBinding.rows[0]!.binding_revision,
        }),
        membershipCount,
      }
      const result = await recordAppliedLibraryOperation(client, {
        operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
        occurredAt: context.occurredAt, value,
      })
      return result
    })
  }
}
