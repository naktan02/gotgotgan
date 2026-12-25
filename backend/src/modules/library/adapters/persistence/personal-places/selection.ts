import type { PoolClient } from 'pg'

import type { PersonalPlaceChange, PersonalPlaceSelection } from '../../../application/personal-places/commands.js'

export async function changeSelection(
  client: PoolClient,
  input: PersonalPlaceChange & PersonalPlaceSelection,
) {
  const restoring = input.kind === 'restore'
  const { memberId, occurredAt } = input.context
  if (input.kind === 'include') {
    // A previously excluded item must go through explicit restoration.
    const included = await client.query(
      `WITH selection AS (
         SELECT p.id, s.ordinal
         FROM unnest($3::uuid[]) WITH ORDINALITY AS s(id, ordinal)
         JOIN library.personal_places p ON p.id = s.id AND p.membership_id = $1::uuid
         WHERE p.canonical_place_id IS NULL AND NOT EXISTS (
           SELECT 1 FROM library.collection_items i
           WHERE i.collection_id = $2::uuid AND i.personal_place_id = p.id
         )
       )
       INSERT INTO library.collection_items
         (collection_id, membership_id, personal_place_id, position, added_at)
       SELECT $2::uuid, $1::uuid, id, (
         SELECT coalesce(max(position), -1) FROM library.collection_items
         WHERE collection_id = $2::uuid
       ) + ordinal, $4::timestamptz FROM selection
       WHERE (SELECT count(DISTINCT id) FROM selection) = cardinality($3::uuid[])`,
      [memberId, input.collectionId, input.placeIds, occurredAt],
    )
    return included.rowCount === input.placeIds.length
      ? { added: input.placeIds, removed: [], review: [] }
      : undefined
  }
  const selected = await client.query(
    `WITH selection AS (
       SELECT i.personal_place_id, s.ordinal
       FROM unnest($3::uuid[]) WITH ORDINALITY AS s(id, ordinal)
       JOIN library.collection_items i ON i.personal_place_id = s.id
       WHERE i.membership_id = $1::uuid AND i.collection_id = $2::uuid
         AND i.canonical_place_id IS NULL AND (i.excluded_at IS NOT NULL) = $4::boolean
     ), valid AS (
       SELECT (count(DISTINCT personal_place_id) = cardinality($3::uuid[])) AS ok FROM selection
     )
     UPDATE library.collection_items i
     SET excluded_at = CASE WHEN $4 THEN NULL ELSE $5::timestamptz END,
         added_at = CASE WHEN $4 THEN $5::timestamptz ELSE added_at END,
         position = CASE WHEN $4 THEN (
           SELECT coalesce(max(position), -1) FROM library.collection_items
           WHERE collection_id = $2::uuid
         ) + s.ordinal END
     FROM selection s, valid
     WHERE valid.ok AND i.collection_id = $2::uuid AND i.personal_place_id = s.personal_place_id`,
    [memberId, input.collectionId, input.placeIds, restoring, occurredAt],
  )
  if (selected.rowCount !== input.placeIds.length) return undefined
  return {
    added: restoring ? input.placeIds : [],
    removed: restoring ? [] : input.placeIds,
    review: [],
  }
}
