import type { PoolClient } from 'pg'

import type { PersonalImport } from '../../../application/personal-places/import.js'
import { openImportTarget } from '../import-target.js'
import { savePlaces } from './save.js'

// The caller holds the approved operation lock. The list, exclusions and transfer
// progress commit together, so no second command receipt or connection is needed.
export async function writePersonalImport(client: PoolClient, input: PersonalImport) {
  const { items, source, context, target: { collectionId } } = input
  if (items.some(item => !item.name.trim() || !item.providerPlaceId.trim())) {
    return { code: 'invalid-selection' } as const
  }
  const target = await openImportTarget(client, { ...input, requireObservedBinding: true })
  if (target.code !== undefined) return { code: target.code }
  const bookmarks = items.map(item => item.sourceItemId)
  const providers = items.map(item => item.providerPlaceId)
  if (input.target.kind === 'existing') {
    // Reassigning an existing bookmark ID to another provider place needs review.
    const mismatch = await client.query(
      `SELECT 1 FROM unnest($1::text[], $2::text[]) AS item(bookmark, provider_id)
       JOIN library.personal_import_items prev ON prev.binding_source_id = $3
         AND prev.source_list_id = $4 AND prev.source_item_id = item.bookmark
         AND prev.collection_id = $5
       WHERE NOT EXISTS (
         SELECT 1 FROM library.personal_place_sources src
         WHERE src.membership_id = $6 AND src.provider_key = $7
           AND src.provider_place_id = item.provider_id AND src.personal_place_id = prev.personal_place_id
       ) LIMIT 1`,
      [bookmarks, providers, target.bindingSourceId, source.sourceListId, collectionId, context.memberId, source.providerKey],
    )
    if (mismatch.rowCount) return { code: 'invalid-selection' } as const
  }
  const changes = await savePlaces(client, context, collectionId, items.map(item => ({
    name: Array.from(item.name.trim()).slice(0, 200).join(''),
    source: { provider: source.providerKey, placeId: item.providerPlaceId },
  })))
  const recorded = await client.query(
    `INSERT INTO library.personal_import_items
      (plan_id, binding_source_id, source_list_id, source_item_id, collection_id, personal_place_id, was_excluded)
     SELECT $1, $2, $3, item.bookmark, $4, src.personal_place_id, i.excluded_at IS NOT NULL
     FROM unnest($5::text[], $6::text[]) AS item(bookmark, provider_id)
     JOIN library.personal_place_sources src ON src.membership_id = $7 AND src.provider_key = $8
       AND src.provider_place_id = item.provider_id
     JOIN library.collection_items i ON i.collection_id = $4 AND i.personal_place_id = src.personal_place_id`,
    [input.planId, target.bindingSourceId, source.sourceListId, collectionId, bookmarks, providers,
      context.memberId, source.providerKey],
  )
  if (recorded.rowCount !== items.length) throw new Error('import-invariant-violated')
  const notes = items.flatMap(item => Object.entries(item.privateNotes ?? {}).map(([kind, body]) =>
    ({ external_id: item.providerPlaceId, kind, body })))
  // Leave the member's own editable note untouched. One note can occur in many source lists.
  if (notes.length) {
    await client.query(
      `INSERT INTO library.personal_import_notes
         (membership_id, personal_place_id, provider_key, kind, body, body_hash, recorded_at)
       SELECT $1, src.personal_place_id, $2, n.kind, n.body, sha256(convert_to(n.body, 'UTF8')), $4
       FROM jsonb_to_recordset($3::jsonb) AS n(external_id text, kind text, body text)
       JOIN library.personal_place_sources src ON src.membership_id = $1 AND src.provider_key = $2
         AND src.provider_place_id = n.external_id
       ON CONFLICT DO NOTHING`,
      [context.memberId, source.providerKey, JSON.stringify(notes), context.occurredAt],
    )
  }
  return target.finish(changes.added.length > 0)
}
