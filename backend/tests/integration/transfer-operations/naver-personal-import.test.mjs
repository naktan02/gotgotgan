import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { buildHttpApplication } from '../../../dist/entrypoints/http/app.js'
import { runTransferOnce } from './run-transfer-once.mjs'
import {
  startReadyTransferOperationsFixture, transferOperationIds,
} from './transfer-operations-postgres-fixture.mjs'

const { memberId, otherMemberId, connectionId, placeId } = transferOperationIds
const at = '2026-09-05T03:00:00.000Z'
const sourceListId = 'naver-list'
const list = (ids) => ({
  sourceListId, sourcePosition: 0, observedName: '네이버 모음',
  items: ids.map((id, sourcePosition) => ({
    sourceItemId: 'bookmark-' + sourcePosition, sourcePosition,
    providerPlaceId: 'naver-' + id, observedName: '별칭 ' + id,
    observedAddress: '서울 중구', observedCategory: '음식점', observedLocation: { latitude: 37.5, longitude: 127 },
    match: id === 'known' ? { status: 'matched', placeId } : { status: 'unresolved', reason: 'missing-identity' },
  })),
})

async function capture(fixture, ids, ownerMemberId = memberId) {
  const importSourceId = randomUUID()
  await fixture.database.pool.query(
    `INSERT INTO transfers.import_sources (
       id, owner_membership_id, provider_key, source_kind,
       connection_id, acquisition_method, authorization_basis, created_at
     ) VALUES ($1,$2,'naver','one-shot',NULL,'shared-link','link-possession',$3)`,
    [importSourceId, ownerMemberId, at],
  )
  const { snapshot } = await fixture.transfers.recordSourceSnapshotV3({
    snapshotId: randomUUID(), ownerMemberId, providerKey: 'naver',
    source: { kind: 'one-shot', importSourceId, acquisitionMethod: 'shared-link',
      authorizationBasis: 'link-possession', accountAssurance: 'unverified' },
    sourceRevision: randomUUID(), observedAt: at, capturedAt: at,
    provenance: { acquisitionKind: 'structured-web', parserVersion: 'naver-shared-list.v1' },
    lists: [list(ids)],
  })
  return snapshot
}

function setup(fixture) {
  const { database: { pool, runtimeUrl }, library, transfers } = fixture
  const places = new library.PostgresPersonalPlaces(pool)
  const authorizer = async auth => ({ status: 'authorized', memberId: auth === 'b' ? otherMemberId : memberId })
  const app = buildHttpApplication({
    transfers: { authorizer, transfers },
    library: { authorizer, now: () => new Date(at), personalPlaces: places,
      store: new library.PostgresLibraryStore(pool), queries: new library.PostgresLibraryQueries(pool, async () => []) },
  })
  const run = () => runTransferOnce(runtimeUrl)
  const post = async (url, payload, status, auth = 'a') => {
    const response = await app.inject({ method: 'POST', url, headers: { authorization: auth }, payload })
    assert.equal(response.statusCode, status, response.body.slice(0, 400))
    return response.json()
  }
  const command = async (body, status = 201, actor) => (await post('/v4/transfers/import-plan-commands',
    { schemaVersion: 'import-plan-command.v4', commandId: randomUUID(), ...body }, status, actor)).plan
  const draft = (snapshot, targetId = randomUUID(), status, actor) => command({
    kind: 'create', planId: randomUUID(), snapshotId: snapshot.snapshotId,
    expectedSnapshotVersion: snapshot.snapshotVersion, mappings: [{
      sourceListId, target: { kind: 'new', collectionId: targetId, name: '내 목록' },
    }],
  }, status, actor)
  const approve = (plan, status, actor) => command({
    kind: 'approve', planId: plan.planId, expectedPlanRevision: plan.planRevision,
    ...(plan.personalPreview ? { expectedPersonalPreviewVersion: plan.personalPreview.version } : {}),
  }, status, actor)
  const query = (body, status = 200, actor) => post('/v1/library/personal-places/query',
    { schemaVersion: 'personal-place-query.v1', ...body }, status, actor)
  return { app, post, places, command, draft, approve, run, query }
}

async function assertPrivate(pool) {
  const result = await pool.query(`SELECT
    (SELECT count(*)::int FROM places.canonical_places) AS canonical,
    (SELECT count(*)::int FROM places.provider_place_identities) AS identities,
    (SELECT count(*)::int FROM ingestion.provider_place_detail_jobs) AS jobs,
    (SELECT count(*)::int FROM ingestion.source_observations) AS observations,
    (SELECT count(*)::int FROM search.place_documents) AS documents`)
  // The fixture starts with one unrelated canonical place.
  assert.deepEqual(result.rows[0], { canonical: 1, identities: 0, jobs: 0, observations: 0, documents: 0 })
}

