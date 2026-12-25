import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { startPreparedPlaceDatabase } from './support/prepared-place-database.mjs'

test('public canonical profiles preserve typed evidence and durable search recovery', { timeout: 180_000 }, async () => {
  const database = await startPreparedPlaceDatabase('gotgotgan-canonical-knowledge')
  const singleConnection = new Pool({ connectionString: database.pool.options.connectionString, max: 1, connectionTimeoutMillis: 1_000 })
  try {
    const { createCanonicalPlaceKnowledge, PostgresCanonicalPlaceKnowledgeStore } = await import('../../dist/modules/places/index.js')
    const { PostgresCanonicalCatalogProjection } = await import('../../dist/modules/search/index.js')
    const { createMinimumPlacePublication } = await import('../../dist/entrypoints/catalog/minimum-place-publication.js')
    const at = '2026-10-02T00:00:00.000Z'
    const store = new PostgresCanonicalPlaceKnowledgeStore(singleConnection, {
      publicationPolicies: { 'korean-public-catalog.v1': { rightsProfileKeys: ['korean-public-basic.v1'] } }, now: () => new Date(at),
    })
    const knowledge = createCanonicalPlaceKnowledge(store)
    const context = { actor: { kind: 'policy', reference: 'korean-public-catalog.v1' } }
    await database.pool.query(`INSERT INTO taxonomy.node_versions
      (node_key,version,parent_key,label,kind,active,effective_at) VALUES ('fixture.restaurant',1,NULL,'식당','category',true,$1)`, [at])
    await database.pool.query("INSERT INTO areas.area_identities (area_key,created_at) VALUES ('fixture.kr',$1)", [at])
    await database.pool.query(`INSERT INTO areas.area_node_versions
      (area_key,version,country_code,kind,localized_names,default_language_tag,active,effective_at,fingerprint)
      VALUES ('fixture.kr',1,'KR','country','{"ko":"대한민국"}','ko',true,$1,repeat('a',64))`, [at])
    async function fixture(name, location = { latitude: 37.5, longitude: 127.0 }, rightsProfileKey = 'korean-public-basic.v1') {
      const placeId = randomUUID()
      const externalPlaceId = randomUUID()
      const observationId = randomUUID()
      await database.pool.query('INSERT INTO places.canonical_places (id) VALUES ($1)', [placeId])
      await database.pool.query(`INSERT INTO places.provider_place_identities
        (provider_key,external_place_id,canonical_place_id,linked_by_decision_id,linked_at) VALUES ('public-fixture',$1,$2,$3,$4)`,
      [externalPlaceId, placeId, randomUUID(), at])
      await database.pool.query(`INSERT INTO ingestion.source_observations
        (id,provider_key,external_place_id,acquisition_kind,payload_checksum,parser_version,observed_at,acquired_at,facts,confidence,fingerprint)
        VALUES ($1,'public-fixture',$2,'documented-api',repeat('b',64),'public-fixture.v1',$3,$3,$4::jsonb,0.9,repeat('c',64))`,
      // Factory rebuild checks the observation receipt rights against its selected assertion batch.
      [observationId, externalPlaceId, at, JSON.stringify({ name, rights: { profileKey: rightsProfileKey }, privateNote: '절대 공개하지 않는 회원 메모' })])
      const facts = [
        { kind: 'name', value: { text: name, languageTag: 'ko' } },
        { kind: 'formatted-address', value: { text: '서울 성동구 테스트로 1', languageTag: 'ko' } },
        ...(location === null ? [] : [{ kind: 'location', value: location }]),
        { kind: 'phone', value: { display: '02-123-4567', e164: '+8221234567' } },
        { kind: 'website', value: { uri: 'https://example.com/restaurant' } },
        { kind: 'operational-status', value: { status: 'operating' } },
        { kind: 'opening-hours', value: { timeZone: 'Asia/Seoul', weeklyPeriods: [{
          opens: { dayOfWeek: 'monday', localTime: '10:00' }, closes: { dayOfWeek: 'monday', localTime: '18:00' },
        }] } },
        { kind: 'taxonomy', value: { key: 'fixture.restaurant', version: 1, role: 'primary' } },
        { kind: 'area', value: { key: 'fixture.kr', version: 1, role: 'primary' } },
        { kind: 'media', value: { externalUri: 'https://example.com/place-image', size: { width: 320, height: 180 },
          rightsState: 'attribution-required', requiredAttributions: [{ label: 'Fixture source', uri: 'https://example.com/source' }],
          validUntil: '2027-01-01T00:00:00.000Z' } },
      ]
      const batch = { schemaVersion: 'catalog-fact-assertion-batch.v1', batchId: randomUUID(), recordedAt: at,
        assertions: facts.map((fact) => ({ assertionId: randomUUID(), subject: { kind: 'provider-identity', providerKey: 'public-fixture', externalPlaceId },
          fact, sourceObservationId: observationId, observedAt: at, confidence: 0.9, rightsProfileKey })) }
      const selection = (kind) => {
        const assertion = batch.assertions.find((item) => item.fact.kind === kind)
        return assertion === undefined ? null : { value: assertion.fact.value, sourceAssertionId: assertion.assertionId }
      }
      const profile = { displayName: selection('name'), formattedAddress: selection('formatted-address'), location: selection('location'),
        phone: selection('phone'), website: selection('website'), operationalStatus: selection('operational-status'), openingHours: selection('opening-hours'),
        taxonomyAssignments: [{ ...selection('taxonomy').value, sourceAssertionId: selection('taxonomy').sourceAssertionId }],
        areaAssignments: [{ ...selection('area').value, sourceAssertionId: selection('area').sourceAssertionId }], media: [] }
      const command = { schemaVersion: 'catalog-publish-profile-command.v1', commandId: randomUUID(), placeId, expectedRevision: null,
        policyVersion: 'korean-public-catalog.v1', rationale: '공공 기본정보의 검증한 공개 선택', evidenceAssertionIds: batch.assertions.map((item) => item.assertionId), profile }
      return { batch, command }
    }
    const first = await fixture('공공 식당')
    const recorded = await Promise.all([knowledge.assertFacts(first.batch, context), knowledge.assertFacts(first.batch, context)])
    assert.deepEqual(recorded.map((item) => item.status).sort(), ['recorded', 'replayed'])
    const mediaAssertion = first.batch.assertions.find((item) => item.fact.kind === 'media')
    const mediaFact = (await database.pool.query(`SELECT media_value,text_value,location_value,opening_hours_value
      FROM places.canonical_place_fact_assertions WHERE id=$1`, [mediaAssertion.assertionId])).rows[0]
    assert.deepEqual(mediaFact, { media_value: mediaAssertion.fact.value, text_value: null, location_value: null, opening_hours_value: null })
    assert.equal((await knowledge.assertFacts({ ...first.batch, assertions: first.batch.assertions.map((item) => ({ ...item, confidence: 0.8 })) }, context)).rejection.code, 'batch-id-reused')
    const publications = await Promise.all([knowledge.publishProfile(first.command, context), knowledge.publishProfile(first.command, context)])
    assert.deepEqual(publications.map((item) => item.status).sort(), ['applied', 'replayed'])
    const firstCurrent = publications[0].currentProfile
    assert.deepEqual((await knowledge.readCurrentProfile(first.command.placeId)).currentProfile, firstCurrent)
    assert.equal((await database.pool.query(`SELECT evidence_role FROM places.canonical_place_profile_evidence
      WHERE canonical_place_id=$1 AND profile_revision=1 AND assertion_id=$2`,
    [first.command.placeId, mediaAssertion.assertionId])).rows[0].evidence_role, 'supporting')
    assert.equal((await knowledge.publishProfile({ ...first.command, commandId: randomUUID(), expectedRevision: 1,
      profile: { ...first.command.profile, media: [{ mediaReferenceId: randomUUID(), sourceAssertionId: mediaAssertion.assertionId }] },
    }, context)).rejection.code, 'policy-unavailable')
    assert.equal((await knowledge.publishProfile({ ...first.command, rationale: '다른 command 내용' }, context)).rejection.code, 'command-id-reused')
    assert.equal((await knowledge.publishProfile({ ...first.command, commandId: randomUUID() }, context)).rejection.code, 'revision-conflict')
    const second = await fixture('좌표 없는 공공 장소', null)
    await knowledge.assertFacts(second.batch, context)
    assert.equal((await knowledge.publishProfile({ ...second.command, profile: { ...second.command.profile,
      displayName: { ...second.command.profile.displayName, value: { text: '증거와 다른 이름', languageTag: 'ko' } } } }, context)).rejection.code, 'evidence-unavailable')
    second.command.commandId = randomUUID()
    assert.equal((await knowledge.publishProfile({ ...second.command, evidenceAssertionIds: first.command.evidenceAssertionIds,
      profile: first.command.profile }, context)).rejection.code, 'evidence-unavailable')
    second.command.commandId = randomUUID()
    assert.equal((await knowledge.publishProfile(second.command, context)).outcome, 'accepted')
    const restricted = await fixture('제한된 자료', null, 'restricted-data.v1')
    await knowledge.assertFacts(restricted.batch, context)
    assert.equal((await knowledge.publishProfile(restricted.command, context)).rejection.code, 'policy-unavailable')
    const projector = new PostgresCanonicalCatalogProjection(singleConnection)
    const readProfiles = (ids, client) => store.readCurrentProfiles(ids, client)
    const projectProfile = projector.projectProfile.bind(projector)
    let count = 0
    projector.projectProfile = async (profile, client) => {
      if (++count === 2) throw new Error('decisive projection failure')
      return projectProfile(profile, client)
    }
    await assert.rejects(projector.rebuild(readProfiles), /decisive projection failure/)
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM search.place_documents')).rows[0].count, 0)
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM search.catalog_projection_checkpoints')).rows[0].count, 0)
    const recovered = await createMinimumPlacePublication(singleConnection).rebuild()
    assert.equal(recovered.projected, 2)
    const documents = (await database.pool.query('SELECT * FROM search.place_documents ORDER BY display_name')).rows
    const document = documents.find((item) => item.place_id === first.command.placeId)
    assert.equal(document.primary_taxonomy_key, 'fixture.restaurant')
    assert.equal(document.primary_taxonomy_label, '식당')
    assert.equal(document.area_key, 'fixture.kr')
    assert.equal(document.area_label, '대한민국')
    assert.equal(document.operational_status, 'operating')
    assert.ok(!documents.some((item) => item.search_text.includes('회원 메모')))
    assert.equal(documents.find((item) => item.place_id === second.command.placeId).location, null)
    const replayedRebuild = await createMinimumPlacePublication(singleConnection).rebuild()
    assert.equal(replayedRebuild.projected, 0)
    assert.equal(replayedRebuild.afterSequence, recovered.afterSequence)
    const updated = await knowledge.publishProfile({ ...first.command, commandId: randomUUID(), expectedRevision: 1 }, context)
    assert.equal(updated.currentProfile.revision, 2)
    assert.ok(Date.parse(updated.currentProfile.publishedAt) > Date.parse(firstCurrent.publishedAt))
    assert.equal((await createMinimumPlacePublication(singleConnection).rebuild()).projected, 1)
    assert.equal(await new PostgresCanonicalCatalogProjection(singleConnection).projectProfile(firstCurrent), 'skipped')
    assert.equal((await database.pool.query('SELECT canonical_profile_revision::int AS revision FROM search.place_documents WHERE place_id=$1', [first.command.placeId])).rows[0].revision, 2)
    const aliasObservationId = randomUUID()
    const externalPlaceId = first.batch.assertions[0].subject.externalPlaceId
    await database.pool.query(`INSERT INTO ingestion.source_observations
      (id,provider_key,external_place_id,acquisition_kind,payload_checksum,parser_version,observed_at,acquired_at,facts,confidence,fingerprint)
      VALUES ($1,'public-fixture',$2,'documented-api',repeat('d',64),'public-fixture.v1',$3,$3,'{}',0.9,repeat('e',64))`,
    [aliasObservationId, externalPlaceId, at])
    const compatibilityProject = PostgresCanonicalCatalogProjection.prototype.project
    PostgresCanonicalCatalogProjection.prototype.project = async () => { throw new Error('alias projection failure') }
    try {
      await assert.rejects(createMinimumPlacePublication(singleConnection).contribute({
        placeId: first.command.placeId, providerKey: 'public-fixture', externalPlaceId, sourceObservationId: aliasObservationId,
        observedAt: at, recordedAt: at, publicationBasis: 'provider-listed-facts',
        facts: { schemaVersion: 'minimum-place-facts.v1', name: '복구해야 하는 공개 원본명', address: null, location: null },
      }), /alias projection failure/)
    } finally { PostgresCanonicalCatalogProjection.prototype.project = compatibilityProject }
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM search.catalog_projection_repairs')).rows[0].count, 1)
    assert.equal((await createMinimumPlacePublication(singleConnection).rebuild()).projected, 1)
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM search.catalog_projection_repairs')).rows[0].count, 0)
    assert.ok((await database.pool.query('SELECT search_text FROM search.place_documents WHERE place_id=$1', [first.command.placeId])).rows[0].search_text.includes('복구해야 하는 공개 원본명'))
    await database.administratorClient.query('DELETE FROM search.place_documents WHERE place_id=$1',[first.command.placeId])
    assert.equal((await createMinimumPlacePublication(singleConnection).rebuild()).projected,0)
    assert.equal((await database.pool.query('SELECT count(*)::int n FROM search.place_documents WHERE place_id=$1',[first.command.placeId])).rows[0].n,0)
    const fullRecovery=await createMinimumPlacePublication(singleConnection).rebuild({fromStart:true})
    assert.equal(fullRecovery.projected,2)
    assert.equal((await database.pool.query('SELECT canonical_profile_revision::int revision FROM search.place_documents WHERE place_id=$1',[first.command.placeId])).rows[0].revision,2)
    assert.equal((await createMinimumPlacePublication(singleConnection).rebuild()).projected,0)
    await assert.rejects(database.pool.query('UPDATE places.canonical_place_profile_revisions SET display_name=\'덮어씀\' WHERE canonical_place_id=$1', [first.command.placeId]), /permission denied|append-only/)
    // Regression: inactive identities used to remain searchable after merge/retire, even after a full rebuild.
    // Visibility belongs to Search; immutable evidence and profile revisions survive the resolution.
    const { PostgresLocalSearch, PostgresCatalogMapSearch, PostgresCatalogMapSearchV3, PostgresPlaceSuggestions } = await import('../../dist/modules/search/index.js')
    const ingestion = await import('../../dist/modules/ingestion/index.js')
    const places = await import('../../dist/modules/places/index.js')
    const concurrentStore = new PostgresCanonicalPlaceKnowledgeStore(database.pool, {
      publicationPolicies: { 'korean-public-catalog.v1': { rightsProfileKeys: ['korean-public-basic.v1'] } }, now: () => new Date(at),
    })
    const concurrentKnowledge = createCanonicalPlaceKnowledge(concurrentStore)
    const concurrentProjection = new PostgresCanonicalCatalogProjection(database.pool)
    async function publishedFixture(name) {
      const item = await fixture(name)
      assert.equal((await concurrentKnowledge.assertFacts(item.batch, context)).outcome, 'accepted')
      const result = await concurrentKnowledge.publishProfile(item.command, context)
      assert.equal(result.outcome, 'accepted')
      await concurrentProjection.projectProfile(result.currentProfile)
      return { ...item, current: result.currentProfile }
    }
    function barrier() {
      let resolve
      const promise = new Promise(done => { resolve = done })
      return { promise, resolve }
    }
    function interceptedPool(afterQuery) {
      return { query: database.pool.query.bind(database.pool), async connect() {
        const client = await database.pool.connect()
        const pid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
        return { release: () => client.release(), async query(sql, values) {
          const result = await client.query(sql, values)
          await afterQuery(sql, pid, result, values)
          return result
        } }
      } }
    }
    async function waitForBlock(waiter, blocker) {
      const deadline = Date.now() + 10_000
      while (Date.now() < deadline) {
        const { rows } = await database.administratorClient.query('SELECT $2::int=ANY(pg_blocking_pids($1::int)) AS blocked', [waiter, blocker])
        if (rows[0].blocked) return
        await new Promise(done => setTimeout(done, 10))
      }
      assert.fail('Expected canonical row/feed lock was not reached')
    }
    async function resolutionCommand(item, target, pool = database.pool) {
      const decisionId = randomUUID()
      const decision = target ? { kind: 'merge-places', sourceCanonicalPlaceId: item.command.placeId, targetCanonicalPlaceId: target.command.placeId }
        : { kind: 'retire-place', canonicalPlaceId: item.command.placeId }
      const command = target ? { kind: 'merge-places', sourcePlaceId: item.command.placeId, targetPlaceId: target.command.placeId }
        : { kind: 'retire-place', placeId: item.command.placeId }
      await ingestion.recordResolutionDecision({ id: decisionId, decision, decidedBy: context.actor,
        evidenceObservationIds: [item.batch.assertions[0].sourceObservationId], rationale: 'Explicit resolution for Search visibility regression',
        decidedAt: at, store: new ingestion.PostgresIngestionStore(database.pool) })
      return places.applyCanonicalResolution({ decisionId, sourceDecisionId: decisionId, command,
        policyVersion: 'korean-public-catalog.v1', occurredAt: at, store: new places.PostgresCanonicalResolutionStore(pool) })
    }
    async function immutableCounts() {
      return (await database.pool.query(`SELECT
        (SELECT count(*)::int FROM places.canonical_place_profile_revisions) AS profiles,
        (SELECT count(*)::int FROM places.canonical_place_fact_assertions) AS assertions,
        (SELECT count(*)::int FROM places.canonical_place_profile_evidence) AS evidence,
        (SELECT count(*)::int FROM ingestion.source_observations) AS observations`)).rows[0]
    }
    const merged = await publishedFixture('가시성 병합 원본')
    const target = await publishedFixture('가시성 병합 대상')
    const retired = await publishedFixture('가시성 폐기 원본')
    const evidenceBefore = await immutableCounts()
    for (const [item, destination] of [[merged, target], [retired, null]]) {
      // Exercise both a missing document INSERT and an existing document UPSERT after an uncommitted resolution.
      if (destination) await database.administratorClient.query('DELETE FROM search.place_documents WHERE place_id=$1', [item.command.placeId])
      const statusChanged = barrier(), finishResolution = barrier()
      let resolutionPid
      const resolutionPool = interceptedPool(async (sql, pid) => {
        if (sql.includes('UPDATE places.canonical_places') && sql.includes('SET status')) {
          resolutionPid = pid; statusChanged.resolve(); await finishResolution.promise
        }
      })
      const resolving = resolutionCommand(item, destination, resolutionPool)
      const lateClient = await database.pool.connect()
      try {
        await statusChanged.promise
        const latePid = (await lateClient.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
        const lateWrite = concurrentProjection.projectProfile(item.current, lateClient)
        await waitForBlock(latePid, resolutionPid)
        finishResolution.resolve()
        assert.deepEqual(await resolving, { status: 'applied' })
        assert.equal(await lateWrite, 'projected')
      } finally { finishResolution.resolve(); await resolving; lateClient.release() }
      assert.equal((await database.pool.query('SELECT is_visible FROM search.place_documents WHERE place_id=$1', [item.command.placeId])).rows[0].is_visible, false)
    }
    assert.deepEqual(await immutableCounts(), evidenceBefore)
    const inactiveIds = [merged.command.placeId, retired.command.placeId]
    const local = new PostgresLocalSearch(database.pool)
    const bounds = { west: 126, south: 37, east: 128, north: 38 }
    assert.deepEqual(await local.getPlaceDocuments(inactiveIds), [])
    assert.deepEqual(await local.getCatalogPlaceDocuments(inactiveIds), [])
    assert.deepEqual(await local.getPlaceDocumentsInBounds(inactiveIds, bounds), { documents: [], unprojectedPlaceCount: 2 })
    const matchingQuery = { query: '가시성', taxonomyReferences: [], limit: 100 }
    for (const intent of ['name', 'conditions']) {
      const results = await local.searchCatalog({ ...matchingQuery, intent })
      assert.deepEqual(results.items.map(item => item.placeId), [target.command.placeId])
    }
    assert.deepEqual((await local.search({ query: '가시성', limit: 100, filters: { taxonomyKeys: [] } })).items.map(item => item.identity.placeId), [target.command.placeId])
    const mapQuery = { query: '가시성', intent: 'name', areaReferences: [], taxonomyReferenceGroups: [], viewport: bounds, maxFeatures: 100 }
    for (const zoom of [10, 15]) {
      assert.equal((await new PostgresCatalogMapSearch(database.pool).projectCatalogMap({ ...mapQuery, zoom })).matchingPlaceCount, 1)
      assert.equal((await new PostgresCatalogMapSearchV3(database.pool).projectCatalogMapV3({ ...mapQuery, zoom, selectedPlaceId: merged.command.placeId })).matchingPlaceCount, 1)
    }
    assert.deepEqual((await new PostgresPlaceSuggestions(database.pool).suggest({ query: '가시성', limit: 100, sessionId: randomUUID() })).items.map(item => item.identity.placeId), [target.command.placeId])
    await createMinimumPlacePublication(database.pool).rebuild()
    await createMinimumPlacePublication(database.pool).rebuild({ fromStart: true })
    assert.deepEqual(await local.getCatalogPlaceDocuments(inactiveIds), [])
    await database.pool.query('UPDATE search.place_documents SET is_visible=true WHERE place_id=ANY($1::uuid[])', [inactiveIds])
    assert.deepEqual(await local.getCatalogPlaceDocuments(inactiveIds), [])
    assert.equal((await database.pool.query("SELECT has_table_privilege(current_user,'search.place_documents','DELETE') AS allowed")).rows[0].allowed, false)
    assert.equal((await database.pool.query(`SELECT count(*)::int AS count FROM pg_proc AS fn JOIN pg_namespace AS ns ON ns.oid=fn.pronamespace
      WHERE ns.nspname='search' AND fn.proname IN ('guard_catalog_identity_insert','preserve_hidden_catalog_identity','hide_inactive_catalog_identity')
        AND (fn.prosecdef OR EXISTS (SELECT 1 FROM aclexplode(fn.proacl) AS acl WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE'))`)).rows[0].count, 0)

    // Regression: a rebuild's feed SHARE fence must end before its Search INSERT locks Places.
    // A real publisher can then finish its Places->feed write while the rebuild waits on that same Places row.
    const concurrent = await publishedFixture('동시 발행 검증')
    const rebuildingAtProfiles = barrier(), publisherHasPlace = barrier(), finishPublisher = barrier()
    let publisherPid, rebuildPid, paused = false
    const publishingPool = interceptedPool(async (sql, pid) => {
      if (sql.includes('FOR UPDATE OF place')) {
        publisherPid = pid; publisherHasPlace.resolve(); await finishPublisher.promise
      }
    })
    const publishingKnowledge = createCanonicalPlaceKnowledge(new PostgresCanonicalPlaceKnowledgeStore(publishingPool, {
      publicationPolicies: { 'korean-public-catalog.v1': { rightsProfileKeys: ['korean-public-basic.v1'] } }, now: () => new Date(at),
    }))
    const rebuilding = concurrentProjection.rebuild(async (ids, client) => {
      if (!paused) {
        paused = true; rebuildPid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
        rebuildingAtProfiles.resolve(); await publisherHasPlace.promise
      }
      return concurrentStore.readCurrentProfiles(ids, client)
    })
    await rebuildingAtProfiles.promise
    const publishing = publishingKnowledge.publishProfile({ ...concurrent.command, commandId: randomUUID(), expectedRevision: 1 }, context)
    try {
      await publisherHasPlace.promise
      await waitForBlock(rebuildPid, publisherPid)
    } finally { finishPublisher.resolve() }
    assert.equal((await publishing).currentProfile.revision, 2)
    await rebuilding
    assert.equal((await database.pool.query('SELECT canonical_profile_revision::int AS revision FROM search.place_documents WHERE place_id=$1', [concurrent.command.placeId])).rows[0].revision, 2)

    // A feed INSERT takes RowExclusive before allocating its identity sequence: no lower unseen sequence can escape a copied page.
    const fence = await database.pool.connect(), insertHasPlace = barrier()
    let insertingPid
    try {
      await fence.query('BEGIN')
      await fence.query('SELECT search.lock_catalog_change_feed()')
      const fencePid = (await fence.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
      const sequence = (await database.administratorClient.query("SELECT pg_get_serial_sequence('places.canonical_place_catalog_changes','sequence') AS name")).rows[0].name
      assert.match(sequence, /^places\.[a-z_]+$/)
      const sequenceBefore = (await database.administratorClient.query(`SELECT last_value::text FROM ${sequence}`)).rows[0].last_value
      const insertingPool = interceptedPool(async (sql, pid) => {
        if (sql.includes('FOR UPDATE OF place')) { insertingPid = pid; insertHasPlace.resolve() }
      })
      const insertingKnowledge = createCanonicalPlaceKnowledge(new PostgresCanonicalPlaceKnowledgeStore(insertingPool, {
        publicationPolicies: { 'korean-public-catalog.v1': { rightsProfileKeys: ['korean-public-basic.v1'] } }, now: () => new Date(at),
      }))
      const inserting = insertingKnowledge.publishProfile({ ...concurrent.command, commandId: randomUUID(), expectedRevision: 2 }, context)
      await insertHasPlace.promise
      await waitForBlock(insertingPid, fencePid)
      assert.equal((await database.administratorClient.query(`SELECT last_value::text FROM ${sequence}`)).rows[0].last_value, sequenceBefore)
      await fence.query('COMMIT')
      assert.equal((await inserting).currentProfile.revision, 3)
      assert.equal(BigInt((await database.administratorClient.query(`SELECT last_value::text FROM ${sequence}`)).rows[0].last_value), BigInt(sequenceBefore) + 1n)
    } finally { await fence.query('ROLLBACK'); fence.release() }
    await createMinimumPlacePublication(database.pool).rebuild()

    // Minimum publication holds Places before requesting a repair. Rebuild must not hold repair rows first.
    // If that publication replaces the copied generation, compare-and-delete must preserve its new request.
    await concurrentProjection.requestRepair(first.command.placeId)
    const repairCopied = barrier(), minimumHasPlace = barrier(), finishMinimum = barrier()
    let minimumPid, repairPid, firstRepairPage = true
    const repairDeletes = []
    const repairProjection = new PostgresCanonicalCatalogProjection(interceptedPool(async (sql, _pid, result) => {
      if (sql.includes('DELETE FROM search.catalog_projection_repairs')) repairDeletes.push(result.rowCount)
    }))
    const repairing = repairProjection.rebuild(async (ids, client) => {
      if (firstRepairPage) {
        firstRepairPage = false; repairPid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
        repairCopied.resolve(); await minimumHasPlace.promise
      }
      return concurrentStore.readCurrentProfiles(ids, client)
    })
    await repairCopied.promise
    const minimumPool = interceptedPool(async (sql, pid) => {
      if (sql.includes('FOR UPDATE OF place')) { minimumPid = pid; minimumHasPlace.resolve(); await finishMinimum.promise }
    })
    const minimumReplay = createMinimumPlacePublication(minimumPool).contribute({
      placeId: first.command.placeId, providerKey: 'public-fixture', externalPlaceId, sourceObservationId: aliasObservationId,
      observedAt: at, recordedAt: at, publicationBasis: 'provider-listed-facts',
      facts: { schemaVersion: 'minimum-place-facts.v1', name: '복구해야 하는 공개 원본명', address: null, location: null },
    })
    try { await minimumHasPlace.promise; await waitForBlock(repairPid, minimumPid) }
    finally { finishMinimum.resolve() }
    assert.equal((await minimumReplay).status, 'existing')
    assert.equal((await repairing).projected, 2)
    assert.deepEqual(repairDeletes, [0, 1])
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM search.catalog_projection_repairs')).rows[0].count, 0)

    // A valid 33-taxonomy Canonical profile exceeds Search v1's 32 limit; skip it and recover the next supported place.
    const rich = await publishedFixture('지원 범위 밖 분류')
    await createMinimumPlacePublication(database.pool).rebuild()
    const taxonomyAssertions = Array.from({ length: 33 }, (_, index) => ({ ...rich.batch.assertions[0], assertionId: randomUUID(),
      fact: { kind: 'taxonomy', value: { key: `fixture.rich-${index}`, version: 1, role: index === 0 ? 'primary' : 'secondary' } } }))
    await database.pool.query(`INSERT INTO taxonomy.node_versions (node_key,version,parent_key,label,kind,active,effective_at)
      SELECT 'fixture.rich-'||value,1,NULL,'분류 '||value,'category',true,$1 FROM generate_series(0,32) AS value`, [at])
    assert.equal((await concurrentKnowledge.assertFacts({ ...rich.batch, batchId: randomUUID(), assertions: taxonomyAssertions }, context)).outcome, 'accepted')
    const richPublication = await concurrentKnowledge.publishProfile({ ...rich.command, commandId: randomUUID(), expectedRevision: 1,
      evidenceAssertionIds: [...rich.command.evidenceAssertionIds, ...taxonomyAssertions.map(item => item.assertionId)],
      profile: { ...rich.command.profile, taxonomyAssignments: taxonomyAssertions.map(item => ({ ...item.fact.value, sourceAssertionId: item.assertionId })) } }, context)
    assert.equal(richPublication.currentProfile.revision, 2)
    const supported = await publishedFixture('다음 지원 장소')
    await database.administratorClient.query('DELETE FROM search.place_documents WHERE place_id=$1', [supported.command.placeId])
    const continued = await createMinimumPlacePublication(database.pool).rebuild()
    assert.equal(continued.skipped, 1)
    assert.equal(continued.projected, 1)
    assert.equal(continued.afterSequence, (await database.pool.query('SELECT max(sequence)::text AS sequence FROM places.canonical_place_catalog_changes')).rows[0].sequence)
    assert.equal((await database.pool.query('SELECT canonical_profile_revision::int AS revision FROM search.place_documents WHERE place_id=$1', [rich.command.placeId])).rows[0].revision, 1)
    assert.equal((await local.getCatalogPlaceDocuments([supported.command.placeId])).length, 1)

    // Rebuild's page and a reverse-direction merge share canonical UUID lock order.
    // With the lower UUID held by rebuild, merge must wait there before locking its higher-UUID source.
    const mergeOrderItems = [await publishedFixture('정렬 잠금 원본 하나'), await publishedFixture('정렬 잠금 원본 둘')]
      .sort((left, right) => left.command.placeId < right.command.placeId ? -1 : 1)
    const [lower, higher] = mergeOrderItems
    const lowerProjected = barrier(), finishPage = barrier(), mergingStarted = barrier()
    let orderedRebuildPid, mergingPid, stoppedAfterLower = false
    const orderedProjection = new PostgresCanonicalCatalogProjection(interceptedPool(async (sql, pid, _result, values) => {
      if (!stoppedAfterLower && sql.includes('INSERT INTO search.place_documents') && values[0] === lower.command.placeId) {
        stoppedAfterLower = true; orderedRebuildPid = pid; lowerProjected.resolve(); await finishPage.promise
      }
    }))
    const orderedRebuild = orderedProjection.rebuild(async (ids, client) => {
      const profiles = await concurrentStore.readCurrentProfiles(ids, client)
      return [...profiles].sort((left, right) => left.placeId > right.placeId ? -1 : 1)
    })
    await lowerProjected.promise
    const mergingPool = interceptedPool(async (sql, pid) => {
      if (sql === 'BEGIN') { mergingPid = pid; mergingStarted.resolve() }
    })
    // Commands accept uppercase UUIDs; database row keys and lock ordering must normalize their case.
    const upperCaseItem = item => ({ ...item, command: { ...item.command, placeId: item.command.placeId.toUpperCase() } })
    const orderedMerge = resolutionCommand(upperCaseItem(higher), upperCaseItem(lower), mergingPool)
    const freeHigher = await database.pool.connect()
    try {
      await mergingStarted.promise
      await waitForBlock(mergingPid, orderedRebuildPid)
      await freeHigher.query('BEGIN')
      assert.equal((await freeHigher.query('SELECT id FROM places.canonical_places WHERE id=$1 FOR SHARE NOWAIT', [higher.command.placeId])).rowCount, 1)
      await freeHigher.query('COMMIT')
    } finally { await freeHigher.query('ROLLBACK'); freeHigher.release(); finishPage.resolve() }
    assert.equal((await orderedRebuild).projected, 2)
    assert.deepEqual(await orderedMerge, { status: 'applied' })
    assert.equal((await database.pool.query('SELECT is_visible FROM search.place_documents WHERE place_id=$1', [higher.command.placeId])).rows[0].is_visible, false)
    assert.equal((await local.getCatalogPlaceDocuments([lower.command.placeId])).length, 1)

  } finally { await singleConnection.end(); await database.close() }
})
