import type { Pool, PoolClient } from 'pg'

import type {
  CanonicalAssertionAppendAttempt, CanonicalAssertionAppendStoreResult,
  CanonicalPlaceKnowledgeStore, CanonicalProfilePublishAttempt,
} from '../../application/ports/catalog-place-knowledge-store.js'
import type {
  CanonicalCurrentProfile, CanonicalFact, CanonicalPlaceProfileContent,
  CanonicalProfilePublishRejection, CanonicalProfilePublishResult,
} from '../../domain/catalog-place-knowledge.js'
import { fingerprint } from '../../application/fingerprint.js'
import { readCanonicalCurrentProfiles } from './canonical-knowledge/current-profile.js'

export type CanonicalPublicationPolicy = Readonly<{
  rightsProfileKeys: readonly string[]
  allowMedia?: boolean
}>
export type CanonicalKnowledgeStoreOptions = Readonly<{
  publicationPolicies: Readonly<Record<string, CanonicalPublicationPolicy>>
  now?: () => Date
}>
const defaultOptions: CanonicalKnowledgeStoreOptions = {
  publicationPolicies: { 'korean-public-catalog.v1': { rightsProfileKeys: ['korean-public-basic.v1'] } },
}

/** Public selections require an explicit, versioned disclosure policy; evidence stays immutable. */
export class PostgresCanonicalPlaceKnowledgeStore implements CanonicalPlaceKnowledgeStore {
  private readonly options: CanonicalKnowledgeStoreOptions
  constructor(private readonly pool: Pool, options: CanonicalKnowledgeStoreOptions = defaultOptions) {
    this.options = structuredClone({ publicationPolicies: options.publicationPolicies })
    this.options = { ...this.options, now: options.now ?? (() => new Date()) }
  }

  async readFactSources(assertionIds: readonly string[], database: Pick<Pool | PoolClient, 'query'> = this.pool) {
    const ids = [...new Set(assertionIds)]
    if (ids.length === 0) return []
    // One 100-profile attribution page has at most 13,500 selected scalar/taxonomy/area facts.
    if (ids.length > 16_384) throw new Error('Canonical fact source read exceeds its bound')
    const rows = (await database.query<{ id: string; source_observation_id: string; rights_profile_key: string }>(
      `SELECT assertion.id,batch.source_observation_id,batch.rights_profile_key
       FROM places.canonical_place_fact_assertions AS assertion
       JOIN places.canonical_place_fact_assertion_batches AS batch ON batch.id=assertion.batch_id
       WHERE assertion.id=ANY($1::uuid[])`, [ids],
    )).rows
    if (rows.length !== ids.length) throw new Error('Selected canonical fact source is unavailable')
    const sources = new Map(rows.map(row => [row.id, row]))
    return ids.map(id => {
      const row = sources.get(id)!
      return { sourceObservationId: row.source_observation_id, rightsProfileKey: row.rights_profile_key }
    })
  }

  readCurrentProfiles(placeIds: readonly string[], database: Pick<Pool | PoolClient, 'query'> = this.pool) {
    return readCanonicalCurrentProfiles(database, placeIds)
  }

  async readCurrentProfile(placeId: string) {
    const currentProfile = (await this.readCurrentProfiles([placeId]))[0]
    return currentProfile === undefined
      ? { status: 'not-found' as const, placeId }
      : { status: 'available' as const, currentProfile }
  }