test('V4 Naver approval and the real worker preserve a list across captures and isolate restore choices', {
  timeout: 120_000,
}, async () => {
  const fixture = await startReadyTransferOperationsFixture('gotgotgan-naver-private')
  const { app, places, draft, approve, run, query, command } = setup(fixture)
  const { pool } = fixture.database
  try {
    const collectionId = randomUUID()
    const scope = { collectionId, memberId }
    const ids = ['a', 'known', 'c', 'a', 'skip']
    const snapshot = await capture(fixture, ids)
    await draft(snapshot, randomUUID(), 404, 'b')
    await command({
      kind: 'create', planId: randomUUID(), snapshotId: snapshot.snapshotId,
      expectedSnapshotVersion: snapshot.snapshotVersion, memberId: otherMemberId,
      mappings: [{ sourceListId, target: { kind: 'new', collectionId, name: '위조' } }],
    }, 400)
    const initial = await draft(snapshot, collectionId)
    assert.deepEqual(initial.personalPreview?.items.map(row => row.status),
      ['new', 'new', 'new', 'duplicate', 'new'])
    await approve(initial, 404, 'b')
    assert.equal(await run(), 'idle')
    assert.equal(await places.list(scope), undefined)
    await assertPrivate(pool)
    const selected = await command({
      kind: 'decide-item', planId: initial.planId, expectedPlanRevision: initial.planRevision,
      sourceListId, sourceItemId: 'bookmark-4', decision: { kind: 'skip' },
    })
    assert.deepEqual(selected.personalPreview?.items.map(row => row.status), ['new', 'new', 'new', 'duplicate'])
    await approve(initial, 409)
    await approve(selected)
    assert.equal(await run(), 'completed')
    const filtered = await query({ scope: 'find', filters: { region: '중구', category: '음식점',
      near: { latitude: 37.5, longitude: 127, meters: 100 } }, collectionIds: [collectionId] })
    assert.equal(filtered.items.length, 3)
    assert.equal(await run(), 'idle')
    const first = await places.list(scope)
    assert.deepEqual(first.items.map(item => item.name), ['별칭 a', '별칭 known', '별칭 c'])
    assert.ok(first.items.every(item => item.canonicalPlaceId === null))
    const change = async (kind, placeIds) => places.change({
      context: { memberId, operationId: randomUUID(), occurredAt: at }, collectionId,
      expectedVersion: (await places.list(scope)).version, kind, placeIds,
    })
    const removed = first.items.map(item => item.id)
    const stale = await draft(await capture(fixture, ids.slice(0, 2)))
    assert.equal(stale.personalPreview.existingCount, 2)
    assert.equal((await change('remove', removed)).status, 'applied')
    await approve(stale, 409)
    const repeat = await draft(await capture(fixture, ids.slice(0, 2)))
    assert.equal(repeat.mappings[0].target.kind, 'existing')
    assert.equal(repeat.mappings[0].target.collectionId, collectionId)
    assert.equal(repeat.personalPreview.restoreCount, 2)
    assert.equal(repeat.personalPreview.newCount, 0)
    assert.equal(repeat.personalPreview.existingCount, 0)
    await approve(repeat)
    assert.equal(await run(), 'completed')
    assert.deepEqual((await places.list(scope)).items, [])
    const review = { scope: 'review', collectionId, importPlanId: repeat.planId }
    const page = await query({ ...review, limit: 1 })
    assert.ok(page.nextCursor)
    await query({ ...review, importPlanId: initial.planId, cursor: page.nextCursor }, 400)
    assert.deepEqual((await query(review)).items.map(row => row.id).sort(), removed.slice(0, 2).sort())
    await query(review, 404, 'b')
    await change('restore', [removed[1]])
    assert.deepEqual((await query(review)).items.map(row => row.id), [removed[0]])
    assert.deepEqual((await query({ scope: 'recommendations', query: '별칭' })).items.map(row => row.id), [removed[1]])
    const reassigned = await draft(await capture(fixture, ['different-place', 'known']))
    assert.deepEqual(reassigned.personalPreview.items.map(row => row.status), ['conflict', 'existing'])
    await approve(reassigned, 422)
    assert.equal(await run(), 'idle')
    assert.equal((await query({ scope: 'history', query: 'different-place' })).items.length, 0)
    assert.equal((await places.list(scope)).items[0].id, removed[1])
    const theirs = await draft(await capture(fixture, ids.slice(0, 2), otherMemberId), randomUUID(), 201, 'b')
    assert.equal(theirs.mappings[0].target.kind, 'new')
    await approve(theirs, 201, 'b')
    assert.equal(await run(), 'completed')
    const others = await query({ scope: 'history', query: '별칭' }, 200, 'b')
    assert.equal(others.items.length, 2)
    assert.ok(others.items.every(item => !removed.includes(item.id)))
    await assertPrivate(pool)
  } finally {
    await app.close()
    await fixture.close()
  }
})

