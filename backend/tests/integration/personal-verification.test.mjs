import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { runProviderPlaceDetails } from '../../dist/entrypoints/worker/provider-place-detail-runtime.js'
import { PostgresProviderPlaceDetails } from '../../dist/modules/ingestion/index.js'
import {
  collectionA2, collectionB, memberA, memberB, places, startLibraryQueriesPostgresFixture,
} from './library-queries/library-queries-postgres-fixture.mjs'

const day = 86_400_000
const time = (days, ms = 0) => new Date(Date.UTC(2026, 9, 1) + days * day + ms).toISOString()
const a = { memberId: memberA, collectionId: collectionA2 }
const b = { memberId: memberB, collectionId: collectionB }

test('saved IDs drive only new and stale provider checks, fenced by active memberships and grants',
  { timeout: 120_000 }, async t => {
  const fixture = await startLibraryQueriesPostgresFixture('personal-verification')
  t.after(() => fixture.close())
  await fixture.seedCollections()
  const { pool, administratorClient: admin, runtimeUrl } = fixture.database
  const library = new fixture.library.PostgresPersonalPlaces(pool)
  const jobs = new PostgresProviderPlaceDetails(pool)
  const change = async (owner, body) => {
    const result = await library.change({
      context: { memberId: owner.memberId, operationId: randomUUID(), occurredAt: time(0) },
      collectionId: owner.collectionId, expectedVersion: (await library.list(owner)).version, ...body,
    })
    assert.equal(result.status, 'applied')
    return result.value
  }
  const save = (owner, ids) => change(owner, { kind: 'save', items: ids.map(id => ({
    name: 'owner-only alias', note: 'private note', source: { provider: 'naver', placeId: id },
  })) })
  const schedule = (days, limit = 100) => jobs.scheduleStale({
    providerKeys: ['naver'], staleBefore: time(days - 7), scheduledAt: time(days), limit,
  })
  const grant = (from, to) => admin.query(
    `INSERT INTO ingestion.personal_check_grants VALUES ('naver',$1,$2)
     ON CONFLICT(provider_key) DO UPDATE SET valid_from=$1,valid_until=$2`, [time(from), time(to)])
  const link = (id, index, days) => pool.query(
    `INSERT INTO places.provider_place_identities
      (provider_key, external_place_id, canonical_place_id, linked_by_decision_id, linked_at)
     VALUES ('naver',$1,$2,$3,$4)`, [id, places[index], randomUUID(), time(days)])
  const calls = []
  const run = days => runProviderPlaceDetails({
    database: { connectionString: runtimeUrl, maxConnections: 3, idleTimeoutMilliseconds: 1000,
      connectionTimeoutMilliseconds: 3000 },
    freshnessMilliseconds: 7 * day, refreshBatchSize: 100, leaseMilliseconds: 60000, idleMilliseconds: 100,
    maximumAttempts: 2, maximumJobs: 50, retryBaseMilliseconds: 30000, traceforge: { naverPackVersion: '0.2.0' },
  }, { continuous: false }, {
    now: () => new Date(time(days)),
    createClient: async () => ({
      close: async () => {},
      run: async request => {
        calls.push(request.inputs)
        return { state: 'succeeded', version: 1, outputs: { name: '독립 확인', address: '서울 중구' } }
      },
    }),
  })
  const rolledBack = await pool.connect()
  try {
    await rolledBack.query('BEGIN')
    await rolledBack.query('INSERT INTO library.personal_places (id,membership_id,display_name,created_at) VALUES ($1,$2,$3,$4)',
      [places[3],memberA,'rollback',time(0)])
    await rolledBack.query("INSERT INTO library.personal_place_sources VALUES ($1,'naver','999',$2)", [memberA,places[3]])
    await rolledBack.query(`INSERT INTO library.collection_items
      (membership_id,collection_id,personal_place_id,position,added_at) VALUES ($1,$2,$3,0,$4)`,
      [memberA,collectionA2,places[3],time(0)])
    assert.equal((await rolledBack.query('SELECT * FROM library.place_check_requests_v1')).rowCount, 1)
    assert.equal((await pool.query('SELECT * FROM library.place_check_requests_v1')).rowCount, 0)
  } finally {
    await rolledBack.query('ROLLBACK')
    rolledBack.release()
  }
  await link('222', 0, -1)
  await link('333', 1, -7)
  await Promise.all([save(a, ['111','222','333','pin:private','https://example.com','-1']), save(b, ['111'])])
  await change(a, { kind: 'save', items: [{ name: 'no ID' }] })
  assert.equal((await pool.query('SELECT * FROM library.place_check_requests_v1')).rowCount, 3)
  await assert.rejects(pool.query('DELETE FROM ingestion.personal_check_grants'), { code: '42501' })
  assert.equal(await schedule(0), 0)
  await grant(0, 30)
  const concurrent = await Promise.all([schedule(0), schedule(0)])
  assert.equal(concurrent[0] + concurrent[1], 2)
  assert.equal((await run(0)).processed, 2)
  assert.deepEqual(calls.map(c => c['place-id']).sort(), ['111', '333'])
  for (const input of calls) assert.deepEqual(Object.keys(input), ['place-id'])
  assert.equal((await pool.query(`SELECT count(*)::int n FROM ingestion.provider_place_detail_statuses
    WHERE status='available'`)).rows[0].n, 2)
  assert.equal((await pool.query('SELECT * FROM places.provider_place_identities')).rowCount, 2)
  assert.doesNotMatch(JSON.stringify((await pool.query('SELECT facts FROM ingestion.source_observations')).rows),
    /owner-only|private note/)
  await save(a, ['111'])
  assert.equal((await run(5)).processed, 0)
  assert.equal((await run(6)).processed, 1)
  assert.equal(calls.at(-1)['place-id'], '222')
  assert.equal((await run(7)).processed, 2)
  assert.equal((await run(7)).processed, 0)
  assert.equal(calls.length, 5)

  const first = await save(a, ['444'])
  const other = await save(b, ['444'])
  assert.equal(await schedule(8), 1)
  await change(a, { kind: 'remove', placeIds: first.added })
  const claim = await jobs.claimNext({ workerId: 'checker', providerKeys: ['naver'],
    claimedAt: time(8), leaseUntil: time(8, 60000) })
  assert.equal(claim.providerPlaceId, '444')
  await change(b, { kind: 'remove', placeIds: other.added })
  assert.equal(await jobs.renewLease({ claim, renewedAt: time(8, 1), leaseUntil: time(8, 61000) }), false)
  await assert.rejects(jobs.complete({ claim, completedAt: time(8, 2) }), { name: 'ImportLeaseLostError' })
  assert.equal(await schedule(9), 0)
  assert.equal((await pool.query('SELECT state FROM ingestion.provider_place_detail_jobs WHERE id=$1',
    [claim.jobId])).rows[0].state, 'cancelled')
  await change(a, { kind: 'restore', placeIds: first.added })
  assert.equal(await schedule(10), 1)
  await grant(0, 11)
  assert.equal((await run(11)).processed, 0)
  assert.equal(calls.length, 5)
  await grant(11, 30)
  assert.equal((await run(12)).processed, 1)
  assert.deepEqual(calls.at(-1), { 'place-id': '444' })
  assert.equal((await library.list(a)).items.find(item => item.id === first.added[0]).note, 'private note')

  // Another path verified this exact ID between the reservation and the fetch.
  await save(a, ['555'])
  assert.equal(await schedule(12), 1)
  await link('555', 2, 12)
  assert.equal((await run(12)).processed, 0)
  assert.equal((await pool.query(`SELECT state FROM ingestion.provider_place_detail_jobs
    WHERE provider_place_id='555'`)).rows[0].state, 'cancelled')
})

