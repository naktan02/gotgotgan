import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { readCatalogAttributions, selectedCatalogAssertionIds, type CatalogAttribution } from '../../domain/catalog-attributions.js'

export type CanonicalCatalogProjection = Readonly<{
  placeId: string; revision: number; name: string; address: string | null
  location: Readonly<{ latitude: number; longitude: number }> | null
  publishedAt: string; policyVersion: string; taxonomyReferences: readonly unknown[]
}>
type SelectedSource = Readonly<{ sourceAssertionId?: string }>
export type CanonicalCatalogProfile = Readonly<{
  placeId: string; identityState: string; revision: number; policyVersion: string; publishedAt: string
  profile: Readonly<{
    displayName: SelectedSource & Readonly<{ value: Readonly<{ text: string }> }>
    formattedAddress: SelectedSource & Readonly<{ value: Readonly<{ text: string }> }> | null
    location: SelectedSource & Readonly<{ value: Readonly<{ latitude: number; longitude: number }> }> | null
    operationalStatus: SelectedSource & Readonly<{ value: Readonly<{ status: string }> }> | null
    phone?: SelectedSource | null
    website?: SelectedSource | null
    openingHours?: SelectedSource | null
    taxonomyAssignments: readonly (SelectedSource & Readonly<{ key: string; version: number; role: string }>)[]
    areaAssignments: readonly (SelectedSource & Readonly<{ key: string; version: number; role: string }>)[]
  }>
}>
type Database = Pick<Pool | PoolClient, 'query'>

/** Rebuildable search data. Canonical profile revisions, not capture timestamps, order updates. */
export class PostgresCanonicalCatalogProjection {
  constructor(private readonly pool: Pool, private readonly readAttributions?: (
    assertionIds: readonly string[], database: Database,
  ) => Promise<readonly CatalogAttribution[]>) {}

  async requestRepair(placeId: string, database: Database = this.pool): Promise<void> {
    await database.query(`INSERT INTO search.catalog_projection_repairs (place_id,generation) VALUES ($1::uuid,$2::uuid)
      ON CONFLICT (place_id) DO UPDATE SET generation=EXCLUDED.generation,requested_at=now()`, [placeId, randomUUID()])
  }

  /** Compatibility input cannot safely express a rich canonical profile. */
  async project(input: CanonicalCatalogProjection): Promise<'projected' | 'skipped'> {
    if (input.policyVersion !== 'import-minimum-place-profile.v1' || input.taxonomyReferences.length > 0) return 'skipped'
    return this.write({ ...input, taxonomy: [], areas: [], operationalStatus: null, evidenceStatus: 'unverified', attributions: [] }, this.pool)
  }

  async projectProfile(input: CanonicalCatalogProfile, database: Database = this.pool): Promise<'projected' | 'skipped'> {
    if (input.identityState !== 'active' || input.profile.taxonomyAssignments.length > 32) return 'skipped'
    const profile = input.profile
    const assertionIds = selectedCatalogAssertionIds(profile)
    const attributions = readCatalogAttributions(await this.readAttributions?.(assertionIds, database) ?? [])
    return this.write({
      placeId: input.placeId, revision: input.revision, name: input.profile.displayName.value.text,
      address: input.profile.formattedAddress?.value.text ?? null, location: input.profile.location?.value ?? null,
      publishedAt: input.publishedAt, taxonomy: input.profile.taxonomyAssignments, areas: input.profile.areaAssignments,
      operationalStatus: input.profile.operationalStatus?.value.status ?? null,
      evidenceStatus: input.policyVersion === 'import-minimum-place-profile.v1' ? 'unverified' : 'verified',
      attributions,
    }, database)
  }

