import type { Pool, PoolClient } from 'pg'

import { personalPlacePage } from '../../../application/library-cursor.js'
import type {
  PersonalMenuChange, PersonalPlace, PersonalPlaceChange, PersonalPlaces,
} from '../../../application/personal-places/commands.js'

export function menuKey(label: string) {
  return label.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')
}

export async function changePersonalMenu(client: PoolClient, input: PersonalPlaceChange & PersonalMenuChange) {
  const { memberId, occurredAt } = input.context
  const label = input.label.trim()
  const key = menuKey(label)
  if (!key || key.length > 160 || label.length > 160) return
  const target = await client.query(
    `SELECT p.id FROM library.personal_places p
     JOIN library.collection_items i ON i.membership_id = p.membership_id AND i.personal_place_id = p.id
     WHERE p.membership_id = $1::uuid AND p.id = $2::uuid AND i.collection_id = $3::uuid
       AND i.excluded_at IS NULL
     FOR UPDATE OF p`,
    [memberId, input.placeId, input.collectionId],
  )
  if (!target.rowCount) return
  const identity = [memberId, input.placeId, key]
  if (input.kind === 'confirm-menu') {
    await client.query(
      `INSERT INTO library.personal_place_menus (membership_id, personal_place_id, label_key, label, confirmed_at, price_krw)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (membership_id, label_key, personal_place_id)
       DO UPDATE SET label = EXCLUDED.label, confirmed_at = EXCLUDED.confirmed_at,
         price_krw = coalesce(EXCLUDED.price_krw, personal_place_menus.price_krw)
       WHERE personal_place_menus.confirmed_at <= EXCLUDED.confirmed_at`,
      [...identity, label, occurredAt, input.priceKrw ?? null],
    )
  } else {
    await client.query(
      'DELETE FROM library.personal_place_menus WHERE membership_id = $1 AND personal_place_id = $2 AND label_key = $3',
      identity,
    )
  }
  return { added: [], removed: [], review: [] }
}

export async function searchPersonalMenus(
  pool: Pool, input: Extract<Parameters<PersonalPlaces['search']>[0], { scope: 'menu' }>,
) {
  const { memberId, inCollectionId, scope } = input
  const query = menuKey(input.query)
  const page = personalPlacePage(input, { memberId, inCollectionId, scope, query })
  const { rows } = await pool.query<PersonalPlace & { label: string; confirmed_at: Date }>(
    `SELECT p.id, p.display_name AS name, p.note, p.canonical_place_id AS "canonicalPlaceId",
            m.label, m.confirmed_at
     FROM library.personal_place_menus m
     JOIN library.personal_places p ON p.membership_id = m.membership_id AND p.id = m.personal_place_id
     WHERE m.membership_id = $1::uuid AND m.label_key = $2
       AND EXISTS (
         SELECT 1 FROM library.collection_items i
         WHERE i.membership_id = m.membership_id AND i.personal_place_id = m.personal_place_id
           AND i.excluded_at IS NULL AND ($4::uuid IS NULL OR i.collection_id = $4)
       )
       AND ($5::uuid IS NULL OR (p.created_at, p.id) < (
         SELECT created_at, id FROM library.personal_places WHERE membership_id = $1 AND id = $5
       ))
     ORDER BY p.created_at DESC, p.id DESC LIMIT $3`,
    [memberId, query, page.limit + 1, inCollectionId ?? null, page.after],
  )
  return {
    items: rows.slice(0, page.limit).map(({ label, confirmed_at, ...place }) => ({
      ...place, matchedMenu: { label, confirmedAt: confirmed_at.toISOString() },
    })),
    ...(rows.length > page.limit ? { nextCursor: page.next(rows[page.limit - 1]!.id) } : {}),
  }
}