test('Google checks a Place ID only, isolates invalid keys and refuses replacement IDs',
  { timeout: 120_000 }, async t => {
  const fixture = await startLibraryQueriesPostgresFixture('personal-verification-google')
  t.after(() => fixture.close())
  await fixture.seedCollections()
  const { pool, administratorClient: admin, runtimeUrl } = fixture.database
  const library = new fixture.library.PostgresPersonalPlaces(pool)
  const originals = ['ChIJ_current', 'ChIJ_replaced', 'url:https://maps.google.com/', 'geo:37,127', 'cid:123', 'link-hash:abcd']
  const saved = await library.change({
    context: { memberId: memberA, operationId: randomUUID(), occurredAt: time(0) },
    collectionId: a.collectionId, expectedVersion: (await library.list(a)).version, kind: 'save',
    items: originals.map(placeId => ({ source: { provider: 'google', placeId }, name: '내 기록' })),
  })
  assert.equal(saved.value.added.length, 6)
  const calls = []
  const run = days => runProviderPlaceDetails({
    database: { connectionString: runtimeUrl, maxConnections: 3, idleTimeoutMilliseconds: 1000,
      connectionTimeoutMilliseconds: 3000 },
    freshnessMilliseconds: 7 * day, refreshBatchSize: 100, leaseMilliseconds: 60000, idleMilliseconds: 100,
    maximumAttempts: 2, maximumJobs: 50, retryBaseMilliseconds: 30000,
    google: { apiKey: 'fixture', baseUrl: new URL('https://places.googleapis.com/v1/'), timeoutMilliseconds: 3000 },
  }, { continuous: false }, {
    now: () => new Date(time(days)),
    createClient: async () => assert.fail('No browser for Google checks'),
    googleHttp: { request: async request => {
      assert.equal(request.headers['x-goog-fieldmask'], 'id')
      assert.equal(request.method, 'GET')
      assert.equal(request.url.search, '')
      calls.push(request.url.href)
      return { id: request.url.href.endsWith('current') ? 'ChIJ_current' : 'other', displayName: 'not stored' }
    } },
  })
  assert.equal((await run(0)).processed, 0)
  await admin.query("INSERT INTO ingestion.personal_check_grants VALUES ('google',$1,$2)", [time(0),time(30)])
  assert.equal((await run(0)).processed, 2)
  assert.deepEqual(calls.sort(), originals.slice(0, 2).map(id => 'https://places.googleapis.com/v1/places/' + id))
  const results = (await pool.query(`SELECT provider_place_id,last_detail_observation_id,verified_at
    FROM ingestion.provider_verifications_v1 WHERE provider_key='google'`)).rows
  assert.deepEqual(results, [{ provider_place_id: 'ChIJ_current', last_detail_observation_id: null,
    verified_at: new Date(time(0)) }])
  assert.equal((await run(6)).processed, 0)
  assert.equal((await run(7)).processed, 1)
  assert.equal(calls.at(-1), 'https://places.googleapis.com/v1/places/ChIJ_current')
  assert.equal((await pool.query("SELECT id FROM ingestion.source_observations WHERE provider_key='google'")).rowCount, 0)
  assert.equal((await library.list(a)).items.length, 6)
})