  /** A page and its checkpoint commit together; failures preserve the previous durable position. */
  async rebuild(readProfiles: (placeIds: readonly string[], database: Database) => Promise<readonly CanonicalCatalogProfile[]>, options: Readonly<{ fromStart?: boolean }> = {}) {
    let projected = 0
    let skipped = 0
    let afterSequence = '0'
    let fromStart = options.fromStart === true
    for (;;) {
      const client = await this.pool.connect()
      try {
        await client.query('BEGIN')
        await client.query(`INSERT INTO search.catalog_projection_checkpoints (consumer_key) VALUES ('canonical-catalog.v1') ON CONFLICT DO NOTHING`)
        afterSequence = (await client.query<{ after_sequence: string }>(
          `SELECT after_sequence::text FROM search.catalog_projection_checkpoints WHERE consumer_key='canonical-catalog.v1' FOR UPDATE`,
        )).rows[0]!.after_sequence
        if (fromStart) {
          await client.query(`UPDATE search.catalog_projection_checkpoints SET after_sequence=0,updated_at=now()
            WHERE consumer_key='canonical-catalog.v1'`)
          afterSequence = '0'
        }
        // Copy a committed page, then release the feed fence before taking canonical row locks.
        await client.query('SAVEPOINT catalog_feed_fence')
        await client.query('SELECT search.lock_catalog_change_feed()')
        const changes = (await client.query<{ sequence: string; canonical_place_id: string }>(
          `SELECT sequence::text,canonical_place_id FROM places.canonical_place_catalog_changes AS c
           WHERE c.sequence > $1::bigint ORDER BY c.sequence LIMIT 250`, [afterSequence],
        )).rows
        await client.query('ROLLBACK TO SAVEPOINT catalog_feed_fence')
        await client.query('RELEASE SAVEPOINT catalog_feed_fence')
        const repairs = (await client.query<{ place_id: string; generation: string }>(
          'SELECT place_id,generation FROM search.catalog_projection_repairs ORDER BY requested_at,place_id LIMIT 250',
        )).rows
        if (changes.length === 0 && repairs.length === 0) {
          await client.query('COMMIT')
          return { projected, skipped, afterSequence }
        }
        const profiles = await readProfiles([...new Set([...changes.map((change) => change.canonical_place_id), ...repairs.map((repair) => repair.place_id)])], client)
        let pageProjected = 0
        // Match merge's canonical UUID row-lock order before Search INSERT guards take SHARE locks.
        for (const profile of [...profiles].sort((left, right) => {
          const leftId = left.placeId.toLowerCase(), rightId = right.placeId.toLowerCase()
          return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
        })) {
          if (await this.projectProfile(profile, client) === 'projected') pageProjected += 1
        }
        afterSequence = changes.at(-1)?.sequence ?? afterSequence
        for (const repair of repairs) {
          await client.query('DELETE FROM search.catalog_projection_repairs WHERE place_id=$1::uuid AND generation=$2::uuid', [repair.place_id, repair.generation])
        }
        await client.query(`UPDATE search.catalog_projection_checkpoints SET after_sequence=$1::bigint,updated_at=now()
          WHERE consumer_key='canonical-catalog.v1'`, [afterSequence])
        await client.query('COMMIT')
        fromStart = false
        projected += pageProjected
        skipped += profiles.length - pageProjected
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally { client.release() }
    }
  }

  private async write(input: Readonly<{
    placeId: string; revision: number; name: string; address: string | null
    location: Readonly<{ latitude: number; longitude: number }> | null; publishedAt: string
    taxonomy: readonly Readonly<{ key: string; version: number; role: string }>[]
    areas: readonly Readonly<{ key: string; version: number; role: string }>[]
    operationalStatus: string | null; evidenceStatus: string; attributions: readonly CatalogAttribution[]
  }>, database: Database): Promise<'projected' | 'skipped'> {
    if (!Number.isSafeInteger(input.revision) || input.revision < 1 || input.name.trim().length === 0 || input.name.length > 300 ||
      input.taxonomy.length > 32) throw new Error('Invalid catalog projection')
    const eligibleNames = (await database.query<{ name: string }>(
      `SELECT DISTINCT assertion.text_value AS name FROM places.canonical_place_fact_assertion_batches AS batch
       JOIN places.canonical_place_fact_assertions AS assertion ON assertion.batch_id=batch.id
       JOIN places.provider_place_identities AS identity ON identity.provider_key=batch.provider_key AND identity.external_place_id=batch.external_place_id
       WHERE batch.subject_kind='provider-identity' AND batch.rights_profile_key='basic-place-disclosure.v1'
         AND identity.canonical_place_id=$1::uuid AND assertion.fact_kind='name' AND assertion.text_value IS NOT NULL ORDER BY assertion.text_value`, [input.placeId],
    )).rows.map((row) => row.name)
    const taxonomy = input.taxonomy.length === 0 ? [] : (await database.query<{ key: string; version: number; kind: string; label: string; role: string }>(
      `SELECT assignment.key,assignment.version,assignment.role,node.kind,node.label
       FROM jsonb_to_recordset($1::jsonb) AS assignment(key text,version integer,role text)
       JOIN taxonomy.node_versions AS node ON node.node_key=assignment.key AND node.version=assignment.version`, [JSON.stringify(input.taxonomy)],
    )).rows
    if (taxonomy.length !== input.taxonomy.length) throw new Error('Canonical taxonomy version unavailable')
    const primaryTaxonomy = taxonomy.find((item) => item.role === 'primary')
    const primaryArea = input.areas.find((item) => item.role === 'primary')
    const areaLabel = primaryArea === undefined ? null : (await database.query<{ label: string }>(
      `SELECT localized_names->>default_language_tag AS label FROM areas.area_node_versions WHERE area_key=$1 AND version=$2`, [primaryArea.key, primaryArea.version],
    )).rows[0]?.label
    if (primaryArea !== undefined && areaLabel === undefined) throw new Error('Canonical area version unavailable')
    const searchText = [...new Set([input.name, input.address, areaLabel, ...taxonomy.map((item) => item.label), ...eligibleNames]
      .filter((value): value is string => Boolean(value)))].join(' ').normalize('NFKC').toLocaleLowerCase()
    const result = await database.query(
      `INSERT INTO search.place_documents
       (place_id,source_version,canonical_profile_revision,display_name,area_label,search_text,location,
        primary_taxonomy_key,primary_taxonomy_label,taxonomy_keys,evidence_status,projected_at,taxonomy_references,area_key,area_version,operational_status,attributions)
       VALUES ($1::uuid,$2,$2,$3,$4,$5,
         CASE WHEN $6::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($7::float8,$6::float8),4326) END,
         $8,$9,$10::text[],$11,$12::timestamptz,$13::jsonb,$14,$15,$16,$17::jsonb)
       ON CONFLICT (place_id) DO UPDATE SET source_version=EXCLUDED.source_version,
         canonical_profile_revision=EXCLUDED.canonical_profile_revision,display_name=EXCLUDED.display_name,
         area_label=EXCLUDED.area_label,search_text=EXCLUDED.search_text,location=EXCLUDED.location,
         primary_taxonomy_key=EXCLUDED.primary_taxonomy_key,primary_taxonomy_label=EXCLUDED.primary_taxonomy_label,
         taxonomy_keys=EXCLUDED.taxonomy_keys,evidence_status=EXCLUDED.evidence_status,projected_at=EXCLUDED.projected_at,
         taxonomy_references=EXCLUDED.taxonomy_references,area_key=EXCLUDED.area_key,area_version=EXCLUDED.area_version,operational_status=EXCLUDED.operational_status,attributions=EXCLUDED.attributions
       WHERE search.place_documents.canonical_profile_revision IS NULL OR search.place_documents.canonical_profile_revision<=EXCLUDED.canonical_profile_revision`,
      [input.placeId, input.revision, input.name, areaLabel ?? null, searchText, input.location?.latitude ?? null, input.location?.longitude ?? null,
        primaryTaxonomy?.key ?? null, primaryTaxonomy?.label ?? null, taxonomy.map((item) => item.key), input.evidenceStatus, input.publishedAt,
        JSON.stringify(taxonomy.map(({ key, version, kind }) => ({ key, version, kind }))), primaryArea?.key ?? null, primaryArea?.version ?? null, input.operationalStatus, JSON.stringify(input.attributions)],
    )
    return result.rowCount === 0 ? 'skipped' : 'projected'
  }
}
