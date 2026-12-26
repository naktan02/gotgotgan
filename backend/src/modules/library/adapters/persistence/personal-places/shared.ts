import type { Pool, PoolClient } from 'pg'

import { collectionVersion } from '../../../application/collection-version.js'
import { personalPlacePage } from '../../../application/library-cursor.js'
import type { PersonalPlaceChange, PersonalPlaces } from '../../../application/personal-places/commands.js'
import { InvalidLibraryCursorError } from '../../../domain/queries.js'

// A publication link authorizes a narrow projection only. No source personal ID or note crosses this boundary.
export const sharedSourceSql = `
  SELECT c.id, c.revision::text FROM library.collections c
  WHERE c.publication_id = $1::uuid AND c.visibility IN ('public','unlisted')
    AND (c.visibility = 'unlisted' OR EXISTS (
      SELECT 1 FROM profiles.public_profiles pr WHERE pr.membership_id = c.owner_membership_id AND pr.visibility = 'public'
    )) AND NOT EXISTS (
      SELECT 1 FROM profiles.public_profiles pr JOIN profiles.public_profile_moderation m ON m.handle = pr.handle
      WHERE pr.membership_id = c.owner_membership_id AND m.state <> 'allowed'
    )`

export const sharedItemsSql = `(
  SELECT i.collection_id, i.position, i.canonical_place_id,
         coalesce(i.canonical_place_id, l.share_item_id) AS item_id, l.label
  FROM library.collection_items i
  LEFT JOIN library.shared_place_labels l ON l.collection_id = i.collection_id
    AND l.personal_place_id = i.personal_place_id AND i.canonical_place_id IS NULL
  WHERE i.excluded_at IS NULL AND (i.canonical_place_id IS NOT NULL OR l.share_item_id IS NOT NULL)
)`

export async function replaceSharedLabels(
  client: PoolClient, input: Extract<PersonalPlaceChange, { kind: 'share-labels' }>,
) {
  const { collectionId, publicationId, labels } = input
  const selection = labels.map(item => item.placeId)
  const valid = await client.query(
    `SELECT 1 FROM library.collections c WHERE c.id = $1 AND c.publication_id = $2 AND c.owner_membership_id = $3
     AND c.visibility IN ('unlisted','public') AND cardinality($4::uuid[]) = (
       SELECT count(*) FROM library.collection_items i WHERE i.collection_id = c.id
         AND i.personal_place_id = ANY($4) AND i.excluded_at IS NULL AND i.canonical_place_id IS NULL
     )`, [collectionId, publicationId, input.context.memberId, selection])
  if (!valid.rowCount) return
  await client.query(
    `DELETE FROM library.shared_place_labels l WHERE l.collection_id = $1 AND NOT EXISTS (
       SELECT 1 FROM unnest($2::uuid[], $3::text[]) s(id, label)
       WHERE s.id = l.personal_place_id AND s.label = l.label
     )`, [collectionId, selection, labels.map(row => row.label)])
  await client.query(
    `INSERT INTO library.shared_place_labels (collection_id, personal_place_id, label)
     SELECT $1, s.id, s.label FROM unnest($2::uuid[], $3::text[]) s(id, label)
     ON CONFLICT (collection_id, personal_place_id) DO NOTHING`,
    [collectionId, selection, labels.map(row => row.label)])
  return { added: [], removed: [], review: [] }
}

export async function readSharedList(pool: Pool, input: Parameters<PersonalPlaces['shared']>[0]) {
  const { memberId, publicationId } = input
  const page = personalPlacePage(input, { memberId, scope: 'list', collectionId: publicationId, projection: 'shared' })
  const { rows } = await pool.query<{
    revision: string; id: string | null; canonicalPlaceId: string | null; name: string | null; position: number
  }>(
    `WITH source AS (${sharedSourceSql})
     SELECT s.revision, i.item_id AS id, i.canonical_place_id AS "canonicalPlaceId",
            coalesce(i.label, d.display_name) AS name, i.position
     FROM source s LEFT JOIN ${sharedItemsSql} i ON i.collection_id = s.id AND i.position > coalesce($2::int,-1)
     LEFT JOIN search.library_places_v1 d ON d.place_id = i.canonical_place_id
     ORDER BY i.position LIMIT $3`, [publicationId, page.after, page.limit + 1])
  const revision = rows[0]?.revision
  if (!revision) return
  if (page.revision !== undefined && page.revision !== revision) throw new InvalidLibraryCursorError('Shared list changed.')
  return {
    publicationVersion: collectionVersion(publicationId, revision),
    items: rows.slice(0, page.limit).flatMap(({ id, name, canonicalPlaceId }) => id ? [{ id, name, canonicalPlaceId }] : []),
    ...(rows.length > page.limit ? { nextCursor: page.next(rows[page.limit - 1]!.position, revision) } : {}),
  }
}

export async function copySharedLabels(
  client: PoolClient, member: string, target: string, at: string,
  items: { id: string; label: string; position: number }[],
) {
  if (!items.length) return
  const data = JSON.stringify(items)
  await client.query(
    `INSERT INTO library.personal_places (membership_id, copied_share_item_id, display_name, created_at)
     SELECT $1, id, label, $2 FROM jsonb_to_recordset($3) s(id uuid, label text) ORDER BY id
     ON CONFLICT (membership_id, copied_share_item_id) WHERE copied_share_item_id IS NOT NULL DO NOTHING`,
    [member, at, data])
  const inserted = await client.query(
    `INSERT INTO library.collection_items (membership_id, collection_id, personal_place_id, position, added_at)
     SELECT $1, $2, p.id, s.pos, $3 FROM jsonb_to_recordset($4) s(id uuid, pos int)
     JOIN library.personal_places p ON p.membership_id = $1 AND p.copied_share_item_id = s.id`,
    [member, target, at, JSON.stringify(items.map(({ id, position }) => ({ id, pos: position })))])
  if (inserted.rowCount !== items.length) throw new Error('invalid-shared-item-count')
}
