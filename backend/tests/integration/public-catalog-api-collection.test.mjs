import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { startPreparedPlaceDatabase } from './support/prepared-place-database.mjs'

const sqlText = query => typeof query === 'string' ? query : query.text
const deferred = () => {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}
function interceptPool(pool, intercept) {
  return new Proxy(pool, {
    get(target, property) {
      if (property === 'query') return (...arguments_) => intercept(arguments_, () => target.query(...arguments_))
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
function queryGate(pool, matches) {
  const reached = deferred(), released = deferred()
  let paused = false
  return {
    reached: reached.promise,
    release: released.resolve,
    pool: interceptPool(pool, async (arguments_, execute) => {
      if (!paused && matches(sqlText(arguments_[0]))) {
        paused = true
        reached.resolve()
        await released.promise
      }
      return execute()
    }),
  }
}
async function reachGate(gate, operation) {
  let timer
  try {
    await Promise.race([
      gate.reached,
      operation.then(() => { throw new Error('Processing completed before its expected query gate') }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Processing did not reach its query gate')), 10_000) }),
    ])
  } finally { clearTimeout(timer) }
}
const restaurant = (id, changed = '20200101100000', changes = {}) => ({
  OPN_ATMY_GRP_CD: '111', MNG_NO: id, BPLC_NM: `실제 API 식당 ${id}`,
  ROAD_NM_ADDR: `서울특별시 중구 테스트로 ${id}`, LOTNO_ADDR: `서울특별시 중구 테스트동 ${id}`,
  SALS_STTS_CD: '01', DTL_SALS_STTS_NM: '영업', DAT_UPDT_PNT: changed, UPTAE_NM: '한식',
  CRD_INFO_X: '200000', CRD_INFO_Y: '500000', extraUnnormalizedField: `raw-${id}`, ...changes,
})
const externalId = id => `07_24_04_P:111:${id}`
const windowBetween = (from, to) => ({ fromInclusive: `2020-01-${from}T00:00:00.000Z`, toExclusive: `2020-01-${to}T00:00:00.000Z` })

test('verified API artifacts reach PG publication and advance only completed source windows', { timeout: 240_000 }, async t => {
  const artifacts = await mkdtemp(path.join(os.tmpdir(), 'gotgotgan-public-api-integration-'))
  let scenario = { rows: [], failPage: undefined }
  let requestCount = 0
  const serviceKey = 'loopback-fixture-service-key'
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    const page = Number(url.searchParams.get('pageNo'))
    const pageSize = Number(url.searchParams.get('numOfRows'))
    requestCount += 1
    if (page === scenario.failPage) {
      response.writeHead(503, { 'content-type': 'application/json' })
      response.end('{}')
      return
    }
    const rows = typeof scenario.rows === 'function' ? scenario.rows(url) : scenario.rows
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ response: { header: { resultCode: '00' }, body: {
      items: { item: rows.slice((page - 1) * pageSize, page * pageSize) }, totalCount: rows.length, pageNo: page, numOfRows: pageSize,
    } } }))
  })
  let database
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const fetcher = (input, init) => {
      const original = new URL(String(input))
      assert.equal(original.protocol, 'https:')
      assert.equal(original.hostname, 'apis.data.go.kr')
      // Production still constructs and records the official HTTPS request. Only transport reaches this local HTTP fixture.
      return fetch(new URL(original.pathname + original.search, `http://127.0.0.1:${address.port}`), init)
    }
    database = await startPreparedPlaceDatabase('gotgotgan-public-api')
    const { capturePublicCatalogApiArtifact, readPublicCatalogApiArtifact, replayPublicCatalogApiArtifact,
      PostgresPublicCatalogStore, PostgresPublicCatalogCheckpoints, normalizePublicCatalogRow,
      stagePublicCatalog, processPublicCatalog } = await import('../../dist/modules/ingestion/index.js')
    const { publicCatalogSource, publicCatalogSources } = await import('../../dist/entrypoints/catalog/public-catalog-sources.js')
    const { publicCatalogApiPartition, processPublicCatalogApiArtifact } = await import('../../dist/entrypoints/catalog/public-catalog-api-collection.js')
    const { publicCatalogUuid, createPublicCatalogPublication } = await import('../../dist/entrypoints/catalog/public-catalog-publication.js')
    const { createCanonicalPlaceKnowledge, PostgresCanonicalPlaceKnowledgeStore } = await import('../../dist/modules/places/index.js')
    const source = publicCatalogSource('restaurants')
    const store = new PostgresPublicCatalogStore(database.pool)
    const checkpoints = new PostgresPublicCatalogCheckpoints(database.pool)
    const knowledge = createCanonicalPlaceKnowledge(new PostgresCanonicalPlaceKnowledgeStore(database.pool))
    const firstWindow = windowBetween('01', '02')
    let first, firstReport, partitionKey
    let captureNumber = 0
    const capture = async (rows, options = {}, failPage) => {
      scenario = { rows, failPage }
      const sourceName = options.sourceName ?? 'restaurants'
      const { sourceName: _, ...request } = options
      return capturePublicCatalogApiArtifact({ directory: path.join(artifacts, `capture-${++captureNumber}`), api: {
        source: publicCatalogSource(sourceName), endpoint: publicCatalogSources[sourceName].apiEndpoint,
        mode: 'changes', window: firstWindow, municipalityCode: sourceName === 'restaurants' ? '111' : undefined,
        pageSize: 2, serviceKey, fetcher, ...request,
      } })
    }
    const runInput = (artifact, parserVersion = 'public-catalog.v1') => ({
      id: publicCatalogUuid('public-run', artifact.manifest.request.source.sourceKey, artifact.sha256, parserVersion, ''),
      sourceKey: artifact.manifest.request.source.sourceKey, artifactSha256: artifact.sha256, parserVersion,
      acquiredAt: artifact.manifest.acquiredAt, acquisitionKind: 'documented-api',
    })
    const processArtifact = (artifact, options = {}, pool = database.pool) => processPublicCatalogApiArtifact(pool, artifact,
      { sourceName: 'restaurants', concurrency: 1, ...options })
    const progress = () => checkpoints.read(source.sourceKey, partitionKey)
    const profileCount = async placeId => (await database.pool.query(
      'SELECT count(*)::int AS n FROM places.canonical_place_profile_revisions WHERE canonical_place_id=$1', [placeId],
    )).rows[0].n
    const document = async (providerKey, id) => (await database.pool.query(`SELECT document.place_id,document.display_name,
      document.operational_status,document.evidence_status,document.canonical_profile_revision::int AS revision,
      document.primary_taxonomy_label,document.attributions,document.search_text,
      ST_X(document.location) AS longitude,ST_Y(document.location) AS latitude
      FROM places.provider_place_identities AS identity JOIN search.place_documents AS document ON document.place_id=identity.canonical_place_id
      WHERE identity.provider_key=$1 AND identity.external_place_id=$2`, [providerKey, id])).rows[0]
    const observations = async (providerKey, id) => (await database.pool.query(`SELECT id,fingerprint,acquisition_kind,facts
      FROM ingestion.source_observations WHERE provider_key=$1 AND external_place_id=$2 ORDER BY acquired_at,id`, [providerKey, id])).rows
    const outcomes = async runId => (await database.pool.query(`SELECT row_number::int AS row_number,outcome,reason,place_id
      FROM ingestion.public_catalog_rows WHERE run_id=$1 ORDER BY row_number`, [runId])).rows
    const assertSourceLockHeld = async sourceKey => {
      const contender = await database.pool.connect()
      try {
        assert.equal((await contender.query(`SELECT pg_try_advisory_lock(hashtextextended('place.public-catalog:'||$1,0)) AS locked`,
          [sourceKey])).rows[0].locked, false, 'The processing promise must retain the source acquisition lock')
      } finally { await contender.query('SELECT pg_advisory_unlock_all()'); contender.release() }
    }
    const assertSourceLockReleased = async sourceKey => {
      const contender = await database.pool.connect()
      try {
        assert.equal((await contender.query(`SELECT pg_try_advisory_lock(hashtextextended('place.public-catalog:'||$1,0)) AS locked`,
          [sourceKey])).rows[0].locked, true)
      } finally { await contender.query('SELECT pg_advisory_unlock_all()'); contender.release() }
    }

    await t.test('native fields, API credits and explicit initialization; changes promise retains its actual PG lock', async () => {
      const rows = [restaurant('1'), restaurant('2', '20200101110000', { CRD_INFO_X: '', CRD_INFO_Y: '' }),
        restaurant('3', '20200101120000', { SALS_STTS_CD: '03', DTL_SALS_STTS_NM: '폐업', CLSBIZ_YMD: '20200101' }),
        restaurant('invalid', '20200101130000', { BPLC_NM: '' })]
      const beforeRequests = requestCount
      first = await capture(rows)
      assert.equal(requestCount - beforeRequests, 2)
      assert.equal(first.manifest.sourceRows, 4)
      assert.equal(first.manifest.rowCount, 4)
      assert.equal(first.manifest.rawRows.count, 4)
      assert.ok(!JSON.stringify(first.manifest).includes(serviceKey), 'Public artifact metadata excludes its transport credential')
      const replayed = []
      for await (const row of replayPublicCatalogApiArtifact(await readPublicCatalogApiArtifact(first.directory))) replayed.push(row)
      assert.equal(requestCount - beforeRequests, 2, 'Verified replay makes no HTTP requests')
      assert.equal(replayed[0].rowNumber, 1)
      assert.equal(replayed[0].result.record.externalId, externalId('1'))
      assert.equal(replayed[0].result.record.sourceModifiedAt, '2020-01-01T01:00:00.000Z')
      assert.equal(JSON.parse((await readFile(path.join(first.directory, 'rows.ndjson'), 'utf8')).split('\n')[0]).rawRow.extraUnnormalizedField, 'raw-1')
      partitionKey = publicCatalogApiPartition(first.manifest.request)
      await assert.rejects(() => processArtifact(first), /explicit initial boundary/)
      assert.equal(await progress(), undefined)
      assert.equal((await database.pool.query('SELECT count(*)::int n FROM places.canonical_place_profile_revisions')).rows[0].n, 0)
      assert.equal((await database.pool.query('SELECT count(*)::int n FROM ingestion.public_catalog_api_windows')).rows[0].n, 0)

      // Returning a processing promise from try/finally previously unlocked before that promise settled.
      // Pause the real checkpoint read, then prove another PG session cannot enter the same source while processing waits.
      const gate = queryGate(database.pool, sql => sql.startsWith('SELECT starts_at,through_exclusive,last_run_id FROM ingestion.public_catalog_checkpoints'))
      const operation = processArtifact(first, { initialize: true }, gate.pool)
      try { await reachGate(gate, operation); await assertSourceLockHeld(source.sourceKey) }
      finally { gate.release(); await operation.catch(() => undefined) }
      firstReport = await operation
      assert.equal(firstReport.outcome, 'advanced')
      assert.deepEqual(firstReport.checkpoint, { startsAt: firstWindow.fromInclusive, throughExclusive: firstWindow.toExclusive, runId: firstReport.runId })
      await assertSourceLockReleased(source.sourceKey)
      assert.deepEqual((await outcomes(firstReport.runId)).map(row => [row.row_number, row.outcome, row.reason]),
        [[1, 'published', null], [2, 'published', null], [3, 'published', null], [4, 'rejected', 'missing-name']])
      const native = await document(source.sourceKey, externalId('1'))
      assert.equal(native.display_name, rows[0].BPLC_NM)
      assert.equal(native.revision, 1)
      assert.equal(native.evidence_status, 'verified')
      assert.equal(native.primary_taxonomy_label, '한식')
      assert.ok(native.search_text.includes(rows[0].ROAD_NM_ADDR))
      assert.ok(Math.abs(native.longitude - 127.00064364119994) < 1e-8)
      assert.ok(Math.abs(native.latitude - 38.002858635912595) < 1e-8)
      assert.deepEqual(native.attributions, [{ label: '공공데이터포털·각 제공기관 · 일반음식점 인허가 정보',
        uri: 'https://www.data.go.kr/data/15154916/openapi.do' }])
      const canonical = await knowledge.readCurrentProfile(native.place_id)
      assert.equal(canonical.status, 'available')
      assert.equal(canonical.currentProfile.profile.formattedAddress.value.text, rows[0].ROAD_NM_ADDR)
      assert.ok(Math.abs(canonical.currentProfile.profile.location.value.latitude - native.latitude) < 1e-8)
      assert.equal(canonical.currentProfile.profile.operationalStatus, null)
      const observation = (await observations(source.sourceKey, externalId('1')))[0]
      assert.equal(observation.acquisition_kind, 'documented-api')
      assert.deepEqual(observation.facts.collection, { runId: firstReport.runId, artifactSha256: first.sha256, acquisitionKind: 'documented-api' })
      assert.equal(observation.facts.jibunAddress, rows[0].LOTNO_ADDR)
      assert.equal((await document(source.sourceKey, externalId('2'))).latitude, null)
      // A permit's closure is preserved in immutable source evidence, not promoted to a venue closure.
      const closed = await document(source.sourceKey, externalId('3'))
      assert.equal(closed.operational_status, null)
      const closedEvidence = (await observations(source.sourceKey, externalId('3')))[0].facts
      assert.deepEqual(closedEvidence.sourceStatus, { scope: 'permit', state: 'present', code: '03', label: '폐업', closedOn: '2020-01-01' })
      assert.equal(closedEvidence.operationalStatus, 'permanently-closed')
    })

    await t.test('overlap, gap refusal and late replay preserve newer facts and the explicit start boundary', async () => {
      const original = await document(source.sourceKey, externalId('1'))
      const replay = await processArtifact(first)
      assert.equal(replay.outcome, 'already-covered')
      assert.equal(await profileCount(original.place_id), 1)
      const changed = await capture([restaurant('1', '20200102100000', { BPLC_NM: '새 API 식당 이름' })], { window: windowBetween('01', '03') })
      const advanced = await processArtifact(changed)
      assert.equal(advanced.outcome, 'advanced')
      assert.equal(advanced.checkpoint.startsAt, firstWindow.fromInclusive)
      assert.equal(advanced.checkpoint.throughExclusive, windowBetween('01', '03').toExclusive)
      assert.equal((await document(source.sourceKey, externalId('1'))).display_name, '새 API 식당 이름')
      assert.equal(await profileCount(original.place_id), 2)
      const gap = await capture([], { window: windowBetween('04', '05') })
      await assert.rejects(() => processArtifact(gap), /without a gap/)
      assert.deepEqual(await progress(), advanced.checkpoint)
      assert.equal((await database.pool.query('SELECT count(*)::int n FROM ingestion.public_catalog_api_windows WHERE run_id=$1', [runInput(gap).id])).rows[0].n, 0)
      const beforeStart = await capture([], { window: { fromInclusive: '2019-12-31T00:00:00.000Z', toExclusive: firstWindow.toExclusive } })
      await assert.rejects(() => processArtifact(beforeStart), /without a gap/)
      // A newly captured old window must be terminally held and cannot replace later selected evidence or move its watermark back.
      const late = await capture([restaurant('1', '20200101100000', { extraUnnormalizedField: 'late-query-original-evidence' })])
      const lateReport = await processArtifact(late)
      assert.equal(lateReport.outcome, 'already-covered')
      assert.deepEqual(await progress(), advanced.checkpoint)
      assert.deepEqual((await outcomes(lateReport.runId)).map(row => [row.outcome, row.reason]), [['held', 'older-source-evidence']])
      assert.equal((await document(source.sourceKey, externalId('1'))).display_name, '새 API 식당 이름')
      assert.equal(await profileCount(original.place_id), 2)
      assert.equal((await processArtifact(first)).outcome, 'already-covered')
      assert.deepEqual(await progress(), advanced.checkpoint)
    })

    await t.test('empty delta can advance; empty full and incomplete HTTP cannot establish publication or progress', async () => {
      const empty = await capture([], { window: windowBetween('03', '04') })
      assert.equal(empty.manifest.rowCount, 0)
      const completed = await processArtifact(empty)
      assert.equal(completed.outcome, 'advanced')
      assert.deepEqual(completed.outcomes, [])
      const emptyFull = await capture([], { mode: 'full', window: undefined })
      await assert.rejects(() => processArtifact(emptyFull), /Empty public source is not a complete snapshot/)
      const unfinished = (await database.pool.query('SELECT staged_at,completed_at FROM ingestion.public_catalog_runs WHERE id=$1', [runInput(emptyFull).id])).rows[0]
      assert.deepEqual(unfinished, { staged_at: null, completed_at: null })
      const incompleteDirectory = path.join(artifacts, `capture-${captureNumber + 1}`)
      const runsBefore = (await database.pool.query('SELECT count(*)::int n FROM ingestion.public_catalog_runs')).rows[0].n
      await assert.rejects(() => capture([restaurant('http1', '20200104100000'), restaurant('http2', '20200104110000'),
        restaurant('http3', '20200104120000')], { window: windowBetween('04', '05') }, 2), /HTTP status 503/)
      const receipt = JSON.parse(await readFile(path.join(incompleteDirectory, 'incomplete.json'), 'utf8'))
      assert.equal(receipt.status, 'incomplete')
      assert.equal(receipt.receivedPages, 1)
      await assert.rejects(() => readPublicCatalogApiArtifact(incompleteDirectory), /acquisition is incomplete/)
      assert.equal((await database.pool.query('SELECT count(*)::int n FROM ingestion.public_catalog_runs')).rows[0].n, runsBefore)
      assert.deepEqual(await progress(), completed.checkpoint)
    })

    await t.test('a failed Search projection leaves pending rows and no progress; replay repairs without another immutable profile', async () => {
      const artifact = await capture([restaurant('recover', '20200104100000')], { window: windowBetween('04', '05') })
      const before = await progress()
      let failures = 0
      const interruptedPool = interceptPool(database.pool, (arguments_, execute) => {
        if (sqlText(arguments_[0]).includes('INSERT INTO search.place_documents') && failures++ === 0) {
          throw new Error('simulated API Search interruption after profile commit')
        }
        return execute()
      })
      // The immutable Places commit precedes Search. A failed downstream projection must not complete the row or checkpoint.
      await assert.rejects(() => processArtifact(artifact, {}, interruptedPool), error => error.code === 'PUBLIC_CATALOG_ROW_FAILED' &&
        /simulated API Search interruption/.test(error.cause?.message))
      assert.equal(failures, 1)
      const run = await store.openRun(runInput(artifact))
      assert.equal(run.staged, true)
      assert.deepEqual((await outcomes(run.id)).map(row => [row.outcome, row.reason]), [['pending', null]])
      assert.equal((await database.pool.query('SELECT completed_at FROM ingestion.public_catalog_runs WHERE id=$1', [run.id])).rows[0].completed_at, null)
      assert.deepEqual(await progress(), before)
      const identity = (await database.pool.query('SELECT canonical_place_id FROM places.provider_place_identities WHERE provider_key=$1 AND external_place_id=$2',
        [source.sourceKey, externalId('recover')])).rows[0]
      assert.ok(identity)
      assert.equal(await profileCount(identity.canonical_place_id), 1)
      assert.equal(await document(source.sourceKey, externalId('recover')), undefined)
      const recovered = await processArtifact(artifact)
      assert.equal(recovered.outcome, 'advanced')
      assert.equal(recovered.checkpoint.throughExclusive, windowBetween('04', '05').toExclusive)
      assert.equal(await profileCount(identity.canonical_place_id), 1)
      assert.equal((await document(source.sourceKey, externalId('recover'))).revision, 1)
      assert.deepEqual((await outcomes(run.id)).map(row => [row.outcome, row.reason]), [['unchanged', null]])
      assert.notEqual((await database.pool.query('SELECT completed_at FROM ingestion.public_catalog_api_windows WHERE run_id=$1', [run.id])).rows[0].completed_at, null)
    })

    await t.test('full processing promise also retains its source lock until publication settles', async () => {
      const artifact = await capture([restaurant('full', '20200106100000')], { mode: 'full', window: undefined })
      const before = await progress()
      const gate = queryGate(database.pool, sql => sql.includes('previous.source_key=$1') && sql.includes('AS published'))
      const operation = processArtifact(artifact, {}, gate.pool)
      try { await reachGate(gate, operation); await assertSourceLockHeld(source.sourceKey) }
      finally { gate.release(); await operation.catch(() => undefined) }
      const report = await operation
      assert.deepEqual((await outcomes(report.runId)).map(row => row.outcome), ['published'])
      assert.equal((await document(source.sourceKey, externalId('full'))).revision, 1)
      assert.deepEqual(await progress(), before, 'Full publication makes no incremental coverage claim')
      await assertSourceLockReleased(source.sourceKey)
    })

    await t.test('Tour event and hidden listings are terminally held while a reviewed place publishes with API credits', async () => {
      const tourSource = publicCatalogSource('tourapi')
      const rows = [
        { contentid: 'tour-event', title: '공개 행사', contenttypeid: '15', showflag: '1', modifiedtime: '20200102100000' },
        { contentid: 'tour-hidden', title: '숨긴 관광지', contenttypeid: '12', showflag: '0', modifiedtime: '20200102110000' },
        { contentid: 'tour-place', title: '공개 관광지', contenttypeid: '12', showflag: '1', modifiedtime: '20200102120000',
          addr1: '서울특별시 종로구', addr2: '테스트로 12', mapx: '127', mapy: '37.5' },
      ]
      const artifact = await capture(url => rows.filter(row => row.showflag === url.searchParams.get('showflag')), {
        sourceName: 'tourapi', municipalityCode: undefined,
        window: { fromInclusive: '2020-01-01T15:00:00.000Z', toExclusive: '2020-01-02T15:00:00.000Z' },
      })
      assert.equal(artifact.manifest.pages.length, 2)
      const report = await processArtifact(artifact, { sourceName: 'tourapi', initialize: true })
      assert.equal(report.outcome, 'advanced')
      const held = (await outcomes(report.runId)).filter(row => row.outcome === 'held')
      assert.deepEqual(held.map(row => row.reason).sort(), ['source-hidden', 'tourism-item-requires-place-type-review'])
      assert.ok(held.every(row => row.place_id === null))
      for (const id of ['tour-event', 'tour-hidden']) {
        const evidence = await observations(tourSource.sourceKey, id)
        assert.equal(evidence.length, 1)
        assert.equal(evidence[0].facts.collection.acquisitionKind, 'documented-api')
        assert.equal(await document(tourSource.sourceKey, id), undefined)
        assert.equal((await database.pool.query('SELECT count(*)::int n FROM places.provider_place_identities WHERE provider_key=$1 AND external_place_id=$2',
          [tourSource.sourceKey, id])).rows[0].n, 0)
      }
      const visible = await document(tourSource.sourceKey, 'tour-place')
      assert.equal(visible.display_name, '공개 관광지')
      assert.equal(visible.latitude, 37.5)
      assert.deepEqual(visible.attributions, [{ label: '한국관광공사 · 국문 관광정보', uri: 'https://www.data.go.kr/data/15101578/openapi.do' }])
      assert.equal((await checkpoints.read(tourSource.sourceKey, publicCatalogApiPartition(artifact.manifest.request))).throughExclusive, artifact.manifest.request.window.toExclusive)
      assert.ok(report.checkpointScope.includes('held/rejected'))
    })

    await t.test('submicrosecond register and CAS boundaries fail before query or connection acquisition', async () => {
      let queries = 0, connections = 0
      const measuredPool = new Proxy(database.pool, { get(target, property) {
        if (property === 'query') return (...arguments_) => { queries += 1; return target.query(...arguments_) }
        if (property === 'connect') return (...arguments_) => { connections += 1; return target.connect(...arguments_) }
        const value = Reflect.get(target, property, target)
        return typeof value === 'function' ? value.bind(target) : value
      } })
      const guarded = new PostgresPublicCatalogCheckpoints(measuredPool)
      const run = await store.openRun(runInput(first))
      const before = await progress()
      const input = { run, partitionKey, window: firstWindow }
      // PG preserves microseconds while node-postgres Date truncates them. Accepting .000001 poisoned the next raw timestamp CAS.
      const micro = { ...firstWindow, fromInclusive: '2020-01-01T00:00:00.000001Z' }
      await assert.rejects(() => guarded.register({ ...input, window: micro }), /whole-second boundaries/)
      await assert.rejects(() => guarded.advance({ ...input, window: micro, expectedThrough: before.throughExclusive }), /whole-second boundaries/)
      await assert.rejects(() => guarded.advance({ ...input, expectedThrough: '2020-01-05T00:00:00.000001Z' }), /whole-second boundaries/)
      assert.deepEqual({ queries, connections }, { queries: 0, connections: 0 })
      assert.deepEqual(await progress(), before)
    })

    await t.test('terminal proof, concurrent initialization and stale CAS reject progress without losing receipts', async () => {
      const artifact = await capture([], { municipalityCode: '333', window: windowBetween('06', '07') })
      const key = publicCatalogApiPartition(artifact.manifest.request)
      const inputs = []
      for (const parserVersion of ['public-catalog.initial-a', 'public-catalog.initial-b']) {
        await processArtifact(artifact, { parserVersion, stageOnly: true })
        const run = await store.openRun(runInput(artifact, parserVersion))
        const input = { run, partitionKey: key, window: artifact.manifest.request.window }
        await checkpoints.register(input)
        await assert.rejects(() => checkpoints.advance(input), /completed matching API run/)
        assert.equal(await checkpoints.read(source.sourceKey, key), undefined)
        await store.finish(run.id)
        inputs.push(input)
      }
      const initializations = await Promise.allSettled(inputs.map(input => checkpoints.advance(input)))
      assert.equal(initializations.filter(result => result.status === 'fulfilled').length, 1)
      assert.equal(initializations.filter(result => result.status === 'rejected').length, 1)
      const firstProgress = await checkpoints.read(source.sourceKey, key)
      assert.equal(firstProgress.startsAt, artifact.manifest.request.window.fromInclusive)
      assert.equal(firstProgress.throughExclusive, artifact.manifest.request.window.toExclusive)
      const next = await capture([], { municipalityCode: '333', window: windowBetween('07', '08') })
      await processArtifact(next, { stageOnly: true })
      const nextRun = await store.openRun(runInput(next))
      const nextInput = { run: nextRun, partitionKey: key, window: next.manifest.request.window }
      await checkpoints.register(nextInput)
      await store.finish(nextRun.id)
      await assert.rejects(() => checkpoints.advance({ ...nextInput, expectedThrough: artifact.manifest.request.window.fromInclusive }), /changed|compare-and-set/)
      assert.deepEqual(await checkpoints.read(source.sourceKey, key), firstProgress)
      assert.equal((await database.pool.query('SELECT completed_at FROM ingestion.public_catalog_api_windows WHERE run_id=$1', [nextRun.id])).rows[0].completed_at, null)
      const advanced = await checkpoints.advance({ ...nextInput, expectedThrough: firstProgress.throughExclusive })
      assert.equal(advanced.outcome, 'advanced')
      assert.equal((await checkpoints.advance({ ...inputs[0], expectedThrough: advanced.checkpoint.throughExclusive })).outcome, 'already-covered')
      assert.deepEqual(await checkpoints.read(source.sourceKey, key), advanced.checkpoint)
    })

    await t.test('new file provenance publishes while legacy NULL acquisition preserves its observation identity on replay', async () => {
      const publisher = await createPublicCatalogPublication(database.pool)
      const accepted = id => {
        const result = normalizePublicCatalogRow(restaurant(id, '20200110100000'), source)
        assert.equal(result.outcome, 'accepted')
        return result.record
      }
      const openAndStage = async (id, acquisitionKind) => {
        const record = accepted(id)
        const input = { id: randomUUID(), sourceKey: source.sourceKey,
          artifactSha256: createHash('sha256').update(id).digest('hex'), parserVersion: 'public-catalog.v1',
          acquiredAt: '2020-01-11T00:00:00.000Z', ...(acquisitionKind ? { acquisitionKind } : {}) }
        const run = await store.openRun(input)
        async function* rows() { yield { rowNumber: 2, result: { outcome: 'accepted', record } } }
        await stagePublicCatalog(run, rows(), store)
        const staged = await store.openRun(input)
        await processPublicCatalog(staged, store, publisher, 1)
        return { record, input, run: staged }
      }
      const file = await openAndStage('dataset-file', 'dataset-file')
      const fileEvidence = (await observations(source.sourceKey, file.record.externalId))[0]
      assert.equal(fileEvidence.acquisition_kind, 'dataset-file')
      assert.deepEqual(fileEvidence.facts.collection, { runId: file.run.id, artifactSha256: file.run.artifactSha256, acquisitionKind: 'dataset-file' })
      assert.equal((await document(source.sourceKey, file.record.externalId)).attributions[0].uri, 'https://www.data.go.kr/data/15045016/fileData.do')
      const legacy = await openAndStage('legacy-null')
      const before = await observations(source.sourceKey, legacy.record.externalId)
      assert.equal(before.length, 1)
      assert.equal(before[0].acquisition_kind, 'documented-api')
      assert.equal(before[0].facts.collection, undefined)
      // Upgrading transport metadata on reopening an old NULL run would change the deterministic immutable observation fingerprint.
      const reopened = await store.openRun({ ...legacy.input, acquisitionKind: 'dataset-file', acquiredAt: '2020-01-12T00:00:00.000Z' })
      assert.equal(reopened.acquisitionKind, undefined)
      assert.equal(reopened.acquiredAt, legacy.run.acquiredAt)
      assert.equal((await publisher.publish(legacy.record, reopened)).outcome, 'unchanged')
      assert.deepEqual(await observations(source.sourceKey, legacy.record.externalId), before)
      assert.equal(await profileCount((await document(source.sourceKey, legacy.record.externalId)).place_id), 1)
      assert.equal((await database.pool.query('SELECT acquisition_kind FROM ingestion.public_catalog_runs WHERE id=$1', [legacy.run.id])).rows[0].acquisition_kind, null)
    })
  } finally {
    await database?.close()
    await new Promise(resolve => server.close(resolve))
    server.closeAllConnections()
    if (path.dirname(path.resolve(artifacts)) !== path.resolve(os.tmpdir()) || !path.basename(artifacts).startsWith('gotgotgan-public-api-integration-')) {
      throw new Error('Refuse to remove a directory not created by this API fixture')
    }
    await rm(artifacts, { recursive: true, force: true })
  }
})
