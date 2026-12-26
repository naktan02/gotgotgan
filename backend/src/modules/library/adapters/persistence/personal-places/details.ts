import type { PersonalPlace } from '../../../application/personal-places/commands.js'

export const detailsJoin = 'LEFT JOIN search.library_places_v1 d ON d.place_id = p.canonical_place_id'
export const ownerFields = `p.id, coalesce(p.display_name, d.display_name) AS name, p.note,
  p.canonical_place_id AS "canonicalPlaceId", p.private_rating::float8 AS "privateRating",
  ARRAY(SELECT t.tag_id FROM library.personal_place_tags t
    WHERE t.membership_id = p.membership_id AND t.personal_place_id = p.id ORDER BY t.tag_id) AS "privateTagIds",
  coalesce(p.address, d.area_label) AS address, coalesce(p.category, d.primary_taxonomy_label) AS category,
  CASE WHEN coalesce(p.location,d.location) IS NOT NULL THEN jsonb_build_object(
    'latitude', ST_Y(coalesce(p.location,d.location)), 'longitude', ST_X(coalesce(p.location,d.location))
  ) END AS location,
  CASE WHEN p.canonical_place_id IS NULL THEN p.private_revision END AS "privateRevision"`

export function ownerPlace(row: PersonalPlace): PersonalPlace {
  const { address, category, location, privateRevision, menus, menuPrices, providers, ...place } = row
  return {
    ...place, ...(menus?.length ? { menus } : {}), ...(menuPrices?.length ? { menuPrices } : {}),
    ...(providers?.length ? { providers } : {}), ...(privateRevision ? { privateRevision } : {}),
    ...(address ? { address } : {}), ...(category ? { category } : {}), ...(location ? { location } : {}),
  }
}