test('verified Naver imports stay private after cancellation, tampering, a rollback and a replay', {
  timeout: 120_000,
}, async () => {
  const fixture = await startReadyTransferOperationsFixture('gotgotgan-naver-fence')
  const { app, run, places } = setup(fixture)
  const { database: { pool, administratorClient }, transfers, transfersModule, library } = fixture
  const ops = new transfersModule.PostgresTransferOperations(pool)
  const plan = async () => {
    const collectionId = randomUUID()
    const planId = randomUUID()
    const listId = randomUUID()
    const { snapshot } = await transfers.recordSourceSnapshot({
      ownerMemberId: memberId, providerKey: 'naver', connectionId, snapshotId: randomUUID(),
      sourceRevision: randomUUID(), observedAt: at, capturedAt: at,
      provenance: { acquisitionKind: 'browser-network', parserVersion: 'naver-saved.v1' },
      lists: [{ ...list(['a', 'known', 'a']), sourceListId: listId }],
    })
    const created = await transfers.applyImportPlanCommandV3(memberId, {
      schemaVersion: 'import-plan-command.v3', kind: 'create', planId, commandId: randomUUID(),
      snapshotId: snapshot.snapshotId, expectedSnapshotVersion: snapshot.snapshotVersion,
      mappings: [{ sourceListId: listId, target: { kind: 'new', collectionId, name: '인증 목록' } }],
    })
    const command = { schemaVersion: 'import-plan-command.v3', kind: 'approve',
      planId, commandId: randomUUID(), expectedPlanRevision: created.value.planRevision }
    const approved = await transfers.applyImportPlanCommandV3(memberId, command)
    assert.equal(approved.status, 'applied')
    const { operation_id: operationId } = (await pool.query(
      'SELECT operation_id FROM transfers.import_plans WHERE id = $1', [planId],
    )).rows[0]
    return { command, operationId, collectionId, snapshotId: snapshot.snapshotId }
  }
  try {
    const cancelled = await plan()
    const current = await ops.get(memberId, cancelled.operationId)
    await ops.command(memberId, { commandId: randomUUID(), operationId: cancelled.operationId,
      expectedOperationRevision: current.operationRevision, action: 'cancel' })
    assert.ok(['cancelled', 'idle'].includes(await run()))
    assert.equal(await places.list({ memberId, collectionId: cancelled.collectionId }), undefined)
    await assertPrivate(pool)

    const changed = await plan()
    const swap = `UPDATE transfers.source_snapshot_items SET observed_name = 'changed'
      WHERE snapshot_id = $1 AND source_position = 0`
    await assert.rejects(pool.query(swap, [changed.snapshotId]), { code: '42501' })
    // Simulate corruption outside the runtime account after approval.
    await administratorClient.query(swap, [changed.snapshotId])
    assert.equal(await run(), 'blocked')
    assert.equal(await places.list({ memberId, collectionId: changed.collectionId }), undefined)
    await assertPrivate(pool)

    const recover = await plan()
    const fault = new transfersModule.PostgresImportMaterializationWorker(
      pool, {}, {}, {
        workerId: 'fault', leaseMilliseconds: 30000, maximumBackoffMilliseconds: 1000,
        now: () => new Date(at),
        async writePersonal(client, input) {
          await library.writePersonalImport(client, input)
          throw new Error('simulated interruption before commit')
        },
      },
    )
    assert.equal(await fault.runOnce(), 'retry-scheduled')
    const scope = { memberId, collectionId: recover.collectionId }
    assert.equal(await places.list(scope), undefined)
    assert.equal((await places.search({ memberId, scope: 'history', query: '별칭' })).items.length, 0)
    assert.equal(await run(), 'completed')
    assert.equal((await transfers.applyImportPlanCommandV3(memberId, recover.command)).status, 'replayed')
    assert.equal(await run(), 'idle')
    const result = await places.list(scope)
    assert.deepEqual(result.items.map(row => row.name), ['별칭 a', '별칭 known'])
    assert.ok(result.items.every(row => row.canonicalPlaceId === null))
    await assertPrivate(pool)
  } finally {
    await app.close()
    await fixture.close()
  }
})