  async appendAssertions(attempt: CanonicalAssertionAppendAttempt): Promise<CanonicalAssertionAppendStoreResult> {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`catalog-assertion:${attempt.batchId}`])
      const previous = (await client.query<{ fingerprint: string }>(
        'SELECT fingerprint FROM places.canonical_place_fact_assertion_batches WHERE id=$1::uuid', [attempt.batchId],
      )).rows[0]
      if (previous !== undefined) {
        const assertionIds = (await client.query<{ id: string }>(
          'SELECT id FROM places.canonical_place_fact_assertions WHERE batch_id=$1::uuid ORDER BY id', [attempt.batchId],
        )).rows.map(({ id }) => id)
        await client.query('COMMIT')
        return previous.fingerprint !== attempt.fingerprint
          ? { outcome: 'rejected', batchId: attempt.batchId, rejection: { code: 'batch-id-reused' } }
          : { outcome: 'accepted', batchId: attempt.batchId, status: 'replayed', fingerprint: attempt.fingerprint, assertionIds }
      }
      const first = attempt.assertions[0]!
      const subject = first.subject
      const available = subject.kind === 'canonical-place'
        ? await client.query('SELECT 1 FROM places.canonical_places WHERE id=$1::uuid AND status=\'active\' FOR SHARE', [subject.placeId])
        : await client.query(
          `SELECT 1 FROM places.provider_place_identities AS identity
           JOIN places.canonical_places AS place ON place.id=identity.canonical_place_id
           JOIN ingestion.source_observations AS observation ON observation.id=$3::uuid
             AND observation.provider_key=identity.provider_key AND observation.external_place_id=identity.external_place_id
           WHERE identity.provider_key=$1 AND identity.external_place_id=$2 AND place.status='active' FOR SHARE OF identity, place`,
          [subject.providerKey, subject.externalPlaceId, first.sourceObservationId],
        )
      const observation = await client.query('SELECT 1 FROM ingestion.source_observations WHERE id=$1::uuid', [first.sourceObservationId])
      if (available.rowCount !== 1 || observation.rowCount !== 1) {
        await client.query('ROLLBACK')
        return { outcome: 'rejected', batchId: attempt.batchId, rejection: { code: 'subject-unavailable', subject } }
      }
      await client.query(
        `INSERT INTO places.canonical_place_fact_assertion_batches
         (id,subject_kind,provider_key,external_place_id,canonical_place_id,source_observation_id,
          rights_profile_key,asserted_by_kind,asserted_by_reference,observed_at,fingerprint,recorded_at)
         VALUES ($1::uuid,$2,$3,$4,$5::uuid,$6::uuid,$7,$8,$9,$10::timestamptz,$11,$12::timestamptz)`,
        [attempt.batchId, subject.kind, subject.kind === 'provider-identity' ? subject.providerKey : null,
          subject.kind === 'provider-identity' ? subject.externalPlaceId : null,
          subject.kind === 'canonical-place' ? subject.placeId : null, first.sourceObservationId,
          first.rightsProfileKey, attempt.actor.kind, attempt.actor.reference, first.observedAt, attempt.fingerprint, attempt.recordedAt],
      )
      const assertionRows = attempt.assertions.map((assertion) => {
        const fact = assertion.fact
        return {
          id: assertion.assertionId, fact_kind: fact.kind,
          language_tag: fact.kind === 'name' || fact.kind === 'formatted-address' ? fact.value.languageTag ?? null : null,
          text_value: fact.kind === 'name' || fact.kind === 'formatted-address' ? fact.value.text
            : fact.kind === 'phone' ? fact.value.display : fact.kind === 'website' ? fact.value.uri : null,
          phone_e164_value: fact.kind === 'phone' ? fact.value.e164 ?? null : null,
          latitude: fact.kind === 'location' ? fact.value.latitude : null,
          longitude: fact.kind === 'location' ? fact.value.longitude : null,
          operational_status_value: fact.kind === 'operational-status' ? fact.value.status : null,
          opening_hours_value: fact.kind === 'opening-hours' ? fact.value : null,
          taxonomy_value: fact.kind === 'taxonomy' ? fact.value : null,
          area_value: fact.kind === 'area' ? fact.value : null,
          media_value: fact.kind === 'media' ? fact.value : null,
          confidence: assertion.confidence, fingerprint: fingerprint(assertion),
        }
      })
      await client.query(
        `INSERT INTO places.canonical_place_fact_assertions
         (id,batch_id,fact_kind,language_tag,text_value,phone_e164_value,location_value,
          operational_status_value,opening_hours_value,taxonomy_value,area_value,media_value,confidence,fingerprint,created_at)
         SELECT assertion.id,$1::uuid,assertion.fact_kind,assertion.language_tag,assertion.text_value,assertion.phone_e164_value,
           CASE WHEN assertion.latitude IS NULL THEN NULL
             ELSE ST_SetSRID(ST_MakePoint(assertion.longitude,assertion.latitude),4326)::geography END,
           assertion.operational_status_value,assertion.opening_hours_value,assertion.taxonomy_value,
           assertion.area_value,assertion.media_value,assertion.confidence,assertion.fingerprint,$3::timestamptz
         FROM jsonb_to_recordset($2::jsonb) AS assertion(
           id uuid,fact_kind text,language_tag text,text_value text,phone_e164_value text,latitude float8,longitude float8,
           operational_status_value text,opening_hours_value jsonb,taxonomy_value jsonb,area_value jsonb,media_value jsonb,
           confidence float8,fingerprint text)`,
        [attempt.batchId, JSON.stringify(assertionRows), attempt.recordedAt],
      )
      await client.query('COMMIT')
      return { outcome: 'accepted', batchId: attempt.batchId, status: 'recorded', fingerprint: attempt.fingerprint,
        assertionIds: attempt.assertions.map(({ assertionId }) => assertionId) }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally { client.release() }
  }

  async publishProfile(attempt: CanonicalProfilePublishAttempt): Promise<CanonicalProfilePublishResult> {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`catalog-profile:${attempt.commandId}`])
      const previous = (await client.query<{ operation_fingerprint: string; result: CanonicalProfilePublishResult }>(
        'SELECT operation_fingerprint,result FROM places.canonical_place_profile_operations WHERE operation_id=$1::uuid', [attempt.commandId],
      )).rows[0]
      if (previous !== undefined) {
        await client.query('COMMIT')
        if (previous.operation_fingerprint !== attempt.fingerprint) return rejected(attempt, { code: 'command-id-reused' })
        return previous.result.outcome === 'accepted' ? { ...previous.result, status: 'replayed' } : previous.result
      }
      const place = (await client.query<{ status: string; current_profile_revision: string | null; published_at: Date | null }>(
        `SELECT place.status,place.current_profile_revision,profile.published_at FROM places.canonical_places AS place
         LEFT JOIN places.canonical_place_profile_revisions AS profile ON profile.canonical_place_id=place.id
           AND profile.revision=place.current_profile_revision WHERE place.id=$1::uuid FOR UPDATE OF place`, [attempt.placeId],
      )).rows[0]
      const at = new Date(Math.max(this.options.now!().getTime(), (place?.published_at?.getTime() ?? 0) + 1)).toISOString()
      const fail = async (rejection: CanonicalProfilePublishRejection) => {
        const result = rejected(attempt, rejection)
        await writeReceipt(client, attempt, result, at)
        await client.query('COMMIT')
        return result
      }
      if (place?.status !== 'active') return await fail({ code: 'place-unavailable' })
      const currentRevision = place.current_profile_revision === null ? null : Number(place.current_profile_revision)
      if (currentRevision !== attempt.expectedRevision) return await fail({ code: 'revision-conflict', currentRevision })
      const policy = this.options.publicationPolicies[attempt.policyVersion]
      if (policy === undefined || (attempt.profile.media.length > 0 && policy.allowMedia !== true)) return await fail({ code: 'policy-unavailable' })
      const evidence = (await client.query<{ id: string; fact_kind: CanonicalFact['kind']; value: unknown; rights_profile_key: string }>(
        `SELECT assertion.id,assertion.fact_kind,batch.rights_profile_key,
           CASE assertion.fact_kind
             WHEN 'name' THEN jsonb_strip_nulls(jsonb_build_object('text',assertion.text_value,'languageTag',assertion.language_tag))
             WHEN 'formatted-address' THEN jsonb_strip_nulls(jsonb_build_object('text',assertion.text_value,'languageTag',assertion.language_tag))
             WHEN 'phone' THEN jsonb_strip_nulls(jsonb_build_object('display',assertion.text_value,'e164',assertion.phone_e164_value))
             WHEN 'website' THEN jsonb_build_object('uri',assertion.text_value)
             WHEN 'location' THEN jsonb_build_object('latitude',ST_Y(assertion.location_value::geometry),'longitude',ST_X(assertion.location_value::geometry))
             WHEN 'operational-status' THEN jsonb_build_object('status',assertion.operational_status_value)
             WHEN 'opening-hours' THEN assertion.opening_hours_value
             WHEN 'taxonomy' THEN assertion.taxonomy_value WHEN 'area' THEN assertion.area_value ELSE assertion.media_value END AS value
         FROM places.canonical_place_fact_assertions AS assertion
         JOIN places.canonical_place_fact_assertion_batches AS batch ON batch.id=assertion.batch_id
         WHERE assertion.id=ANY($2::uuid[]) AND
           ((batch.subject_kind='canonical-place' AND batch.canonical_place_id=$1::uuid) OR
            (batch.subject_kind='provider-identity' AND EXISTS (SELECT 1 FROM places.provider_place_identities AS identity
             WHERE identity.provider_key=batch.provider_key AND identity.external_place_id=batch.external_place_id AND identity.canonical_place_id=$1::uuid)))`,
        [attempt.placeId, attempt.evidenceAssertionIds],
      )).rows
      if (evidence.length !== attempt.evidenceAssertionIds.length) return await fail({ code: 'evidence-unavailable' })
      if (evidence.some((item) => !policy.rightsProfileKeys.includes(item.rights_profile_key))) return await fail({ code: 'policy-unavailable' })
      const selections = scalarSelections(attempt.profile)
      const required = [...selections, ...attempt.profile.taxonomyAssignments.map(({ sourceAssertionId, ...value }) => ({ kind: 'taxonomy' as const, sourceAssertionId, value })),
        ...attempt.profile.areaAssignments.map(({ sourceAssertionId, ...value }) => ({ kind: 'area' as const, sourceAssertionId, value }))]
      if (required.some((selected) => !evidence.some((item) => item.id === selected.sourceAssertionId &&
        item.fact_kind === selected.kind && fingerprint(item.value) === fingerprint(selected.value)))) return await fail({ code: 'evidence-unavailable' })
      const revision = (currentRevision ?? 0) + 1
      await client.query('SAVEPOINT profile_write')
      try {
        const profile = attempt.profile
        await client.query(
          `INSERT INTO places.canonical_place_profile_revisions
           (canonical_place_id,revision,operation_id,expected_previous_revision,display_name,display_name_language_tag,
            formatted_address,formatted_address_language_tag,location,phone,phone_e164,website_uri,operational_status,opening_hours,
            policy_version,rationale,published_by_kind,published_by_reference,published_at,fingerprint)
           VALUES ($1::uuid,$2,$3::uuid,$4,$5,$6,$7,$8,
             CASE WHEN $9::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($10::float8,$9::float8),4326)::geography END,
             $11,$12,$13,$14,$15::jsonb,$16,$17,$18,$19,$20::timestamptz,$21)`,
          [attempt.placeId, revision, attempt.commandId, currentRevision, profile.displayName.value.text, profile.displayName.value.languageTag ?? null,
            profile.formattedAddress?.value.text ?? null, profile.formattedAddress?.value.languageTag ?? null,
            profile.location?.value.latitude ?? null, profile.location?.value.longitude ?? null,
            profile.phone?.value.display ?? null, profile.phone?.value.e164 ?? null, profile.website?.value.uri ?? null,
            profile.operationalStatus?.value.status ?? null, profile.openingHours === null ? null : JSON.stringify(profile.openingHours.value),
            attempt.policyVersion, attempt.rationale, attempt.actor.kind, attempt.actor.reference, at, attempt.fingerprint],
        )
        await client.query(`INSERT INTO places.canonical_place_profile_evidence
          (canonical_place_id,profile_revision,fact_kind,assertion_id,evidence_role)
          SELECT $1::uuid,$2,evidence.fact_kind,evidence.assertion_id,evidence.evidence_role
          FROM unnest($3::text[],$4::uuid[],$5::text[]) AS evidence(fact_kind,assertion_id,evidence_role)`,
        [attempt.placeId, revision, evidence.map((item) => item.fact_kind), evidence.map((item) => item.id),
          evidence.map((item) => selections.some((selected) => selected.sourceAssertionId === item.id) ? 'selected' : 'supporting')])
        for (const [ordinal, item] of profile.taxonomyAssignments.entries()) {
          await client.query(`INSERT INTO places.canonical_place_profile_taxonomy
            (canonical_place_id,profile_revision,node_key,node_version,assignment_role,ordinal,source_assertion_id)
            VALUES ($1::uuid,$2,$3,$4,$5,$6,$7::uuid)`, [attempt.placeId, revision, item.key, item.version, item.role, ordinal, item.sourceAssertionId])
        }
        for (const [ordinal, item] of profile.areaAssignments.entries()) {
          await client.query(`INSERT INTO places.canonical_place_profile_areas
            (canonical_place_id,profile_revision,area_key,area_version,assignment_role,ordinal,source_assertion_id)
            VALUES ($1::uuid,$2,$3,$4,$5,$6,$7::uuid)`, [attempt.placeId, revision, item.key, item.version, item.role, ordinal, item.sourceAssertionId])
        }
        for (const [ordinal, item] of profile.media.entries()) {
          await client.query(`INSERT INTO places.canonical_place_profile_media
            (canonical_place_id,profile_revision,media_id,source_assertion_id,ordinal)
            VALUES ($1::uuid,$2,$3::uuid,$4::uuid,$5)`, [attempt.placeId, revision, item.mediaReferenceId, item.sourceAssertionId, ordinal])
        }
        const currentProfile: CanonicalCurrentProfile = { schemaVersion: 'catalog-current-profile.v1', placeId: attempt.placeId,
          identityState: 'active', revision, policyVersion: attempt.policyVersion, publishedAt: at,
          evidenceAssertionIds: attempt.evidenceAssertionIds, profile }
        const result: CanonicalProfilePublishResult = { schemaVersion: 'catalog-publish-profile-result.v1', outcome: 'accepted',
          commandId: attempt.commandId, status: 'applied', currentProfile }
        await writeReceipt(client, attempt, result, at)
        await client.query('SELECT places.activate_canonical_place_profile($1::uuid,$2,$3)', [attempt.placeId, currentRevision, revision])
        await client.query('COMMIT')
        return result
      } catch (error) {
        if (!['23503', '23514'].includes((error as { code?: string }).code ?? '')) throw error
        await client.query('ROLLBACK TO SAVEPOINT profile_write')
        return await fail({ code: 'evidence-unavailable' })
      }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally { client.release() }
  }
}

