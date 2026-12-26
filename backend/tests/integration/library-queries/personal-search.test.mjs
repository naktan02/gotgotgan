import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { buildHttpApplication } from '../../../dist/entrypoints/http/app.js'
import {
  at, collectionA, collectionA2, collectionB, memberA, memberB, places, startLibraryQueriesPostgresFixture,
} from './library-queries-postgres-fixture.mjs'

test('private search combines lists, metadata, menu, tags, distance, visits and ratings without leaking places',
  { timeout: 120_000 }, async () => {
  const fixture = await startLibraryQueriesPostgresFixture('place-private-search')
  const { database: { pool }, library, libraryStore, queries } = fixture
  const app = buildHttpApplication({ library: {
    authorizer: async auth => ({ status: 'authorized', memberId: auth === 'b' ? memberB : memberA }),
    now: () => new Date(at), store: libraryStore, queries, personalPlaces: new library.PostgresPersonalPlaces(pool),
  } })
  async function request(path, payload, expected, auth = 'a') {
    const response = await app.inject({ method: 'POST', url: '/v1/library/personal-places/' + path,
      payload, headers: { authorization: auth } })
    assert.equal(response.statusCode, expected, response.body.slice(0, 300))
    return response.json()
  }
  const query = (body, expected = 200, auth) => request('query',
    { schemaVersion: 'personal-place-query.v1', ...body }, expected, auth)
  const find = (filters, extra = {}, status, auth) => query({ scope: 'find', filters, ...extra }, status, auth)
  const write = (body, expected = 201, auth) => request('commands', {
    schemaVersion: 'personal-place-command.v1', commandId: randomUUID(), collectionId: collectionA2, ...body,
  }, expected, auth)
  const list = (collectionId = collectionA2) => query({ scope: 'list', collectionId })
  try {
    await fixture.seedCollections()
    const location = { latitude: 37.5445, longitude: 127.056 }
    const saved = await write({ kind: 'save', expectedCollectionRevision: (await list()).collectionRevision,
      items: [
        { name: '개인 라멘', address: '서울 성동구', category: '일식', location },
        { name: '같은 이름', address: '서울 강남구', category: '일식' },
        { name: '같은 이름', note: '시오라멘 없음' },
      ] })
    const [one, two, three] = saved.added
    const include = await write({ kind: 'include', collectionId: collectionA,
      expectedCollectionRevision: (await list(collectionA)).collectionRevision, placeIds: [one, two] })
    const tagId = randomUUID()
    await fixture.command(randomUUID(), memberA, { kind: 'create-tag', tagId, name: '가고싶다' })
    const classify = { kind: 'classify', placeId: one, rating: 4.5, tagIds: [tagId],
      expectedCollectionRevision: saved.collectionRevision }
    await write({ ...classify, tagIds: [randomUUID()] }, 422)
    const classified = await write(classify)
    await write({ kind: 'confirm-menu', placeId: one, label: '시오 라멘',
      expectedCollectionRevision: classified.collectionRevision })
    const filters = { menu: '시오라멘', text: '개인라멘', region: '서울성동', category: '일식',
      near: { ...location, meters: 100 }, visited: false, minRating: 4, tagIds: [tagId] }
    const lists = { collectionIds: [collectionA, collectionA2], matchLists: 'all' }
    const found = await find(filters, lists)
    assert.deepEqual(found.items.map(p => p.id), [one])
    assert.deepEqual(found.items[0].privateTagIds, [tagId])
    assert.deepEqual(found.items[0].location, location)
    assert.equal(found.items[0].privateRating, 4.5)
    assert.deepEqual((await find(filters, lists, 200, 'b')).items, [])
    assert.deepEqual((await find({ ...filters, near: { latitude: 36, longitude: 123, meters: 50 } })).items, [])
    assert.deepEqual((await find({ region: '성동', minRating: 4, category: '라멘' })).items
      .map(p => p.canonicalPlaceId), [places[0]])
    assert.equal((await find({}, lists)).items.length, 2)
    assert.equal((await find({}, { ...lists, matchLists: 'any' })).items.length, 6)
    await find({ near: { ...location, meters: -1 } }, {}, 400)
    await find({}, { collectionIds: [collectionA, collectionA] }, 400)
    const page = await find({}, { ...lists, limit: 1 })
    assert.ok(page.nextCursor)
    const next = await find({}, { ...lists, cursor: page.nextCursor })
    assert.notEqual(next.items[0].id, page.items[0].id)
    await find({ text: '개인' }, { ...lists, cursor: page.nextCursor }, 400)
    await find({}, { ...lists, cursor: page.nextCursor }, 400, 'b')
    await pool.query(`INSERT INTO visits.visit_occurrences
      (id, membership_id, personal_place_id, visited_at, recorded_at, fingerprint)
      VALUES (gen_random_uuid(),$1,$2,$3,$3,repeat('1',64))`, [memberA, one, at])
    assert.deepEqual((await find({ visited: true, minVisits: 1 })).items.map(p => p.id), [one])
    assert.deepEqual((await find({ minVisits: 2 })).items, [])
    assert.deepEqual((await find(filters)).items, [])
    assert.deepEqual((await find({}, { collectionIds: [collectionB] })).items, [])
    assert.ok(include.collectionRevision && three)
  } finally {
    await app.close()
    await fixture.close()
  }
})
