import type { Pool } from 'pg'
import { copySharedLabels, sharedSourceSql, sharedItemsSql } from './personal-places/shared.js'

import { canonicalItemsSql } from './canonical-items.js'
import { maximumCopiedPlaceCount } from '../../domain/collection-first.js'
import { collectionVersion, readCollectionRevision } from '../../application/collection-version.js'
import { collectionColorForId } from '../../application/collection-color.js'
import type { PublishedCollectionExchange } from '../../application/ports/collection-first.js'
import type {
  CollectionPublicationReceipt,
  LibraryWriteResult,
  PublishedCollectionCopy,
  PublishedCollectionCopyReceipt,
} from '../../domain/collection-first.js'
import {
  runLibraryOperation,
  recordAppliedLibraryOperation,
  recordRejectedLibraryOperation,
} from './postgres-library-operation-receipts.js'

type SourceRow = Readonly<{
  id: string
  revision: string
}>

type SourcePlaceRow = Readonly<{
  canonical_place_id: string | null
  item_id: string
  label: string | null
  position: number
}>

// The projection selected by the preview version also bounds the subsequent copy.
export class PostgresPublishedCollectionExchange implements PublishedCollectionExchange {
  constructor(private readonly pool: Pool) {}

  async copy(input: PublishedCollectionCopy): Promise<LibraryWriteResult<PublishedCollectionCopyReceipt>> {
    const { context } = input
    const kind = 'copy-published-collection.v2'
    const payload = {
      publicationId: input.publicationId,
      expectedPublicationVersion: input.expectedPublicationVersion,
      targetCollectionId: input.targetCollectionId,
      targetName: input.targetName,
      selection: input.selection.kind === 'all'
        ? input.selection
        : { kind: input.selection.kind, placeIds: [...input.selection.placeIds].sort() },
    }
    return runLibraryOperation<PublishedCollectionCopyReceipt>(this.pool, context, kind, payload, async (client, fingerprint) => {

      const shared = readCollectionRevision(input.expectedPublicationVersion, input.publicationId) !== undefined
      const source = await client.query<SourceRow>(
        shared ? `${sharedSourceSql} FOR SHARE OF c` : `SELECT collection.id, collection.revision::text
         FROM library.collections AS collection
         JOIN profiles.public_profiles AS profile
           ON profile.membership_id = collection.owner_membership_id
          AND profile.visibility = 'public'
         LEFT JOIN profiles.public_profile_moderation AS moderation
           ON moderation.handle = profile.handle
         WHERE collection.publication_id = $1::uuid
           AND collection.visibility = 'public'
           AND coalesce(moderation.state, 'allowed') = 'allowed'
         FOR SHARE OF collection, profile`,
        [input.publicationId],
      )
      const sourceRow = source.rows[0]
      if (sourceRow === undefined) {
        return recordRejectedLibraryOperation<PublishedCollectionCopyReceipt>(client, {
          operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
          occurredAt: context.occurredAt, rejection: { code: 'not-found' },
        })
      }
      if (
        readCollectionRevision(input.expectedPublicationVersion, shared ? input.publicationId : sourceRow.id) !== sourceRow.revision
      ) {
        return recordRejectedLibraryOperation<PublishedCollectionCopyReceipt>(client, {
          operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
          occurredAt: context.occurredAt, rejection: { code: 'publication-changed' },
        })
      }

      const selectedIds = input.selection.kind === 'places' ? [...input.selection.placeIds] : []
      const selected = await client.query<SourcePlaceRow>(
        shared ? `SELECT item_id, canonical_place_id, label, position FROM ${sharedItemsSql} visible
         WHERE collection_id = $1 AND ($2::boolean OR item_id = ANY($3::uuid[]))
         ORDER BY position LIMIT $4` :
        `SELECT canonical_place_id, position
         FROM ${canonicalItemsSql}
         WHERE collection_id = $1::uuid
           AND ($2::boolean OR canonical_place_id = ANY($3::uuid[]))
         ORDER BY position, canonical_place_id
         LIMIT $4`,
        [sourceRow.id, input.selection.kind === 'all', selectedIds, maximumCopiedPlaceCount + 1],
      )
      if (
        input.selection.kind === 'places' && selected.rows.length !== input.selection.placeIds.length
      ) {
        return recordRejectedLibraryOperation<PublishedCollectionCopyReceipt>(client, {
          operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
          occurredAt: context.occurredAt, rejection: { code: 'invalid-selection' },
        })
      }
      if (selected.rows.length > maximumCopiedPlaceCount) {
        return recordRejectedLibraryOperation<PublishedCollectionCopyReceipt>(client, {
          operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
          occurredAt: context.occurredAt,
          rejection: { code: 'collection-limit-exceeded', limit: maximumCopiedPlaceCount },
        })
      }

      const created = await client.query(
        `INSERT INTO library.collections (
           id, owner_membership_id, name, description, visibility, publication_id,
           color_token, created_at, updated_at, revision
         ) VALUES ($1::uuid,$2::uuid,$3,NULL,'private',NULL,$4,$5::timestamptz,$5::timestamptz,1)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [input.targetCollectionId, context.memberId, input.targetName,
          collectionColorForId(input.targetCollectionId), context.occurredAt],
      )
      if (created.rows[0] === undefined) {
        return recordRejectedLibraryOperation<PublishedCollectionCopyReceipt>(client, {
          operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
          occurredAt: context.occurredAt, rejection: { code: 'not-found' },
        })
      }
      const canonical = selected.rows.flatMap((row, index) => row.canonical_place_id
        ? [{ id: row.canonical_place_id, index, position: row.position }] : [])
      if (canonical.length) {
        await client.query(
          'SELECT library.add_canonical_items($1, $2, $3, $4, $5)',
          [context.memberId, input.targetCollectionId, canonical.map(row => row.id),
            context.occurredAt, canonical.map(row => row.index)],
        )
      }
      await copySharedLabels(client, context.memberId, input.targetCollectionId, context.occurredAt,
        selected.rows.flatMap((row, position) => row.label
          ? [{ id: row.item_id, label: row.label, position }] : []))

      const value: PublishedCollectionCopyReceipt = {
        collectionId: input.targetCollectionId,
        version: collectionVersion(input.targetCollectionId, 1),
        copiedPlaceCount: selected.rows.length,
      }
      const result = await recordAppliedLibraryOperation(client, {
        operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
        occurredAt: context.occurredAt, value,
      })
      await client.query(
        `INSERT INTO library.publication_copy_operations (
           operation_id, source_publication_id, source_collection_revision,
           target_collection_id, selection_kind, copied_at
         ) VALUES ($1::uuid,$2::uuid,$3::bigint,$4::uuid,$5,$6::timestamptz)`,
        [context.operationId, input.publicationId, sourceRow.revision,
          input.targetCollectionId, input.selection.kind, context.occurredAt],
      )
      if (canonical.length) {
        await client.query(
          `INSERT INTO library.publication_copy_items (
             operation_id, canonical_place_id, source_position
           )
           SELECT $1::uuid, copied.canonical_place_id, copied.source_position
           FROM unnest($2::uuid[], $3::int[]) AS copied(canonical_place_id, source_position)`,
          [context.operationId, canonical.map(row => row.id),
            canonical.map(row => row.position)],
        )
      }
      await client.query(
        `INSERT INTO library.collection_copy_provenance (
           target_collection_id, source_publication_id, copied_at
         ) VALUES ($1::uuid,$2::uuid,$3::timestamptz)`,
        [input.targetCollectionId, input.publicationId, context.occurredAt],
      )
      return result
    })
  }

  async setPublication(
    input: Parameters<PublishedCollectionExchange['setPublication']>[0],
  ): Promise<LibraryWriteResult<CollectionPublicationReceipt>> {
    const { context } = input
    const kind = 'set-collection-publication.v2'
    const payload = {
      collectionId: input.collectionId,
      expectedVersion: input.expectedVersion,
      visibility: input.visibility,
    }
    return runLibraryOperation<CollectionPublicationReceipt>(this.pool, context, kind, payload, async (client, fingerprint) => {
      const current = await client.query<{
        revision: string
        visibility: 'private' | 'unlisted' | 'public'
      }>(
        `SELECT revision::text, visibility FROM library.collections
         WHERE id = $1::uuid AND owner_membership_id = $2::uuid FOR UPDATE`,
        [input.collectionId, context.memberId],
      )
      const row = current.rows[0]
      if (row === undefined) {
        return recordRejectedLibraryOperation<CollectionPublicationReceipt>(client, {
          operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
          occurredAt: context.occurredAt, rejection: { code: 'not-found' },
        })
      }
      if (readCollectionRevision(input.expectedVersion, input.collectionId) !== row.revision) {
        return recordRejectedLibraryOperation<CollectionPublicationReceipt>(client, {
          operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
          occurredAt: context.occurredAt, rejection: { code: 'version-conflict' },
        })
      }
      const updated = await client.query<{
        publication_id: string | null
        visibility: 'private' | 'unlisted' | 'public'
        revision: string
      }>(
        `UPDATE library.collections
         SET visibility = $3,
             publication_id = CASE
               WHEN $3 = 'private' THEN NULL
               WHEN visibility = 'private' THEN gen_random_uuid()
               ELSE publication_id
             END,
             revision = revision + 1,
             updated_at = greatest(updated_at + interval '1 millisecond', $4::timestamptz)
         WHERE id = $1::uuid AND owner_membership_id = $2::uuid
         RETURNING publication_id, visibility, revision::text`,
        [input.collectionId, context.memberId, input.visibility, context.occurredAt],
      )
      const changed = updated.rows[0]!
      const value: CollectionPublicationReceipt = {
        collectionId: input.collectionId,
        publicationId: changed.publication_id,
        visibility: changed.visibility,
        version: collectionVersion(input.collectionId, changed.revision),
      }
      const result = await recordAppliedLibraryOperation<CollectionPublicationReceipt>(client, {
        operationId: context.operationId, memberId: context.memberId, kind, fingerprint,
        occurredAt: context.occurredAt, value,
      })
      return result
    })
  }
}
