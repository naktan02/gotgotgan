import type { PoolClient } from 'pg'

import {
  uniqueItems,
  type PersonalPlaceInput,
} from '../../../application/personal-places/commands.js'
import type { WriteContext } from '../../../domain/collection-first.js'

export async function lockPersonalSources(client: PoolClient, memberId: string) {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('library.personal-source:' || $1::uuid::text, 0))",
    [memberId],
  )
}

export async function savePlaces(
  client: PoolClient,
  context: WriteContext,
  collectionId: string,
  items: readonly PersonalPlaceInput[],
) {
  const rows = uniqueItems(items).map((item, ordinal) => ({
    ordinal, name: item.name.trim(), note: item.note?.trim() || null,
    provider: item.source?.provider, external_id: item.source?.placeId,
    address: item.address, category: item.category,
    lat: item.location?.latitude, lon: item.location?.longitude,
  }))
  // A source ID is shared across this member's lists. Resolve it after acquiring the lock
  // so a concurrent insertion into another list is visible to this statement.
  if (rows.some((item) => item.provider !== undefined)) {
    await lockPersonalSources(client, context.memberId)
  }
  const result = await client.query<{ id: string; added: boolean; review: boolean }>(
    `WITH resolved AS MATERIALIZED (
       SELECT item.*, src.personal_place_id AS existing_id,
              coalesce(src.personal_place_id, gen_random_uuid()) AS id
       FROM jsonb_to_recordset($3::jsonb) AS item(
         ordinal int, name text, note text, provider text, external_id text,
         address text, category text, lat float8, lon float8
       )
       LEFT JOIN library.personal_place_sources src
         ON src.membership_id = $1::uuid AND src.provider_key = item.provider
        AND src.provider_place_id = item.external_id
     ), created AS (
       INSERT INTO library.personal_places (membership_id, id, display_name, note, created_at, address, category, location)
       SELECT $1::uuid, id, name, note, $4::timestamptz, address, category,
         ST_SetSRID(ST_MakePoint(lon, lat), 4326) FROM resolved
       WHERE existing_id IS NULL
       RETURNING id
     ), sources AS (
       INSERT INTO library.personal_place_sources
         (membership_id, provider_key, provider_place_id, personal_place_id)
       SELECT $1::uuid, provider, external_id, id FROM resolved JOIN created USING (id)
       WHERE provider IS NOT NULL
     ), distinct_places AS (
       SELECT id, min(ordinal) AS ordinal FROM resolved GROUP BY id
     ), candidates AS (
       SELECT p.*, i.personal_place_id IS NOT NULL AS present, i.excluded_at IS NOT NULL AS review
       FROM distinct_places p LEFT JOIN library.collection_items i
         ON i.collection_id = $2::uuid AND i.personal_place_id = p.id
     ), appended AS (
       INSERT INTO library.collection_items
         (membership_id, collection_id, personal_place_id, added_at, position)
       SELECT $1::uuid, $2::uuid, id, $4::timestamptz,
              (SELECT coalesce(max(position), -1) FROM library.collection_items
               WHERE collection_id = $2::uuid)
               + row_number() OVER (ORDER BY ordinal)
       FROM candidates WHERE NOT present
       RETURNING personal_place_id
     )
     SELECT c.id, a.personal_place_id IS NOT NULL AS added, c.review
     FROM candidates c LEFT JOIN appended a ON a.personal_place_id = c.id ORDER BY c.ordinal`,
    [context.memberId, collectionId, JSON.stringify(rows), context.occurredAt],
  )
  return {
    added: result.rows.filter((row) => row.added).map((row) => row.id),
    review: result.rows.filter((row) => row.review).map((row) => row.id),
    removed: [],
  }
}
