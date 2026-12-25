import type { PoolClient } from 'pg'
import type { ImportedCollectionMaterialization } from '../../domain/collection-first.js'

// Public sharing, transfer and canonical-ID queries must never see private-only
// memberships, names or notes.
export const canonicalItemsSql = `(
  SELECT collection_id, canonical_place_id, position, added_at
  FROM library.collection_items
  WHERE canonical_place_id IS NOT NULL AND excluded_at IS NULL
)`

type ImportSource = ImportedCollectionMaterialization['source']

// A single membership can have several distinct source items.
export async function recordImportProvenance(
  client: PoolClient,
  context: Readonly<{ memberId: string; occurredAt: string }>,
  collectionId: string,
  source: Pick<ImportSource, 'providerKey' | 'importSourceId' | 'connectionId' | 'sourceListId'> &
    Readonly<{ importSourceKind: ImportSource['importSourceKind'] | 'legacy-reference' }>,
  items: readonly Pick<ImportedCollectionMaterialization['items'][number], 'placeId' | 'sourceItemId' | 'providerPlaceId'>[],
): Promise<void> {
  await client.query(
    `INSERT INTO library.collection_place_import_provenance (
       collection_id, canonical_place_id, provider_key,
       import_source_id, import_source_kind, source_connection_reference,
       owner_membership_id, source_list_id, source_item_id, provider_place_id,
       first_imported_at, last_imported_at
     )
     SELECT $1::uuid, item."placeId", $2, $3::uuid, $4, $5::uuid, $6::uuid, $7,
            item."sourceItemId", item."providerPlaceId", $8::timestamptz, $8::timestamptz
     FROM jsonb_to_recordset($9::jsonb) AS item("placeId" uuid, "sourceItemId" text, "providerPlaceId" text)
     ON CONFLICT (provider_key, import_source_id, source_list_id, source_item_id)
     DO UPDATE SET collection_id = EXCLUDED.collection_id,
                   canonical_place_id = EXCLUDED.canonical_place_id,
                   provider_place_id = EXCLUDED.provider_place_id,
                   last_imported_at = EXCLUDED.last_imported_at`,
    [collectionId, source.providerKey, source.importSourceId,
      source.importSourceKind, source.connectionId, context.memberId, source.sourceListId,
      context.occurredAt, JSON.stringify(items)],
  )
}
