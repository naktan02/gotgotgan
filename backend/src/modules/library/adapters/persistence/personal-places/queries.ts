import type { Pool } from 'pg'

import { collectionVersion } from '../../../application/collection-version.js'
import { personalPlacePage } from '../../../application/library-cursor.js'
import type { PersonalPlace, PersonalPlaces } from '../../../application/personal-places/commands.js'
import { InvalidLibraryCursorError } from '../../../domain/queries.js'
import { detailsJoin, ownerFields, ownerPlace } from './details.js'

const ownNotes = `FROM library.personal_import_notes n
  WHERE n.membership_id = p.membership_id AND n.personal_place_id = p.id`

const baseFields = `p.id, p.display_name AS name, p.note, p.canonical_place_id AS "canonicalPlaceId"`
const notesField = `
  (SELECT json_agg(json_build_object('provider', n.provider_key, 'kind', n.kind, 'text', n.body)
    ORDER BY n.recorded_at, n.kind, n.body_hash) ${ownNotes}) AS "importedNotes"`

function optionalNotes({ importedNotes, ...row }: PersonalPlace): PersonalPlace {
  return importedNotes ? { ...row, importedNotes } : row
}

export async function listPersonalPlaces(pool: Pool, input: Parameters<PersonalPlaces['list']>[0]) {
  const { memberId, collectionId, reviewIds, importPlanId } = input
  const review = reviewIds !== undefined
  const ids = reviewIds === 'all' || !reviewIds ? null : [...reviewIds].sort()
  const page = personalPlacePage(input, { memberId, collectionId, scope: review ? 'review' : 'list', ids, importPlanId })
  const key = review ? 'i.personal_place_id' : 'i.position'
  const conditions = review
    ? `i.excluded_at IS NOT NULL AND ($3::uuid IS NULL OR i.personal_place_id > $3)
       AND ($5::uuid[] IS NULL OR i.personal_place_id = ANY($5))
       AND ($6::uuid IS NULL OR EXISTS (
         SELECT 1 FROM library.personal_import_items r
         WHERE r.plan_id = $6 AND r.collection_id = i.collection_id
           AND r.personal_place_id = i.personal_place_id AND r.was_excluded
       ))`
    : 'i.excluded_at IS NULL AND i.position > coalesce($3::int, -1)'
  // Read the revision and a bounded page from one snapshot, including for an empty list.
  const result = await pool.query<PersonalPlace & { naverPlaceId: string | null; revision: string; key: string | number }>(
    `SELECT c.revision::text, page.key, ${ownerFields}, ${notesField},
       menu.menus, menu.prices AS "menuPrices",
       ARRAY(SELECT DISTINCT s.provider_key FROM library.personal_place_sources s
         WHERE s.membership_id = p.membership_id AND s.personal_place_id = p.id
           AND s.provider_key IN ('naver','google') ORDER BY s.provider_key) AS providers,
       (SELECT min(s.provider_place_id) FROM library.personal_place_sources s
         WHERE s.membership_id = p.membership_id AND s.personal_place_id = p.id AND s.provider_key = 'naver'
           AND s.provider_place_id ~ '^[0-9]{1,32}$') AS "naverPlaceId"
     FROM library.collections c
     LEFT JOIN LATERAL (
       SELECT i.personal_place_id, ${key} AS key
       FROM library.collection_items i
       WHERE i.collection_id = c.id AND ${conditions}
       ORDER BY ${key} LIMIT $4
     ) page ON true
     LEFT JOIN library.personal_places p
       ON p.membership_id = c.owner_membership_id AND p.id = page.personal_place_id
     ${detailsJoin}
     LEFT JOIN LATERAL (
       SELECT coalesce(array_agg(m.label ORDER BY m.label), '{}') AS menus,
         coalesce(json_agg(json_build_object('label', m.label, 'priceKrw', m.price_krw) ORDER BY m.label)
           FILTER (WHERE m.price_krw IS NOT NULL), '[]') AS prices
       FROM library.personal_place_menus m
       WHERE m.membership_id = p.membership_id AND m.personal_place_id = p.id
     ) menu ON true
     WHERE c.id = $1::uuid AND c.owner_membership_id = $2::uuid
     ORDER BY page.key`,
    [collectionId, memberId, page.after, page.limit + 1, ...(review ? [ids, importPlanId ?? null] : [])],
  )
  const revision = result.rows[0]?.revision
  if (revision === undefined) return undefined
  if (page.revision !== undefined && page.revision !== revision) {
    throw new InvalidLibraryCursorError('Collection changed. Reopen this list.')
  }
  return {
    version: collectionVersion(collectionId, revision),
    items: result.rows.slice(0, page.limit).flatMap(({ key, revision, naverPlaceId, ...item }) =>
      item.id === null ? [] : [{ ...ownerPlace(optionalNotes(item)), ...(naverPlaceId ? { naverPlaceId } : {}) }]),
    ...(result.rows.length > page.limit ? { nextCursor: page.next(result.rows[page.limit - 1]!.key, revision) } : {}),
  }
}

export async function searchPersonalPlaces(
  pool: Pool, input: Extract<Parameters<PersonalPlaces['search']>[0], { scope: 'history' | 'recommendations' }>,
) {
  const { memberId, scope } = input
  const query = input.query.trim()
  const page = personalPlacePage(input, { memberId, scope, query })
  const filters = ['p.membership_id = $1::uuid']
  const values: unknown[] = [memberId, page.limit + 1]
  if (scope === 'recommendations') filters.push(`EXISTS (
    SELECT 1 FROM library.collection_items i
    WHERE i.membership_id = p.membership_id AND i.personal_place_id = p.id AND i.excluded_at IS NULL
  )`)
  if (query) {
    const parameter = '$' + values.push(query)
    const direct = `strpos(lower(concat_ws(' ', p.display_name, p.note)), lower(${parameter})) > 0`
    filters.push(scope === 'history'
      ? `(${direct} OR EXISTS (SELECT 1 ${ownNotes} AND strpos(lower(n.body), lower(${parameter})) > 0))`
      : direct)
  }
  if (page.after !== null) filters.push(`(p.created_at, p.id) < (
    SELECT created_at, id FROM library.personal_places
    WHERE membership_id = $1::uuid AND id = $${values.push(page.after)}::uuid
  )`)
  const result = await pool.query<PersonalPlace>(
    `SELECT ${baseFields}${scope === 'history' ? ', ' + notesField : ''} FROM library.personal_places p
     WHERE ${filters.join(' AND ')}
     ORDER BY p.created_at DESC, p.id DESC LIMIT $2`,
    values,
  )
  return {
    items: result.rows.slice(0, page.limit).map(optionalNotes),
    ...(result.rows.length > page.limit ? { nextCursor: page.next(result.rows[page.limit - 1]!.id) } : {}),
  }
}
