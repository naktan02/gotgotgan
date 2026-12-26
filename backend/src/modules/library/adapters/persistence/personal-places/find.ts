import type { Pool } from 'pg'

import { personalPlacePage } from '../../../application/library-cursor.js'
import type { FindRequest, PersonalPlace, PersonalPlaces, SearchFilters } from '../../../application/personal-places/commands.js'
import { menuKey } from './menus.js'

type Find = Extract<Parameters<PersonalPlaces['search']>[0], FindRequest>
export const detailsJoin = 'LEFT JOIN search.library_places_v1 d ON d.place_id = p.canonical_place_id'

// The same predicate is used to preview a selection and to compose a private list.
// Only placeholder positions and fixed SQL fragments enter the statement.
export function placeConditions(filters: SearchFilters, values: unknown[]) {
  const bind = (value: unknown) => '$' + values.push(value)
  const terms = ['p.membership_id = $1::uuid']
  const contains = (expr: string, raw: string) => {
    const key = bind(menuKey(raw))
    return `strpos(regexp_replace(lower(normalize(${expr}, NFKC)), '[[:space:]]+', '', 'g'), ${key}) > 0`
  }
  if (filters.text) terms.push(contains("concat_ws(' ', p.display_name, d.display_name, p.note)", filters.text))
  if (filters.region) terms.push(contains("concat_ws(' ', p.address, d.area_label)", filters.region))
  if (filters.category) terms.push(contains(
    "concat_ws(' ', p.category, d.primary_taxonomy_label, array_to_string(d.taxonomy_keys, ' '))", filters.category))
  if (filters.menu) terms.push(`EXISTS (SELECT 1 FROM library.personal_place_menus m
    WHERE m.membership_id = p.membership_id AND m.personal_place_id = p.id
      AND m.label_key = ${bind(menuKey(filters.menu))})`)
  if (filters.tagIds) {
    const ids = bind(filters.tagIds)
    terms.push(`NOT EXISTS (SELECT 1 FROM unnest(${ids}::uuid[]) t(id)
      WHERE NOT EXISTS (SELECT 1 FROM library.place_tags c
        WHERE c.membership_id = p.membership_id AND c.canonical_place_id = p.canonical_place_id AND c.tag_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM library.personal_place_tags a
        WHERE a.membership_id = p.membership_id AND a.personal_place_id = p.id AND a.tag_id = t.id))`)
  }
  if (filters.minRating !== undefined) terms.push(`coalesce((SELECT r.personal_rating FROM library.place_preferences r
    WHERE r.membership_id = p.membership_id AND r.canonical_place_id = p.canonical_place_id), p.private_rating)
    >= ${bind(filters.minRating)}`)
  if (filters.visited !== undefined || filters.minVisits) {
    const visits = `FROM visits.library_visits_v1 v WHERE v.membership_id = p.membership_id
      AND (v.personal_place_id = p.id OR v.canonical_place_id = p.canonical_place_id)`
    if (filters.visited !== undefined) terms.push(`${filters.visited ? '' : 'NOT '}EXISTS (SELECT 1 ${visits})`)
    if (filters.minVisits) terms.push(`(SELECT count(*) ${visits}) >= ${bind(filters.minVisits)}`)
  }
  if (filters.near) {
    const { latitude, longitude, meters } = filters.near
    const ref = `ST_SetSRID(ST_MakePoint(${bind(longitude)}, ${bind(latitude)}),4326)::geography`
    const radius = bind(meters)
    terms.push(`(ST_DWithin(p.location::geography, ${ref}, ${radius})
      OR (p.location IS NULL AND ST_DWithin(d.location::geography, ${ref}, ${radius})))`)
  }
  return terms
}

export async function findPlaces(pool: Pool, input: Find) {
  const { memberId, filters, order = 'newest', matchLists = 'any' } = input
  const collectionIds = input.collectionIds ? [...input.collectionIds].sort() : undefined
  const page = personalPlacePage(input, {
    memberId, scope: input.scope, filters: { ...filters, tagIds: filters.tagIds?.slice().sort() },
    order, matchLists, collectionIds,
  })
  const values: unknown[] = [memberId, page.limit + 1]
  const terms = placeConditions(filters, values)
  const active = `FROM library.collection_items i WHERE i.membership_id = p.membership_id
    AND i.personal_place_id = p.id AND i.excluded_at IS NULL`
  const lists = collectionIds ? ` AND i.collection_id = ANY($${values.push(collectionIds)}::uuid[])` : ''
  terms.push(collectionIds && matchLists === 'all'
    ? `(SELECT count(*) ${active}${lists}) = $${values.push(collectionIds.length)}`
    : `EXISTS (SELECT 1 ${active}${lists})`)
  const ascending = order === 'oldest'
  const direction = ascending ? 'ASC' : 'DESC'
  if (page.after) terms.push(`(p.created_at, p.id) ${ascending ? '>' : '<'} (
    SELECT created_at, id FROM library.personal_places WHERE membership_id = $1 AND id = $${values.push(page.after)}
  )`)
  const { rows } = await pool.query<PersonalPlace>(
    `SELECT p.id, coalesce(p.display_name, d.display_name) AS name, p.note,
            p.canonical_place_id AS "canonicalPlaceId", p.private_rating::float8 AS "privateRating",
            ARRAY(SELECT t.tag_id FROM library.personal_place_tags t
              WHERE t.membership_id = p.membership_id AND t.personal_place_id = p.id ORDER BY t.tag_id) AS "privateTagIds",
            coalesce(p.address, d.area_label) AS address, coalesce(p.category, d.primary_taxonomy_label) AS category,
            CASE WHEN coalesce(p.location,d.location) IS NOT NULL THEN jsonb_build_object(
              'latitude', ST_Y(coalesce(p.location,d.location)), 'longitude', ST_X(coalesce(p.location,d.location))
            ) END AS location
     FROM library.personal_places p ${detailsJoin}
     WHERE ${terms.join(' AND ')}
     ORDER BY p.created_at ${direction}, p.id ${direction} LIMIT $2`, values,
  )
  return {
    items: rows.slice(0, page.limit).map(({ address, category, location, ...item }) => ({
      ...item, ...(address ? { address } : {}), ...(category ? { category } : {}), ...(location ? { location } : {}),
    })),
    ...(rows.length > page.limit ? { nextCursor: page.next(rows[page.limit - 1]!.id) } : {}),
  }
}
