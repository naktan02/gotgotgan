import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { startPreparedPlaceDatabase } from './support/prepared-place-database.mjs'

test('selected facts carry public source licenses through rebuild, both searches and reselection', { timeout: 180_000 }, async () => {
  const database = await startPreparedPlaceDatabase('gotgotgan-catalog-attributions')
  try {
    const { recordSourceObservation, PostgresIngestionStore } = await import('../../dist/modules/ingestion/index.js')
    const { createCanonicalPlaceKnowledge, PostgresCanonicalPlaceKnowledgeStore } = await import('../../dist/modules/places/index.js')
    const { PostgresLocalSearch } = await import('../../dist/modules/search/index.js')
    const { createCanonicalCatalogProjection } = await import('../../dist/entrypoints/catalog/canonical-catalog-projection.js')
    const { createPublicCatalogPublication } = await import('../../dist/entrypoints/catalog/public-catalog-publication.js')
    const at = '2026-10-02T00:00:00.000Z'
    const placeId = randomUUID()
    await database.pool.query('INSERT INTO places.canonical_places (id) VALUES ($1)', [placeId])
    await database.pool.query(`INSERT INTO taxonomy.node_versions
      (node_key,version,parent_key,label,kind,active,effective_at) VALUES ('fixture.culture',1,NULL,'문화시설','category',true,$1)`, [at])
    const ingestion = new PostgresIngestionStore(database.pool)
    const store = new PostgresCanonicalPlaceKnowledgeStore(database.pool, { publicationPolicies: {
      'fixture.attributions.v1': { rightsProfileKeys: ['korean-public-basic.v1', 'overture-basic.v1'] },
    } })
    const knowledge = createCanonicalPlaceKnowledge(store)
    const context = { actor: { kind: 'policy', reference: 'fixture.attributions.v1' } }
    async function fact(sourceKey, rightsProfileKey, fact, datasets = [], licenses = []) {
      const sourceObservationId = randomUUID()
      const externalPlaceId = randomUUID()
      await database.pool.query(`INSERT INTO places.provider_place_identities
        (provider_key,external_place_id,canonical_place_id,linked_by_decision_id,linked_at) VALUES ($1,$2,$3,$4,$5)`,
      [sourceKey, externalPlaceId, placeId, randomUUID(), at])
      await recordSourceObservation({ id: sourceObservationId, providerKey: sourceKey, externalPlaceId,
        acquisitionKind: 'documented-api', payloadChecksum: 'a'.repeat(64), parserVersion: 'fixture.v1', observedAt: at, acquiredAt: at,
        facts: { rights: { profileKey: rightsProfileKey, attribution: 'PRIVATE', licenseUrl: 'https://private.invalid/?key=PRIVATE' },
          attributes: { sourceDatasets: JSON.stringify(datasets), sourceLicenseIds: JSON.stringify(licenses) },
          phone: 'PRIVATE', captureReference: 'PRIVATE' }, confidence: 0.9, store: ingestion })
      const assertion = { assertionId: randomUUID(), subject: { kind: 'provider-identity', providerKey: sourceKey, externalPlaceId },
        fact, sourceObservationId, observedAt: at, confidence: 0.9, rightsProfileKey }
      assert.equal((await knowledge.assertFacts({ schemaVersion: 'catalog-fact-assertion-batch.v1', batchId: randomUUID(), recordedAt: at,
        assertions: [assertion] }, context)).outcome, 'accepted')
      return assertion
    }
    const name = await fact('kr-barrierfree-cultural', 'korean-public-basic.v1', { kind: 'name', value: { text: '출처 검증 문화시설', languageTag: 'ko' } })
    const location = await fact('kr-overture', 'overture-basic.v1', { kind: 'location', value: { latitude: 37.5, longitude: 127 } },
      ['Overture', 'meta'], ['CDLA-Permissive-2.0'])
    const category = await fact('kr-overture', 'overture-basic.v1', { kind: 'taxonomy', value: { key: 'fixture.culture', version: 1, role: 'primary' } },
      ['Overture', 'Foursquare'], ['CDLA-Permissive-2.0', 'Apache-2.0'])
    const supporting = await fact('kr-overture', 'overture-basic.v1', { kind: 'name', value: { text: 'PRIVATE' } },
      ['Overture', 'AllThePlaces'], ['CDLA-Permissive-2.0', 'CC0-1.0'])
    const profile = { displayName: { value: name.fact.value, sourceAssertionId: name.assertionId },
      location: { value: location.fact.value, sourceAssertionId: location.assertionId },
      formattedAddress: null, phone: null, website: null, operationalStatus: null, openingHours: null,
      taxonomyAssignments: [{ ...category.fact.value, sourceAssertionId: category.assertionId }], areaAssignments: [], media: [] }
    const command = { schemaVersion: 'catalog-publish-profile-command.v1', commandId: randomUUID(), placeId,
      expectedRevision: null, policyVersion: 'fixture.attributions.v1', rationale: 'isolated source selection fixture',
      evidenceAssertionIds: [name, location, category, supporting].map(fact => fact.assertionId), profile }
    const published = await knowledge.publishProfile(command, context)
    assert.equal(published.outcome, 'accepted')
    assert.equal((await database.pool.query(`SELECT evidence_role FROM places.canonical_place_profile_evidence
      WHERE assertion_id=$1`, [category.assertionId])).rows[0].evidence_role, 'supporting')
    const projection = createCanonicalCatalogProjection(database.pool)
    await projection.rebuild((ids, connection) => store.readCurrentProfiles(ids, connection))
    const document = (await database.pool.query('SELECT attributions,search_text FROM search.place_documents WHERE place_id=$1', [placeId])).rows[0]
    assert.deepEqual(document.attributions.map(source => source.label), [
      '한국문화정보원 · 전국 배리어프리 문화예술관광지', 'Overture Maps Foundation', 'Meta · CDLA Permissive 2.0', 'Foursquare · Apache License 2.0',
    ])
    assert.ok(!JSON.stringify(document).match(/PRIVATE|AllThePlaces|sourceObservationId|sourceAssertionId|captureReference/))
    const search = new PostgresLocalSearch(database.pool)
    const legacy = await search.search({ query: '출처', filters: { taxonomyKeys: [] }, limit: 10 })
    assert.deepEqual(legacy.items[0].source.attributions, document.attributions)
    for (const intent of ['name', 'conditions']) {
      const page = await search.searchCatalog({ query: '출처', intent, taxonomyReferences: [], limit: 10 })
      assert.deepEqual(page.items[0].attributions, document.attributions)
    }
    assert.deepEqual((await search.getCatalogPlaceDocuments([placeId]))[0].attributions, document.attributions)
    const second = await knowledge.publishProfile({ ...command, commandId: randomUUID(), expectedRevision: 1,
      profile: { ...profile, taxonomyAssignments: [] } }, context)
    assert.equal(second.outcome, 'accepted')
    await projection.projectProfile(second.currentProfile)
    const reselected = (await database.pool.query('SELECT attributions FROM search.place_documents WHERE place_id=$1', [placeId])).rows[0].attributions
    assert.ok(!JSON.stringify(reselected).includes('Foursquare'))
    const publisher = await createPublicCatalogPublication(database.pool)
    for (const profileKey of ['overture-basic.v1', 'korean-public-kogl-1.v1', 'korean-public-review-required.v1']) {
      assert.deepEqual(await publisher.publish({ rights: { profileKey } }, {}), { outcome: 'held', reason: 'unapproved-rights' })
    }
  } finally { await database.close() }
})