test('snapshot and draft SQL calls stay bounded for 2,000 ordered bookmarks', { timeout: 120_000 }, async t => {
  const fixture = await startReadyTransferOperationsFixture('gotgotgan-naver-batch')
  const { database, library, transfersModule } = fixture
  let calls = 0
  function measure(db) {
    return (...args) => {
      calls++
      return db.query(...args)
    }
  }
  const pool = {
    query: measure(database.pool),
    async connect() {
      const client = await database.pool.connect()
      return { query: measure(client), release: discard => client.release(discard) }
    },
  }
  const transfers = new transfersModule.PostgresProviderTransfers({
    pool, collections: new library.PostgresCollectionTransferReader(pool), now: () => new Date(at),
  })
  async function measureDraft(size) {
    calls = 0
    const snapshot = await capture({ database, transfers }, Array.from({ length: size }, (_, n) => String(n)))
    const recording = calls
    const created = await transfers.applyImportPlanCommandV4(memberId, {
      schemaVersion: 'import-plan-command.v4', kind: 'create', commandId: randomUUID(), planId: randomUUID(),
      snapshotId: snapshot.snapshotId, expectedSnapshotVersion: snapshot.snapshotVersion,
      mappings: [{ sourceListId, target: { kind: 'new', collectionId: randomUUID(), name: '일괄 저장' } }],
    })
    assert.equal(created.status, 'applied')
    assert.equal(created.value.mappings[0].preview.items.length, size)
    const measured = { recording, draft: calls - recording }
    t.diagnostic('SQL calls for ' + size + ' items ' + JSON.stringify(measured))
    return { measured, plan: created.value }
  }
  try {
    const one = await measureDraft(1)
    const batch = await measureDraft(2000)
    assert.deepEqual(batch.measured, one.measured)
    const { app, run, approve, places } = setup(fixture)
    try {
      await approve(batch.plan)
      assert.equal(await run(), 'completed')
      const names = []
      let cursor
      do {
        const page = await places.list({
          memberId, collectionId: batch.plan.mappings[0].target.collectionId, cursor, limit: 50,
        })
        names.push(...page.items.map(item => item.name))
        cursor = page.nextCursor
      } while (cursor)
      assert.deepEqual(names, Array.from({ length: 2000 }, (_, n) => '별칭 ' + n))
      await assertPrivate(database.pool)
    } finally {
      await app.close()
    }
  } finally {
    await fixture.close()
  }
})