function scalarSelections(profile: CanonicalPlaceProfileContent) {
  return [ ['name', profile.displayName], ['formatted-address', profile.formattedAddress], ['location', profile.location],
    ['operational-status', profile.operationalStatus], ['phone', profile.phone], ['website', profile.website], ['opening-hours', profile.openingHours],
  ].flatMap(([kind, selected]) => selected === null ? [] : [{ kind: kind as CanonicalFact['kind'],
    ...(selected as { sourceAssertionId: string; value: unknown }) }])
}
function rejected(attempt: CanonicalProfilePublishAttempt, rejection: CanonicalProfilePublishRejection): CanonicalProfilePublishResult {
  return { schemaVersion: 'catalog-publish-profile-result.v1', outcome: 'rejected', commandId: attempt.commandId, rejection }
}
async function writeReceipt(client: PoolClient, attempt: CanonicalProfilePublishAttempt, result: CanonicalProfilePublishResult, at: string) {
  await client.query(`INSERT INTO places.canonical_place_profile_operations
    (operation_id,operation_fingerprint,canonical_place_id,expected_previous_revision,resulting_revision,outcome,acceptance_status,rejection_code,rationale,result,occurred_at)
    VALUES ($1::uuid,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::timestamptz)`,
  [attempt.commandId, attempt.fingerprint, attempt.placeId, attempt.expectedRevision,
    result.outcome === 'accepted' ? result.currentProfile.revision : null, result.outcome,
    result.outcome === 'accepted' ? 'applied' : null, result.outcome === 'rejected' ? result.rejection.code : null,
    attempt.rationale, JSON.stringify(result), at])
}
