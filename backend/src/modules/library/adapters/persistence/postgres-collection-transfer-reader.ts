import type { Pool } from 'pg'

import { importBindingSql, type BindingRow } from './import-target.js'
import { canonicalItemsSql } from './canonical-items.js'
import { collectionVersion, importBindingVersion } from '../../application/collection-version.js'

export type CollectionTransferSnapshot = Readonly<{
  collectionId: string
  collectionVersion: string
  items: readonly Readonly<{ placeId: string; sourcePosition: number }>[]
}>

/** A deliberately narrow export boundary: only canonical Place identity and Collection order. */
export class PostgresCollectionTransferReader {
  constructor(private readonly pool: Pool) {}

  async readTarget(input: Readonly<{ memberId: string; collectionId: string }>) {
    const collection = await this.pool.query<{ revision: string }>(
      `SELECT revision::text FROM library.collections
       WHERE id = $1::uuid AND owner_membership_id = $2::uuid`,
      [input.collectionId, input.memberId],
    )
    if (collection.rows[0] === undefined) return undefined
    return {
      collectionId: input.collectionId,
      collectionVersion: collectionVersion(input.collectionId, collection.rows[0].revision),
    }
  }

  async read(input: Readonly<{ memberId: string; collectionId: string }>) {
    const target = await this.readTarget(input)
    if (!target) return undefined
    const items = await this.pool.query<{ canonical_place_id: string; position: number }>(
      `SELECT canonical_place_id, position
       FROM ${canonicalItemsSql}
       WHERE collection_id = $1::uuid
       ORDER BY position, canonical_place_id`,
      [input.collectionId],
    )
    return {
      ...target,
      items: items.rows.map((item) => ({
        placeId: item.canonical_place_id,
        sourcePosition: item.position,
      })),
    } satisfies CollectionTransferSnapshot
  }

  async readImportBinding(input: Readonly<{
    memberId: string; providerKey: string; importSourceId: string; sourceListId: string; oneShotMethod?: string
  }>) {
    const row = (await this.pool.query<BindingRow>(importBindingSql,
      [input.memberId, input.providerKey, input.importSourceId, input.sourceListId, input.oneShotMethod ?? null],
    )).rows[0]
    return row === undefined ? undefined : {
      collectionId: row.collection_id,
      bindingVersion: importBindingVersion({
        providerKey: input.providerKey,
        importSourceId: row.import_source_id,
        sourceListId: input.sourceListId,
        revision: row.binding_revision,
      }),
    }
  }
}
