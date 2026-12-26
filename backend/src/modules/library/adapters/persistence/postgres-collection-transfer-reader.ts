import type { Pool } from 'pg'

import { detailsJoin } from './personal-places/details.js'
import { readPersonalImportState } from './personal-places/import-review.js'
import { importBindingSql, personalImportTargetsSql, type BindingRow } from './import-target.js'
import { canonicalItemsSql } from './canonical-items.js'
import { collectionVersion, importBindingVersion } from '../../application/collection-version.js'

export type CollectionTransferSnapshot = Readonly<{
  collectionId: string
  collectionVersion: string
  items: readonly Readonly<{ placeId: string; sourcePosition: number }>[]
}>

function projectBinding(providerKey: string, sourceListId: string, row: BindingRow) {
  return {
    collectionId: row.collection_id,
    bindingVersion: importBindingVersion({
      providerKey, importSourceId: row.import_source_id, sourceListId, revision: row.binding_revision,
    }),
  }
}

/** Canonical transfer and owner-only export use separate projections. */
export class PostgresCollectionTransferReader {
  constructor(private readonly pool: Pool) {}

  readonly readPersonalImportState = readPersonalImportState

  async readPersonal(input: Readonly<{ memberId: string; collectionId: string; includeLocations?: boolean }>) {
    const { rows } = await this.pool.query<{
      revision: string; id: string | null; name: string | null; reference: string | null
    }>(
      `SELECT c.revision::text, p.id, coalesce(p.display_name, d.display_name) AS name,
              coalesce(src.reference, CASE WHEN $3::boolean THEN
                'geo:' || ST_Y(coalesce(p.location,d.location))::text || ',' ||
                  ST_X(coalesce(p.location,d.location))::text END) AS reference
       FROM library.collections c
       LEFT JOIN library.collection_items i ON i.collection_id = c.id AND i.excluded_at IS NULL
       LEFT JOIN library.personal_places p ON p.membership_id = c.owner_membership_id AND p.id = i.personal_place_id
       ${detailsJoin}
       LEFT JOIN LATERAL (
         SELECT s.provider_place_id AS reference FROM library.personal_place_sources s
         WHERE s.membership_id = p.membership_id AND s.personal_place_id = p.id AND s.provider_key = 'google'
         ORDER BY s.provider_place_id LIMIT 1
       ) src ON true
       WHERE c.id = $1 AND c.owner_membership_id = $2 ORDER BY i.position, p.id`,
      [input.collectionId, input.memberId, input.includeLocations ?? false],
    )
    if (!rows.length) return undefined
    return { version: collectionVersion(input.collectionId, rows[0]!.revision),
      items: rows.flatMap(({ id, name, reference }) => id ? [{ id, name, reference }] : []) }
  }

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
    return row === undefined ? undefined : projectBinding(input.providerKey, input.sourceListId, row)
  }

  async readPersonalImportTargets(input: Readonly<{
    memberId: string; providerKey: string; importSourceId: string; oneShotMethod?: string
    mappings: readonly { sourceListId: string; target: { collectionId: string; kind: 'new' | 'existing' } }[]
  }>) {
    const requested = input.mappings.map(({ sourceListId, target }) => ({
      source_list_id: sourceListId, target_id: target.collectionId, reuse_binding: target.kind === 'new',
    }))
    const { rows } = await this.pool.query<BindingRow & {
      source_list_id: string; target_id: string | null; target_revision: string | null
    }>(personalImportTargetsSql, [input.memberId, input.providerKey, input.importSourceId,
      JSON.stringify(requested), input.oneShotMethod ?? null])
    return new Map(rows.map(row => [row.source_list_id, {
      binding: row.collection_id === null ? undefined : projectBinding(input.providerKey, row.source_list_id, row),
      observed: row.target_id === null ? undefined : {
        collectionId: row.target_id, collectionVersion: collectionVersion(row.target_id, row.target_revision!),
      },
    }]))
  }
}
