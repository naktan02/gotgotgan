import assert from 'node:assert/strict'
import test from 'node:test'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { startPreparedPlaceDatabase } from './support/prepared-place-database.mjs'

test('attribution backfill batches selected sources, resumes empty credits and preserves concurrent revisions', { timeout: 180_000 }, async () => {
  const database = await startPreparedPlaceDatabase('gotgotgan-attribution-backfill')
  const query = database.pool.query.bind(database.pool)
  let recording = false
  let statements = []
  database.pool.query = (...args) => {
    if (recording) statements.push({ text: typeof args[0] === 'string' ? args[0] : args[0].text, values: args[1] ?? args[0].values })
    return query(...args)
  }
  try {
    const { createCanonicalPlaceKnowledge, PostgresCanonicalPlaceKnowledgeStore } = await import('../../dist/modules/places/index.js')
    const { PostgresCanonicalCatalogProjection, PostgresCatalogAttributionBackfill } = await import('../../dist/modules/search/index.js')
    const { createCatalogAttributionBackfill } = await import('../../dist/entrypoints/catalog/catalog-attribution-backfill.js')
    const at = '2026-10-02T00:00:00.000Z'
    const placeIds = Array.from({ length: 102 }, (_, index) => `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`)
    const store = new PostgresCanonicalPlaceKnowledgeStore(database.pool, { publicationPolicies: {
      'fixture.backfill.v1': { rightsProfileKeys: ['korean-public-basic.v1', 'overture-basic.v1', 'basic-place-disclosure.v1'] },
    }, now: () => new Date(at) })
    const knowledge = createCanonicalPlaceKnowledge(store)
    const context = { actor: { kind: 'policy', reference: 'fixture.backfill.v1' } }
    // Seed the older projection seam: search facts exist, but source notices are still empty.
    const projection = new PostgresCanonicalCatalogProjection(database.pool)
    await database.pool.query(`INSERT INTO taxonomy.node_versions
      (node_key,version,parent_key,label,kind,active,effective_at) VALUES ('fixture.culture',1,NULL,'문화시설','category',true,$1)`, [at])
    await database.pool.query("INSERT INTO areas.area_identities (area_key,created_at) VALUES ('fixture.kr',$1)", [at])
    await database.pool.query(`INSERT INTO areas.area_node_versions
      (area_key,version,country_code,kind,localized_names,default_language_tag,active,effective_at,fingerprint)
      VALUES ('fixture.kr',1,'KR','country','{"ko":"대한민국"}','ko',true,$1,repeat('a',64))`, [at])

    async function fact(placeId, sourceKey, rightsProfileKey, fact, datasets = [], licenses = []) {
      const sourceObservationId = randomUUID()
      const externalPlaceId = randomUUID()
      await database.pool.query(`INSERT INTO places.provider_place_identities
        (provider_key,external_place_id,canonical_place_id,linked_by_decision_id,linked_at) VALUES ($1,$2,$3,$4,$5)`,
      [sourceKey, externalPlaceId, placeId, randomUUID(), at])
      await database.pool.query(`INSERT INTO ingestion.source_observations
        (id,provider_key,external_place_id,acquisition_kind,payload_checksum,parser_version,observed_at,acquired_at,facts,confidence,fingerprint)
        VALUES ($1,$2,$3,'documented-api',repeat('b',64),'fixture.backfill.v1',$4,$4,$5::jsonb,0.9,repeat('c',64))`,
      [sourceObservationId, sourceKey, externalPlaceId, at, JSON.stringify({
        rights: { profileKey: rightsProfileKey, attribution: 'PRIVATE', licenseUrl: 'https://private.invalid/?key=PRIVATE' },
        attributes: { sourceDatasets: JSON.stringify(datasets), sourceLicenseIds: JSON.stringify(licenses) }, captureReference: 'PRIVATE',
      })])
      const assertion = { assertionId: randomUUID(), subject: { kind: 'provider-identity', providerKey: sourceKey, externalPlaceId },
        fact, sourceObservationId, observedAt: at, confidence: 0.9, rightsProfileKey }
      assert.equal((await knowledge.assertFacts({ schemaVersion: 'catalog-fact-assertion-batch.v1', batchId: randomUUID(), recordedAt: at,
        assertions: [assertion] }, context)).outcome, 'accepted')
      return assertion
    }

    const selectedByPlace = new Map()
    const supporting = []
    for (const [index, placeId] of placeIds.entries()) {
      await database.pool.query('INSERT INTO places.canonical_places (id) VALUES ($1)', [placeId])
      const rich = index < 4
      const name = await fact(placeId, rich ? 'kr-barrierfree-cultural' : 'private-fixture',
        rich ? 'korean-public-basic.v1' : 'basic-place-disclosure.v1', { kind: 'name', value: { text: `출처 일괄 검증 ${index + 1}`, languageTag: 'ko' } })
      const assertions = [name]
      const selected = [name]
      const profile = { displayName: { value: name.fact.value, sourceAssertionId: name.assertionId },
        formattedAddress: null, location: null, phone: null, website: null, operationalStatus: null, openingHours: null,
        taxonomyAssignments: [], areaAssignments: [], media: [] }
      if (rich) {
        for (const [field, kind, value] of [
          ['formattedAddress', 'formatted-address', { text: '서울 성동구 테스트로 1', languageTag: 'ko' }],
          ['location', 'location', { latitude: 37.5, longitude: 127 }],
          ['phone', 'phone', { display: '02-123-4567', e164: '+8221234567' }],
          ['website', 'website', { uri: 'https://example.com/culture' }],
          ['operationalStatus', 'operational-status', { status: 'operating' }],
          ['openingHours', 'opening-hours', { timeZone: 'Asia/Seoul', weeklyPeriods: [{
            opens: { dayOfWeek: 'monday', localTime: '10:00' }, closes: { dayOfWeek: 'monday', localTime: '18:00' },
          }] }],
        ]) {
          const assertion = await fact(placeId, 'kr-barrierfree-cultural', 'korean-public-basic.v1', { kind, value })
          assertions.push(assertion)
          selected.push(assertion)
          profile[field] = { value, sourceAssertionId: assertion.assertionId }
        }
        const category = await fact(placeId, 'kr-overture', 'overture-basic.v1',
          { kind: 'taxonomy', value: { key: 'fixture.culture', version: 1, role: 'primary' } },
          ['Overture', 'Foursquare'], ['CDLA-Permissive-2.0', 'Apache-2.0'])
        const area = await fact(placeId, 'kr-sbiz', 'korean-public-basic.v1',
          { kind: 'area', value: { key: 'fixture.kr', version: 1, role: 'primary' } })
        const extra = await fact(placeId, 'kr-overture', 'overture-basic.v1', { kind: 'name', value: { text: 'PRIVATE' } },
          ['Overture', 'AllThePlaces'], ['CDLA-Permissive-2.0', 'CC0-1.0'])
        assertions.push(category, area, extra)
        selected.push(category, area)
        supporting.push(extra)
        profile.taxonomyAssignments = [{ ...category.fact.value, sourceAssertionId: category.assertionId }]
        profile.areaAssignments = [{ ...area.fact.value, sourceAssertionId: area.assertionId }]
      }
      selectedByPlace.set(placeId, selected)
      const result = await knowledge.publishProfile({ schemaVersion: 'catalog-publish-profile-command.v1', commandId: randomUUID(), placeId,
        expectedRevision: null, policyVersion: 'fixture.backfill.v1', rationale: 'isolated attribution backfill fixture',
        evidenceAssertionIds: assertions.map(assertion => assertion.assertionId), profile }, context)
      assert.equal(result.outcome, 'accepted')
      assert.equal(await projection.projectProfile(result.currentProfile), 'projected')
    }
    const assignedEvidence = (await database.pool.query(`SELECT evidence_role FROM places.canonical_place_profile_evidence
      WHERE canonical_place_id=ANY($1::uuid[]) AND fact_kind IN ('taxonomy','area')`, [placeIds.slice(0, 4)])).rows
    assert.equal(assignedEvidence.length, 8)
    assert.ok(assignedEvidence.every(row => row.evidence_role === 'supporting'))

    async function documents() {
      return (await database.pool.query(`SELECT place_id,attributions,to_jsonb(document)-'attributions' AS facts,xmin::text AS row_version
        FROM search.place_documents AS document ORDER BY place_id`)).rows
    }
    const backfillStatements = []
    async function observe(action) {
      statements = []
      recording = true
      try {
        const result = await action()
        backfillStatements.push(...statements)
        return { result, statements }
      } finally { recording = false }
    }
    function assertBatchedSources(statements, ids) {
      const canonicalSources = statements.filter(({ text }) => /\bFROM\s+places\.canonical_place_fact_assertions\b/i.test(text))
      const observations = statements.filter(({ text }) => /\bFROM\s+ingestion\.source_observations\b/i.test(text))
      assert.equal(canonicalSources.length, 1)
      assert.equal(observations.length, 1)
      const selected = ids.flatMap(id => selectedByPlace.get(id))
      assert.deepEqual(canonicalSources[0].values[0].toSorted(), selected.map(fact => fact.assertionId).toSorted())
      assert.deepEqual(observations[0].values[0].toSorted(), selected.map(fact => fact.sourceObservationId).toSorted())
      assert.ok(supporting.every(fact => !canonicalSources[0].values[0].includes(fact.assertionId) &&
        !observations[0].values[0].includes(fact.sourceObservationId)))
    }
    const initial = await documents()
    assert.ok(initial.every(document => document.attributions.length === 0))
    const backfill = createCatalogAttributionBackfill(database.pool)
    const first = await observe(() => backfill.runPage())
    assert.deepEqual(first.result, { scanned: 100, updated: 4, unchangedOrSkipped: 96, nextCursor: placeIds[99], complete: false })
    assertBatchedSources(first.statements, placeIds.slice(0, 100))
    assert.equal(first.statements.find(({ text }) => /\bFROM\s+ingestion\.source_observations\b/i.test(text)).values[0].length, 132)
    const afterFirst = await documents()
    assert.deepEqual(afterFirst.map(document => document.facts), initial.map(document => document.facts))
    for (const document of afterFirst.slice(0, 4)) {
      assert.deepEqual(document.attributions.map(source => source.label).toSorted(), [
        '한국문화정보원 · 전국 배리어프리 문화예술관광지', 'Overture Maps Foundation',
        'Foursquare · Apache License 2.0', '소상공인시장진흥공단 · 상가(상권)정보',
      ].toSorted())
      assert.ok(!JSON.stringify(document.attributions).match(/PRIVATE|AllThePlaces|sourceAssertionId|sourceObservationId|captureReference/))
    }
    assert.deepEqual(afterFirst.slice(4).map(document => document.row_version), initial.slice(4).map(document => document.row_version))

    // Resume in a new instance; legitimately empty attribution lists still advance the cursor.
    const resumed = await observe(() => createCatalogAttributionBackfill(database.pool).runPage(first.result.nextCursor))
    assert.deepEqual(resumed.result, { scanned: 2, updated: 0, unchangedOrSkipped: 2, nextCursor: placeIds[101], complete: true })
    assertBatchedSources(resumed.statements, placeIds.slice(100))
    assert.deepEqual(await documents(), afterFirst)
    const replayed = await observe(() => createCatalogAttributionBackfill(database.pool).runPage())
    assert.deepEqual(replayed.result, { scanned: 98, updated: 0, unchangedOrSkipped: 98, nextCursor: placeIds[101], complete: true })
    assertBatchedSources(replayed.statements, placeIds.slice(4))
    assert.deepEqual(await documents(), afterFirst)
    const complete = await observe(() => backfill.runPage(resumed.result.nextCursor))
    assert.deepEqual(complete.result, { scanned: 0, updated: 0, unchangedOrSkipped: 0, nextCursor: placeIds[101], complete: true })
    assert.ok(complete.statements.every(({ text }) => !/\bFROM\s+(?:places\.canonical_place_fact_assertions|ingestion\.source_observations)\b/i.test(text)))

    const repair = new PostgresCatalogAttributionBackfill(database.pool)
    const pending = await repair.readPage(placeIds[99])
    assert.deepEqual(pending, placeIds.slice(100).map(placeId => ({ placeId, canonicalRevision: 1 })))
    await database.pool.query('UPDATE search.place_documents SET canonical_profile_revision=2,source_version=2 WHERE place_id=$1', [pending[0].placeId])
    const beforeWrite = await documents()
    const credits = [{ label: 'Fixture source', uri: 'https://example.com/source' }]
    const changes = pending.map(document => ({ ...document, attributions: credits }))
    assert.equal((await observe(() => repair.write(changes))).result, 1)
    const afterWrite = await documents()
    assert.deepEqual(afterWrite.map(document => document.facts), beforeWrite.map(document => document.facts))
    assert.deepEqual(afterWrite[100].attributions, [])
    assert.equal(afterWrite[100].row_version, beforeWrite[100].row_version)
    assert.deepEqual(afterWrite[101].attributions, credits)
    assert.equal((await observe(() => repair.write(changes))).result, 0)
    assert.deepEqual(await documents(), afterWrite)

    assert.ok(backfillStatements.every(({ text }) => !/lock_catalog_change_feed|catalog_projection_checkpoints|catalog_projection_repairs/i.test(text)))
    const writes = backfillStatements.filter(({ text }) => /^\s*UPDATE\b/i.test(text))
    assert.ok(writes.length > 0)
    for (const { text } of writes) {
      assert.match(text, /^\s*UPDATE\s+search\.place_documents\b/i)
      const assignments = text.match(/\bSET\s+([\s\S]*?)\s+FROM\b/i)?.[1]
      assert.match(assignments ?? '', /^attributions\s*=\s*repair\.attributions$/i)
    }
  } finally {
    database.pool.query = query
    await database.close()
  }
})

