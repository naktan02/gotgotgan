import type { PoolClient } from 'pg'
import type { PersonalPlaceChange } from '../../../application/personal-places/commands.js'

// Canonical ratings and tags already have their own versioned command paths.
export async function classifyPlace(client: PoolClient, input: Extract<PersonalPlaceChange, { kind: 'classify' }>) {
  const { context: { memberId }, collectionId, placeId, tagIds, rating } = input
  const tags = await client.query(
    'SELECT id FROM library.tags WHERE owner_membership_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR SHARE',
    [memberId, tagIds],
  )
  if (tags.rowCount !== tagIds.length) return
  const updated = await client.query(
    `UPDATE library.personal_places p SET private_rating = $4
     WHERE p.membership_id = $1 AND p.id = $2 AND p.canonical_place_id IS NULL
       AND EXISTS (SELECT 1 FROM library.collection_items i WHERE i.collection_id = $3
        AND i.membership_id = p.membership_id AND i.personal_place_id = p.id AND i.excluded_at IS NULL)`,
    [memberId, placeId, collectionId, rating],
  )
  if (!updated.rowCount) return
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