test('actual public SBIZ publication attributes four facts in one observation on first publish and replay', { timeout: 180_000 }, async () => {
  const database = await startPreparedPlaceDatabase('gotgotgan-sbiz-attribution')
  try {
    const { createPublicCatalogPublication } = await import('../../dist/entrypoints/catalog/public-catalog-publication.js')
    const { createCanonicalCatalogProjection } = await import('../../dist/entrypoints/catalog/canonical-catalog-projection.js')
    const { PostgresCanonicalPlaceKnowledgeStore } = await import('../../dist/modules/places/index.js')
    const { PostgresLocalSearch } = await import('../../dist/modules/search/index.js')
    const run = { id: randomUUID(), sourceKey: 'kr-sbiz', artifactSha256: 'a'.repeat(64), parserVersion: 'public-catalog.v1',
      sourceBasisDate: '2026-06-30', acquiredAt: '2026-10-02T00:00:00.000Z', staged: true }
    const facts = { sourceKey: 'kr-sbiz', externalId: randomUUID(), name: '단일 관측 출처 검증 가게',
      roadAddress: '서울 성동구 테스트로 1', location: { latitude: 37.5, longitude: 127 }, category: { code: 'fixture', label: '식당' },
      operationalStatus: 'unknown', sourceStatus: { scope: 'listing', state: 'present' }, sourceBasisDate: run.sourceBasisDate,
      rights: { profileKey: 'korean-public-basic.v1', licenseUrl: 'https://www.data.go.kr/data/15083033/fileData.do', attribution: 'PRIVATE' },
      attributes: { sourceFamily: 'sbiz', privateNote: 'PRIVATE' }, qualityIssues: [] }
    const record = { ...facts, fingerprint: createHash('sha256').update(JSON.stringify(facts)).digest('hex') }
    const publisher = await createPublicCatalogPublication(database.pool)
    const first = await publisher.publish(record, run)
    assert.equal(first.outcome, 'published')
    const expectedCredits = [{ label: '소상공인시장진흥공단 · 상가(상권)정보', uri: 'https://www.data.go.kr/data/15083033/fileData.do' }]
    const current = await new PostgresCanonicalPlaceKnowledgeStore(database.pool).readCurrentProfile(first.placeId)
    assert.equal(current.status, 'available')
    assert.equal(current.currentProfile.evidenceAssertionIds.length, 4)
    const sourceCounts = (await database.pool.query(`SELECT count(*)::int AS facts,count(DISTINCT batch.source_observation_id)::int AS observations
      FROM places.canonical_place_fact_assertions AS assertion
      JOIN places.canonical_place_fact_assertion_batches AS batch ON batch.id=assertion.batch_id
      WHERE assertion.id=ANY($1::uuid[])`, [current.currentProfile.evidenceAssertionIds])).rows[0]
    assert.deepEqual(sourceCounts, { facts: 4, observations: 1 })
    async function documents() {
      return (await database.pool.query(`SELECT display_name,ST_X(location) AS longitude,ST_Y(location) AS latitude,
        primary_taxonomy_label,canonical_profile_revision,attributions FROM search.place_documents WHERE place_id=$1`, [first.placeId])).rows
    }
    const projected = await documents()
    assert.equal(projected[0].display_name, record.name)
    assert.equal(projected[0].longitude, 127)
    assert.equal(projected[0].latitude, 37.5)
    assert.equal(projected[0].primary_taxonomy_label, '식당')
    assert.equal(projected[0].canonical_profile_revision, '1')
    assert.deepEqual(projected[0].attributions, expectedCredits)
    assert.ok(!JSON.stringify(projected).includes('PRIVATE'))
    assert.deepEqual(await publisher.publish(record, run), { outcome: 'unchanged', placeId: first.placeId })
    assert.deepEqual(await documents(), projected)
    await createCanonicalCatalogProjection(database.pool).projectProfile(current.currentProfile)
    assert.deepEqual(await documents(), projected)
    assert.deepEqual((await new PostgresLocalSearch(database.pool).getCatalogPlaceDocuments([first.placeId]))[0].attributions, expectedCredits)
    const revisions = (await database.pool.query('SELECT count(*)::int AS count FROM places.canonical_place_profile_revisions WHERE canonical_place_id=$1', [first.placeId])).rows[0].count
    assert.equal(revisions, 1)
  } finally { await database.close() }
})
