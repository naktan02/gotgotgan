import type { PoolClient } from 'pg'
import type { PersonalPlaceChange } from '../../../application/personal-places/commands.js'

// Canonical ratings and tags already have their own versioned command paths.
export async function changePrivateDetails(client: PoolClient, input: Extract<PersonalPlaceChange, { kind: 'classify' | 'edit' }>) {
  const { context: { memberId }, collectionId, placeId } = input
  // One place can belong to multiple independently versioned collections.
  const { rows } = await client.query<{ private_revision: string }>(
    `SELECT p.private_revision FROM library.personal_places p
     JOIN library.collection_items i ON i.membership_id = p.membership_id AND i.personal_place_id = p.id
     WHERE p.membership_id = $1 AND p.id = $2 AND p.canonical_place_id IS NULL
       AND i.collection_id = $3 AND i.excluded_at IS NULL FOR UPDATE OF p`, [memberId, placeId, collectionId])
  if (!rows[0]) return
  if (rows[0].private_revision !== input.expectedPlaceRevision) return 'stale' as const
  if (input.kind === 'edit') {
    await client.query(
      `UPDATE library.personal_places SET display_name = $3, note = $4, address = $5, category = $6,
         location = CASE WHEN $7::float8 IS NOT NULL THEN ST_SetSRID(ST_MakePoint($7, $8), 4326) END
       WHERE membership_id = $1 AND id = $2`,
      [memberId, placeId, input.name, input.note, input.address, input.category,
        input.location?.longitude ?? null, input.location?.latitude ?? null])
    return { added: [], removed: [], review: [] }
  }
  const { tagIds, rating } = input
  const tags = await client.query(
    'SELECT id FROM library.tags WHERE owner_membership_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR SHARE',
    [memberId, tagIds],
  )
  if (tags.rowCount !== tagIds.length) return
  await client.query(
    'UPDATE library.personal_places SET private_rating = $3 WHERE membership_id = $1 AND id = $2',
    [memberId, placeId, rating],
  )
  await client.query(
    'DELETE FROM library.personal_place_tags WHERE membership_id = $1 AND personal_place_id = $2 AND tag_id <> ALL($3::uuid[])',
    [memberId, placeId, tagIds],
  )
  await client.query(
    `INSERT INTO library.personal_place_tags (membership_id, personal_place_id, tag_id)
     SELECT $1, $2, unnest($3::uuid[]) ON CONFLICT DO NOTHING`, [memberId, placeId, tagIds],
  )
  return { added: [], removed: [], review: [] }
}