test('One-time member capture saves private lists, duplicate memberships and pins only after approval', async t => {
  const fixture = await startReadyTransferOperationsFixture('gotgotgan-personal-browser')
  const { app, post, places, command, approve, run } = setup(fixture)
  t.after(async () => { await app.close(); await fixture.close() })
  const { pool } = fixture.database
  const path = '/v1/transfers/personal-imports'
  const pin = { bookmarkId: 'pin', name: '여기', location: { latitude: 37, longitude: 127 } }
  const point = { bookmarkId: '1', name: '라멘', providerPlaceId: '1234', note: '현금만\n가능', comment: '좌석 있음' }
  const folder = { listId: 'private', name: '비공개', bookmarks: [point, pin] }
  const batch = { schemaVersion: 'personal-import.v1', commandId: randomUUID(), providerKey: 'naver',
    lists: [folder, { listId: 'second', name: '기본', bookmarks: [point] },
      ...Array.from({ length: 49 }, (_, n) => ({ listId: 'empty-' + n, name: '빈 목록', bookmarks: [] }))] }
  await post(path, { ...batch, memberId: otherMemberId }, 400)
  await post(path, { ...batch, lists: [{ ...folder, bookmarks: [{ ...point, memo: 'secret' }] }] }, 400)
  await post(path, { ...batch, lists: [folder, folder] }, 400)
  await post(path, { ...batch, lists: [{ ...folder, bookmarks: [point, point] }] }, 400)
  const result = await post(path, batch, 201)
  assert.deepEqual(result.snapshots.map(s => s.lists.length), [50, 1])
  assert.deepEqual((await post(path, batch, 200)).snapshots, result.snapshots)
  await post(path, { ...batch, lists: [folder] }, 409)
  const [snapshot] = result.snapshots
  const create = { kind: 'create', planId: randomUUID(), snapshotId: snapshot.snapshotId,
    expectedSnapshotVersion: snapshot.snapshotVersion, mappings: snapshot.lists.slice(0, 3).map(list => ({
      sourceListId: list.sourceListId, target: { kind: 'new', collectionId: randomUUID(), name: list.name },
    })) }
  await command(create, 404, 'b')
  const plan = await command(create)
  const signals = async () => (await pool.query(
    'SELECT provider_key,provider_place_id FROM library.place_check_requests_v1')).rows
  assert.deepEqual(await signals(), [])
  assert.equal((await pool.query('SELECT count(*)::int n FROM library.personal_places WHERE canonical_place_id IS NULL')).rows[0].n, 0)
  await approve(plan)
  assert.equal(await run(), 'completed')
  const lists = await Promise.all(create.mappings.map(m => places.list({ memberId, collectionId: m.target.collectionId })))
  assert.deepEqual(lists.map(l => l.items.map(row => row.name)), [['라멘', '여기'], ['라멘'], []])
  assert.deepEqual(await signals(), [{ provider_key: 'naver', provider_place_id: '1234' }])
  assert.equal(lists[0].items[0].id, lists[1].items[0].id)
  const exportPath = '/v1/transfers/google-exports'
  const request = { schemaVersion: 'google-export.v1', collectionId: create.mappings[0].target.collectionId,
    expectedVersion: lists[0].version }
  const hidden = await post(exportPath, request, 200)
  assert.doesNotMatch(hidden.files[0].csv, /37|127|여기|라멘/)
  const pins = await post(exportPath, { ...request, includeLocations: true }, 200)
  assert.match(pins.files[0].csv, /query=37%2C127",37,127/)
  assert.doesNotMatch(pins.files[0].csv, /여기|라멘|현금|좌석/)
  assert.deepEqual(pins.needsReview, lists[0].items.map(item => item.id))
  assert.deepEqual(lists[0].items[0].providers, ['naver'])
  assert.equal(lists[0].items[0].naverPlaceId, '1234')
  assert.deepEqual(lists[0].items[0].importedNotes, [
    { provider: 'naver', kind: 'comment', text: '좌석 있음' },
    { provider: 'naver', kind: 'note', text: '현금만\n가능' },
  ])
  await assertPrivate(pool)
  const { PostgresProviderPlaceDetails } = await import('../../../dist/modules/ingestion/index.js')
  const verifier = new PostgresProviderPlaceDetails(pool)
  const options = { providerKeys: ['naver'], staleBefore: '2026-08-29T03:00:00.000Z', scheduledAt: at, limit: 100 }
  assert.equal(await verifier.scheduleStale(options), 0)
  await fixture.database.administratorClient.query(
    "INSERT INTO ingestion.personal_check_grants VALUES ('naver',$1,$2)", [at, '2026-09-06T03:00:00.000Z'])
  assert.equal(await verifier.scheduleStale(options), 1)
  assert.equal(await verifier.scheduleStale(options), 0)
  assert.deepEqual((await pool.query('SELECT provider_place_id,state FROM ingestion.provider_place_detail_jobs')).rows,
    [{ provider_place_id: '1234', state: 'queued' }])
})

test('Google Maps browser and file submissions retain distinct provenance and require private approval', async t => {
  const fixture = await startReadyTransferOperationsFixture('gotgotgan-maps-browser')
  const { app, post, places, command, approve, run } = setup(fixture)
  t.after(async () => { await app.close(); await fixture.close() })
  const { pool } = fixture.database
  const path = '/v1/transfers/personal-imports'
  const point = { name: '한 곳', mapsUrl: 'https://maps.google.com/?cid=18446744073709551615', note: '메모\n두 줄' }
  const input = { schemaVersion: 'personal-import.v1', providerKey: 'google', source: 'maps-browser',
    commandId: randomUUID(), lists: [
      { listId: 'maps-first', name: '여행', bookmarks: [point] },
      { listId: 'maps-next', name: '서울', bookmarks: [{ ...point, note: '다른 메모' }] },
      { listId: 'maps-empty', name: '빈 목록', bookmarks: [] },
    ] }
  await post(path, { ...input, source: 'verified' }, 400)
  const draftFor = async body => {
    const { snapshots: [snapshot] } = await post(path, body, 201)
    const row = (await pool.query(`SELECT acquisition_kind, parser_version FROM transfers.source_snapshots
      WHERE id = $1`, [snapshot.snapshotId])).rows[0]
    assert.deepEqual(row, { acquisition_kind: 'browser-network', parser_version: 'google-maps-member.v1' })
    return command({ kind: 'create', planId: randomUUID(), snapshotId: snapshot.snapshotId,
      expectedSnapshotVersion: snapshot.snapshotVersion, mappings: snapshot.lists.map(l => ({
        sourceListId: l.sourceListId, target: { kind: 'new', collectionId: randomUUID(), name: l.name },
      })) })
  }
  const draft = await draftFor(input)
  await post(path, { ...input, source: undefined }, 409)
  assert.equal(await run(), 'idle')
  await approve(draft)
  assert.equal(await run(), 'completed')
  const read = async plan => Promise.all(plan.mappings.map(m =>
    places.list({ memberId, collectionId: m.target.collectionId })))
  const lists = await read(draft)
  assert.deepEqual(lists.map(l => l.items.length), [1, 1, 0])
  assert.equal(lists[0].items[0].id, lists[1].items[0].id)
  assert.deepEqual(lists[0].items[0].importedNotes.map(n => n.text).sort(), ['다른 메모', point.note])
  const repeat = await draftFor({ ...input, commandId: randomUUID() })
  assert.equal(repeat.personalPreview.existingCount, 2)
  assert.equal(repeat.personalPreview.changedCount, 0)
  await approve(repeat)
  assert.equal(await run(), 'completed')
  assert.deepEqual((await read(repeat)).map(l => l.items), lists.map(l => l.items))
  await assertPrivate(pool)
})

test('Takeout CSV and GeoJSON reach only the private library after approval', async t => {
  const fixture = await startReadyTransferOperationsFixture('gotgotgan-personal-files')
  const { app, post, places, command, approve, run } = setup(fixture)
  t.after(async () => { await app.close(); await fixture.close() })
  const { pool } = fixture.database
  const path = '/v1/transfers/personal-imports'
  const csv = { listId: 'csv', name: '면', bookmarks: [
    { name: '라멘, "소금"', note: '비밀메모', comment: '비밀댓글', mapsUrl: 'https://www.google.com/maps/place/?q=place_id:ChIJ123' },
  ] }
  const geo = { listId: 'stars', name: '별표', bookmarks: [
    { name: '별표', mapsUrl: 'http://maps.google.com/?cid=192', address: '서울', location: { longitude: 127, latitude: 37 } },
    csv.bookmarks[0],
    { name: '개인 좌표', location: { longitude: 126.9, latitude: 37.5 } },
  ] }
  const batch = { schemaVersion: 'personal-import.v1', commandId: randomUUID(), providerKey: 'google', lists: [csv, geo] }
  await post(path, { ...batch, memberId: otherMemberId }, 400)
  await post(path, { ...batch, lists: [csv, { ...geo, bookmarks: [
    { name: '위조', mapsUrl: 'https://www.google.com.evil.invalid/maps/place/test' },
  ] }] }, 400)
  await post(path, { ...batch, lists: [csv, csv] }, 400)
  assert.equal((await pool.query('SELECT count(*)::int n FROM transfers.source_snapshots')).rows[0].n, 0)
  const result = await post(path, batch, 201)
  assert.equal(result.snapshots.length, 1)
  assert.deepEqual((await post(path, batch, 200)).snapshots, result.snapshots)
  await post(path, { ...batch, lists: [csv] }, 409)
  const snapshot = result.snapshots[0]
  const create = { kind: 'create', planId: randomUUID(), snapshotId: snapshot.snapshotId,
    expectedSnapshotVersion: snapshot.snapshotVersion, mappings: snapshot.lists.map(list => ({
      sourceListId: list.sourceListId, target: { kind: 'new', collectionId: randomUUID(), name: list.name },
    })) }
  await command(create, 404, 'b')
  const plan = await command(create)
  assert.equal((await pool.query('SELECT count(*)::int n FROM library.personal_places WHERE canonical_place_id IS NULL')).rows[0].n, 0)
  await approve(plan)
  assert.equal(await run(), 'completed')
  const lists = await Promise.all(plan.mappings.map(m => places.list({ memberId, collectionId: m.target.collectionId })))
  assert.deepEqual(lists.flatMap(list => list.items.map(i => i.name)).sort(), ['라멘, "소금"', '별표', '라멘, "소금"', '개인 좌표'].sort())
  assert.ok(lists.every(list => list.items.every(i => !i.note && !i.canonicalPlaceId)))
  assert.equal((await pool.query('SELECT count(*)::int n FROM library.personal_places WHERE canonical_place_id IS NULL')).rows[0].n, 3)
  await assertPrivate(pool)
  // A new Takeout file without note/comment columns is still an explicit removal proposal.
  const withoutColumns = { ...batch, commandId: randomUUID(), lists: [
    { ...csv, bookmarks: [{ name: csv.bookmarks[0].name, mapsUrl: csv.bookmarks[0].mapsUrl }] },
  ] }
  const { snapshots: [newSnapshot] } = await post(path, withoutColumns, 201)
  const reimport = await command({ kind: 'create', planId: randomUUID(), snapshotId: newSnapshot.snapshotId,
    expectedSnapshotVersion: newSnapshot.snapshotVersion, mappings: [
      { sourceListId: 'csv', target: { kind: 'new', collectionId: randomUUID(), name: '면' } },
    ] })
  assert.deepEqual(reimport.review.changes.map(c => [c.field, c.after]), [['note', null], ['comment', null]])
  await approve(reimport, 422)
  assert.equal(await run(), 'idle')
  const index = lists.findIndex(l => l.items.length === 3)
  const collectionId = plan.mappings[index].target.collectionId
  const request = { schemaVersion: 'google-export.v1', collectionId, expectedVersion: lists[index].version, includeNames: true }
  const exportPath = '/v1/transfers/google-exports'
  await post(exportPath, request, 404, 'b')
  await post(exportPath, { ...request, expectedVersion: 'changed' }, 409)
  const current = await post(exportPath, { schemaVersion: 'google-export.v1', collectionId }, 200)
  assert.equal(current.collectionVersion, request.expectedVersion)
  assert.match(current.files[0].csv, /Latitude,Longitude/)
  assert.match(current.files[0].csv, /"","https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=37\.5%2C126\.9",37\.5,126\.9/)
  assert.ok(!current.files[0].csv.includes('개인 좌표'))
  const outbound = await post(exportPath, request, 200)
  assert.deepEqual(outbound.shortlists.map(s => s.count), [1])
  assert.match(outbound.shortlists[0].url, /place_ids=ChIJ123/)
  assert.ok(outbound.files[0].csv.includes('https://maps.google.com/?cid=192'))
  assert.match(outbound.files[0].csv, /라멘/)
  assert.ok(!JSON.stringify(outbound).includes('비밀'))
  const search = { schemaVersion: 'personal-place-query.v1', scope: 'history', query: '비밀댓글' }
  const records = await post('/v1/library/personal-places/query', search, 200)
  assert.equal(records.items.length, 1)
  assert.equal(records.items[0].importedNotes.length, 2)
  assert.equal((await post('/v1/library/personal-places/query', search, 200, 'b')).items.length, 0)
  const hidden = await post(exportPath, { ...request, includeNames: false }, 200)
  assert.ok(!JSON.stringify(hidden).includes('라멘'))
  await places.change({ context: { memberId, operationId: randomUUID(), occurredAt: at }, collectionId,
    expectedVersion: request.expectedVersion, kind: 'remove',
    placeIds: [lists[index].items.find(item => item.name === '개인 좌표').id] })
  await post(exportPath, request, 409)
  const updated = await places.list({ memberId, collectionId })
  const after = await post(exportPath, { ...request, expectedVersion: updated.version }, 200)
  assert.equal(after.total, 2)
  assert.ok(!after.files[0].csv.includes('126.9'))
})

test('re-import compares each field including omitted text and requires a complete, current choice', async t => {
  const fixture = await startReadyTransferOperationsFixture('gotgotgan-change-review')
  const { app, post, places, command, approve, run, query } = setup(fixture)
  t.after(async () => { await app.close(); await fixture.close() })
  const original = { bookmarkId: 'place', providerPlaceId: '42', name: '가게', note: '이전', comment: '한정' }
  const collectionId = randomUUID()
  async function stage(item, id = 'list') {
    const batch = { schemaVersion: 'personal-import.v1', commandId: randomUUID(), providerKey: 'naver',
      lists: [{ listId: id, name: '저장', bookmarks: Array.isArray(item) ? item : [item] }] }
    const { snapshots: [snapshot] } = await post('/v1/transfers/personal-imports', batch, 201)
    return command({ kind: 'create', planId: randomUUID(), snapshotId: snapshot.snapshotId,
      expectedSnapshotVersion: snapshot.snapshotVersion,
      mappings: [{ sourceListId: id, target: { kind: 'new', collectionId: id === 'list' ? collectionId : randomUUID(), name: '저장' } }],
    })
  }
  const current = async () => (await places.list({ memberId, collectionId })).items[0]
  const saved = async plan => { await approve(plan); assert.equal(await run(), 'completed') }
  const initial = await stage(original)
  assert.equal(initial.review, undefined)
  await saved(initial)
  const unchanged = await stage(original)
  assert.equal(unchanged.review, undefined)
  assert.equal(unchanged.personalPreview.existingCount, 1)
  const next = { bookmarkId: 'place', providerPlaceId: '42', name: '새 가게', note: '변경' }
  const preview = await stage(next)
  assert.equal(preview.personalPreview.changedCount, 1, 'three field changes belong to one place')
  assert.equal(preview.personalPreview.existingCount, 0)
  assert.deepEqual(preview.review?.changes.map(c => [c.field, c.before, c.after]),
    [['name', '가게', '새 가게'], ['note', '이전', '변경'], ['comment', '한정', null]])
  const pick = (plan, choices, version = plan.review.version, status = 201, actor) =>
    command({ kind: 'approve', planId: plan.planId, expectedPlanRevision: plan.planRevision,
      review: { version, choices } }, status, actor)
  await approve(preview, 422)
  await pick(preview, ['overwrite'], undefined, 422)
  const decisions = ['overwrite', 'ignore', 'overwrite']
  await pick(preview, decisions, '0'.repeat(64), 409)
  await command({ kind: 'approve', planId: preview.planId, expectedPlanRevision: preview.planRevision,
    expectedPersonalPreviewVersion: unchanged.personalPreview.version,
    review: { version: preview.review.version, choices: decisions } }, 409)
  await pick(preview, decisions, undefined, 404, 'b')
  assert.equal(await run(), 'idle')
  assert.equal((await current()).name, '가게')
  await pick(preview, decisions)
  assert.equal(await run(), 'completed')
  assert.equal((await current()).name, '새 가게')
  assert.deepEqual((await current()).importedNotes, [{ provider: 'naver', kind: 'note', text: '이전' }])
  assert.equal((await query({ scope: 'history', query: '한정' })).items.length, 0)
  const addBack = await stage({ ...original, name: '새 가게' })
  assert.deepEqual(addBack.review.changes.map(c => [c.field, c.before, c.after]), [['comment', null, '한정']])
  await pick(addBack, ['ignore'])
  assert.equal(await run(), 'completed')
  const repeat = await stage(next)
  assert.deepEqual(repeat.review.changes.map(c => c.field), ['note'])
  await pick(repeat, ['overwrite'])
  assert.equal(await run(), 'completed')
  assert.equal((await current()).importedNotes[0].text, '변경')
  assert.equal((await stage(next)).review, undefined)
  await pick(addBack, ['overwrite'], undefined, 409)
  const other = await stage(next, 'other')
  await saved(other)
  const absent = await stage({ ...next, note: undefined })
  await pick(absent, ['overwrite'])
  assert.equal(await run(), 'completed')
  assert.equal((await current()).importedNotes[0].text, '변경', 'the second list still supplies the same note')
  const only = await stage({ ...next, note: undefined }, 'other')
  await pick(only, ['overwrite'])
  assert.equal(await run(), 'completed')
  assert.equal((await current()).importedNotes, undefined)
  const extra = [
    { bookmarkId: 'stay', providerPlaceId: '43', name: '유지' },
    { bookmarkId: 'remove', providerPlaceId: '44', name: '제외' },
  ]
  await saved(await stage(extra))
  let collection = await places.list({ memberId, collectionId })
  const excluded = collection.items.find(item => item.name === '제외').id
  await places.change({ kind: 'remove', context: { memberId, operationId: randomUUID(), occurredAt: at },
    collectionId, expectedVersion: collection.version, placeIds: [excluded] })
  const mixed = await stage([{ ...next, note: '새 메모' }, ...extra,
    { bookmarkId: 'new', providerPlaceId: '45', name: '처음' },
    { bookmarkId: 'duplicate', providerPlaceId: '45', name: '처음' }])
  const { personalPreview } = mixed
  assert.deepEqual(personalPreview.items.map(row => row.status), ['changed', 'existing', 'restore', 'new', 'duplicate'])
  assert.deepEqual([personalPreview.newCount, personalPreview.existingCount, personalPreview.changedCount,
    personalPreview.restoreCount, personalPreview.duplicateCount], [1, 1, 1, 1, 1])
  await pick(mixed, ['overwrite'])
  assert.equal(await run(), 'completed')
  collection = await places.list({ memberId, collectionId })
  assert.deepEqual(collection.items.map(i => i.name).sort(), ['새 가게', '유지', '처음'])
  assert.equal(collection.items.find(i => i.name === '새 가게').importedNotes[0].text, '새 메모')
  const { items: candidates } = await query({ scope: 'review', collectionId, importPlanId: mixed.planId })
  assert.deepEqual(candidates.map(i => i.id), [excluded])
  await assertPrivate(fixture.database.pool)
})
