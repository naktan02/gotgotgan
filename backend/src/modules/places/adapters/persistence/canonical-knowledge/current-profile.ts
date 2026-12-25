import type { Pool, PoolClient } from 'pg'
import type { CanonicalCurrentProfile, CanonicalPlaceProfileContent } from '../../../domain/catalog-place-knowledge.js'

type Row = {
  place_id: string; status: CanonicalCurrentProfile['identityState']; revision: string; policy_version: string; published_at: Date
  display_name: string; display_name_language_tag: string | null; formatted_address: string | null; formatted_address_language_tag: string | null
  latitude: number | null; longitude: number | null; phone: string | null; phone_e164: string | null; website_uri: string | null
  operational_status: NonNullable<CanonicalPlaceProfileContent['operationalStatus']>['value']['status'] | null
  opening_hours: NonNullable<CanonicalPlaceProfileContent['openingHours']>['value'] | null
  selected: Record<string, string>; evidence_ids: string[]
  taxonomy: CanonicalPlaceProfileContent['taxonomyAssignments']; areas: CanonicalPlaceProfileContent['areaAssignments']; media: CanonicalPlaceProfileContent['media']
}

export async function readCanonicalCurrentProfiles(database: Pick<Pool | PoolClient, 'query'>, placeIds: readonly string[]): Promise<readonly CanonicalCurrentProfile[]> {
  if (placeIds.length === 0) return []
  if (placeIds.length > 2_000) throw new Error('Canonical profile read exceeds its bound')
  const rows = (await database.query<Row>(
    `SELECT profile.*,place.id AS place_id,place.status,
       ST_Y(profile.location::geometry) AS latitude,ST_X(profile.location::geometry) AS longitude,
       COALESCE((SELECT jsonb_object_agg(evidence.fact_kind,evidence.assertion_id)
         FROM places.canonical_place_profile_evidence AS evidence WHERE evidence.canonical_place_id=place.id
           AND evidence.profile_revision=profile.revision AND evidence.evidence_role='selected'),'{}'::jsonb) AS selected,
       ARRAY(SELECT evidence.assertion_id::text FROM places.canonical_place_profile_evidence AS evidence
         WHERE evidence.canonical_place_id=place.id AND evidence.profile_revision=profile.revision ORDER BY evidence.assertion_id) AS evidence_ids,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('key',node_key,'version',node_version,'role',assignment_role,'sourceAssertionId',source_assertion_id) ORDER BY ordinal)
         FROM places.canonical_place_profile_taxonomy WHERE canonical_place_id=place.id AND profile_revision=profile.revision),'[]'::jsonb) AS taxonomy,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('key',area_key,'version',area_version,'role',assignment_role,'sourceAssertionId',source_assertion_id) ORDER BY ordinal)
         FROM places.canonical_place_profile_areas WHERE canonical_place_id=place.id AND profile_revision=profile.revision),'[]'::jsonb) AS areas,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('mediaReferenceId',media_id,'sourceAssertionId',source_assertion_id) ORDER BY ordinal)
         FROM places.canonical_place_profile_media WHERE canonical_place_id=place.id AND profile_revision=profile.revision),'[]'::jsonb) AS media
     FROM places.canonical_places AS place JOIN places.canonical_place_profile_revisions AS profile
       ON profile.canonical_place_id=place.id AND profile.revision=place.current_profile_revision WHERE place.id=ANY($1::uuid[])`, [placeIds],
  )).rows
  return rows.map((row) => {
    function selected<T>(kind: string, value: T) {
      const sourceAssertionId = row.selected[kind]
      if (sourceAssertionId === undefined) throw new Error('Published canonical field lacks selected evidence')
      return { value, sourceAssertionId }
    }
    return {
      schemaVersion: 'catalog-current-profile.v1', placeId: row.place_id, identityState: row.status,
      revision: Number(row.revision), policyVersion: row.policy_version, publishedAt: row.published_at.toISOString(), evidenceAssertionIds: row.evidence_ids,
      profile: {
        displayName: selected('name', localized(row.display_name, row.display_name_language_tag)),
        formattedAddress: row.formatted_address === null ? null : selected('formatted-address', localized(row.formatted_address, row.formatted_address_language_tag)),
        location: row.latitude === null || row.longitude === null ? null : selected('location', { latitude: row.latitude, longitude: row.longitude }),
        operationalStatus: row.operational_status === null ? null : selected('operational-status', { status: row.operational_status }),
        phone: row.phone === null ? null : selected('phone', { display: row.phone, ...(row.phone_e164 === null ? {} : { e164: row.phone_e164 }) }),
        website: row.website_uri === null ? null : selected('website', { uri: row.website_uri }),
        openingHours: row.opening_hours === null ? null : selected('opening-hours', row.opening_hours),
        taxonomyAssignments: row.taxonomy, areaAssignments: row.areas, media: row.media,
      },
    }
  })
}
function localized(text: string, languageTag: string | null) { return { text, ...(languageTag === null ? {} : { languageTag }) } }