test('private CLI reports resume completed passes and reject malformed cursors', { timeout: 30_000 }, async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gotgotgan-attribution-report-'))
  try {
    const credential = path.join(directory, 'runtime-url')
    const report = path.join(directory, 'progress.json')
    const cli = fileURLToPath(new URL('../../dist/entrypoints/cli/backfill-catalog-attributions.js', import.meta.url))
    // This fixture cannot connect; a completed pass must succeed without attempting a DB query.
    const connectionString = 'postgres://place_app:fixture@127.0.0.1:1/place'
    await writeFile(credential, `${connectionString}\n`, { mode: 0o600, flag: 'wx' })
    const progress = { schemaVersion: 'catalog-attribution-backfill.v1',
      databaseScope: createHash('sha256').update(JSON.stringify(['127.0.0.1', '1', '/place', 'place_app'])).digest('hex'),
      cursor: randomUUID(), scanned: 102, updated: 4, unchangedOrSkipped: 98, complete: true }
    const run = () => promisify(execFile)(process.execPath, [cli, '--report', report], {
      env: { ...process.env, PLACE_DATABASE_URL_FILE: credential }, timeout: 10_000, maxBuffer: 64 * 1024,
    })
    await t.test('completed report remains byte-for-byte unchanged without a reachable database', async () => {
      const original = Buffer.from(`${JSON.stringify(progress, null, 2)}\n`)
      await writeFile(report, original, { mode: 0o600, flag: 'wx' })
      const result = await run()
      assert.equal(result.stdout, 'Catalog source notice pass complete; 4 updated.\n')
      assert.equal(result.stderr, '')
      for (const privateValue of [connectionString, progress.cursor, progress.databaseScope, credential, report]) {
        assert.ok(!result.stdout.includes(privateValue))
      }
      assert.deepEqual(await readFile(report), original)
    })
    await t.test('invalid cursor fails before overwriting its private report', async () => {
      const original = Buffer.from(`${JSON.stringify({ ...progress, cursor: 'PRIVATE-invalid-cursor' }, null, 2)}\n`)
      await writeFile(report, original, { mode: 0o600 })
      await assert.rejects(run(), error => {
        assert.equal(error.code, 1)
        assert.equal(error.stdout, '')
        assert.equal(error.stderr, 'Catalog source notice backfill failed. Completed page updates were preserved; resume with the same private report.\n')
        for (const privateValue of [connectionString, 'PRIVATE-invalid-cursor', progress.databaseScope, credential, report]) {
          assert.ok(!error.stderr.includes(privateValue))
        }
        return true
      })
      assert.deepEqual(await readFile(report), original)
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
})
