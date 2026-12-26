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
  const visits = await import('../../../dist/modules/visits/index.js')
  const authorizer = async (auth, permission) => auth === 'write-only' && permission === 'library.share'
    ? { status: 'access-denied' }
    : { status: 'authorized', memberId: auth === 'b' ? memberB : memberA }
  const exchange = new library.PostgresPublishedCollectionExchange(pool)
  const app = buildHttpApplication({ visits: {
    authorizer, now: () => new Date(at), store: new visits.PostgresVisitStore(pool),
    queries: new visits.PostgresVisitQueries(pool),
  }, library: {
    authorizer,
    now: () => new Date(at), store: libraryStore, queries, personalPlaces: new library.PostgresPersonalPlaces(pool),
    publicCollections: { exchange, discovery: new library.PostgresPublicCollectionDiscovery(pool, async () => []) },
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
      expectedPlaceRevision: (await list()).items.find(item => item.id === one).privateRevision,
      expectedCollectionRevision: saved.collectionRevision }
    await write({ ...classify, tagIds: [randomUUID()] }, 422)
    const classified = await write(classify)
    await write({ ...classify, collectionId: collectionA, expectedCollectionRevision: include.collectionRevision }, 409)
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
    const visitBody = { id: randomUUID(), placeId: one, placeKind: 'personal', visitedAt: at }
    const visit = (auth, payload) => app.inject({ method: 'POST', url: '/v1/visits', headers: { authorization: auth }, payload })
    assert.equal((await visit('b', { ...visitBody, id: randomUUID() })).statusCode, 400)
    assert.equal((await visit('a', visitBody)).statusCode, 201)
    assert.equal((await visit('a', visitBody)).statusCode, 201)
    const history = async (endpoint, auth = 'a') => (await app.inject({
      method: 'GET', url: '/v1/places/' + one + '/' + endpoint + '?placeKind=personal', headers: { authorization: auth },
    })).json()
    assert.equal((await history('visits')).items[0].visitId, visitBody.id)
    assert.equal((await history('visit-summary')).count, 1)
    assert.equal((await history('visit-summary', 'b')).count, 0)
    assert.deepEqual((await find({ visited: true, minVisits: 1 })).items.map(p => p.id), [one])
    assert.deepEqual((await find({ minVisits: 2 })).items, [])
    assert.deepEqual((await find(filters)).items, [])
    assert.deepEqual((await find({}, { collectionIds: [collectionB] })).items, [])
    const source = { collectionId: collectionA, expectedCollectionRevision: include.collectionRevision }
    const other = { collectionId: collectionA2, expectedCollectionRevision: classified.collectionRevision }
    const merge = { kind: 'compose', commandId: randomUUID(), mode: 'copy', name: '두 목록',
      collectionId: randomUUID(), sources: [other, source] }
    await write({ ...merge, mode: 'move' }, 400)
    await write({ ...merge, sources: [source, source] }, 400)
    await write({ ...merge, commandId: randomUUID() }, 404, 'b')
    await write({ ...merge, commandId: randomUUID(), sources: [other, { ...source, collectionId: collectionB }] }, 404)
    await write({ ...merge, commandId: randomUUID(), sources: [{ ...other,
      expectedCollectionRevision: saved.collectionRevision }] }, 409)
    await write({ ...merge, commandId: randomUUID(), placeIds: [one, randomUUID()] }, 422)
    await query({ scope: 'list', collectionId: merge.collectionId }, 404)
    const merged = await write(merge)
    const originals = await list(collectionA)
    const expected = [one, two, three, ...originals.items.slice(0, 3).map(p => p.id)]
    assert.deepEqual(merged.added, expected)
    assert.equal((await write(merge, 200)).receipt.status, 'replayed')
    await write({ ...merge, name: '변경' }, 409)
    assert.deepEqual((await list(merge.collectionId)).items.map(p => p.id), expected)
    assert.equal((await list()).items.length, 3)
    assert.equal((await pool.query('SELECT visibility FROM library.collections WHERE id=$1',
      [merge.collectionId])).rows[0].visibility, 'private')
    const split = { ...merge, commandId: randomUUID(), name: '시오', collectionId: randomUUID(),
      filters: { menu: '시오 라멘' } }
    assert.deepEqual((await write(split)).added, [one])
    const move = { ...split, mode: 'move', commandId: randomUUID(), collectionId: randomUUID(),
      sources: [other], placeIds: [one] }
    await write({ ...move, commandId: randomUUID(), placeIds: [two] }, 422)
    const moved = await write(move)
    assert.deepEqual(moved.removed, [one])
    assert.deepEqual((await list()).items.map(p => p.id), [two, three])
    assert.deepEqual((await query({ scope: 'review', collectionId: collectionA2 })).items.map(p => p.id), [one])
    assert.equal((await write(move, 200)).receipt.status, 'replayed')
    assert.deepEqual((await find({ menu: '시오라멘', visited: true }, { collectionIds: [move.collectionId] }))
      .items.map(p => p.id), [one])
    const moveAgain = { ...merge, commandId: randomUUID(), collectionId: randomUUID(), mode: 'move',
      sources: [source], placeIds: [expected[3], two] }
    const race = await Promise.all([moveAgain, { ...moveAgain, commandId: randomUUID(), collectionId: randomUUID() }]
      .map(body => app.inject({ method: 'POST', url: '/v1/library/personal-places/commands',
        headers: { authorization: 'a' }, payload: { schemaVersion: 'personal-place-command.v1', ...body } })))
    assert.deepEqual(race.map(r => r.statusCode).sort(), [201, 409])
    assert.deepEqual(race.find(r => r.statusCode === 201).json().added, [expected[3], two])
    assert.equal((await list(collectionA)).items.length, 3)
    assert.equal((await list(merge.collectionId)).items.length, 6)

    // A shared projection is separate from the owner's place IDs, labels and notes.
    const context = memberId => ({ memberId, operationId: randomUUID(), occurredAt: at })
    const publication = await exchange.setPublication({ context: context(memberA),
      collectionId: merge.collectionId, expectedVersion: merged.collectionRevision, visibility: 'unlisted' })
    const publicationId = publication.value.publicationId
    const shared = { scope: 'shared', publicationId }
    const preview = await query(shared, 200, 'b')
    assert.equal(preview.items.length, 3)
    const labels = { kind: 'share-labels', publicationId, collectionId: merge.collectionId,
      expectedCollectionRevision: publication.value.version, labels: [{ placeId: three, label: '공유용 이름' }] }
    await write(labels, 403, 'write-only')
    await write(labels, 404, 'b')
    await write({ ...labels, labels: [{ placeId: randomUUID(), label: '잘못된 항목' }] }, 422)
    const published = await write(labels)
    const page1 = await query({ ...shared, limit: 1 }, 200, 'b')
    const page2 = await query({ ...shared, cursor: page1.nextCursor }, 200, 'b')
    assert.equal(page2.items.length, 3)
    assert.equal(page1.items[0].name, '공유용 이름')
    for (const marker of [one, two, three, '시오라멘 없음', '같은 이름', 'privateTagIds', 'note']) {
      assert.ok(!JSON.stringify([page1, page2]).includes(marker))
    }
    const copy = (version, selection) => library.normalizePublishedCollectionCopy({
      context: context(memberB), publicationId, expectedPublicationVersion: version,
      targetCollectionId: randomUUID(), targetName: '받은 목록', selection,
    })
    const all = { kind: 'all' }
    assert.equal((await exchange.copy(copy(preview.publicationVersion, all))).rejection.code, 'publication-changed')
    const requestAll = copy(page1.publicationVersion, all)
    const copied = await exchange.copy(requestAll)
    assert.equal(copied.value.copiedPlaceCount, 4)
    assert.equal((await exchange.copy(requestAll)).status, 'replayed')
    const received = await query({ scope: 'list', collectionId: copied.value.collectionId }, 200, 'b')
    assert.equal(received.items[0].name, '공유용 이름')
    assert.equal(received.items[0].note, null)
    assert.notEqual(received.items[0].id, three)
    assert.deepEqual(received.items.slice(1).map(p => p.canonicalPlaceId), places.slice(0, 3))
    const selected = await exchange.copy(copy(page1.publicationVersion,
      { kind: 'places', placeIds: [page1.items[0].id] }))
    const second = await query({ scope: 'list', collectionId: selected.value.collectionId }, 200, 'b')
    assert.deepEqual(second.items, received.items.slice(0, 1))
    const revoked = await exchange.setPublication({ context: context(memberA), collectionId: merge.collectionId,
      expectedVersion: published.collectionRevision, visibility: 'private' })
    assert.equal(revoked.status, 'applied')
    await query(shared, 404, 'b')
    assert.equal((await exchange.copy(copy(page1.publicationVersion, all))).rejection.code, 'not-found')
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM library.shared_place_labels WHERE collection_id=$1',
      [merge.collectionId])).rows[0].n, 0)
    assert.equal((await find({ text: '공유용' }, {}, 200, 'b')).items.length, 1)

    const editing = await list(merge.collectionId)
    const original = editing.items.find(item => item.id === one)
    assert.deepEqual(original.location, location)
    const edit = { kind: 'edit', commandId: randomUUID(), collectionId: merge.collectionId,
      expectedCollectionRevision: editing.collectionRevision, expectedPlaceRevision: original.privateRevision,
      placeId: one, name: '내가 고른 곳', note: '주말만', category: null, address: '서울 종로구', location: null }
    await write({ ...edit, commandId: randomUUID() }, 404, 'b')
    await write(edit)
    await write(edit, 200)
    const otherList = await list(move.collectionId)
    const changed = otherList.items.find(item => item.id === one)
    assert.equal(changed.note, edit.note)
    assert.equal(changed.name, edit.name)
    assert.equal(changed.address, edit.address)
    assert.equal(changed.location, undefined)
    assert.equal(changed.category, undefined)
    assert.equal(changed.privateRating, 4.5)
    assert.notEqual(changed.privateRevision, original.privateRevision)
    await write({ ...edit, commandId: randomUUID(), collectionId: move.collectionId,
      expectedCollectionRevision: otherList.collectionRevision }, 409)
    assert.equal((await find({ text: '주말만', region: '종로', menu: '시오라멘' })).items.length, 1)
    assert.equal((await find({ text: '주말만' }, {}, 200, 'b')).items.length, 0)

    // Copying all visible entries is independent of the preview page size.
    const batch = n => Array.from({ length: n }, (_, i) => ({ name: '원본 ' + i }))
    const firstBatch = await write({ kind: 'save', items: batch(1000), expectedCollectionRevision: (await list()).collectionRevision })
    const secondBatch = await write({ kind: 'save', items: batch(1000), expectedCollectionRevision: firstBatch.collectionRevision })
    const large = await exchange.setPublication({ context: context(memberA),
      collectionId: collectionA2, expectedVersion: secondBatch.collectionRevision, visibility: 'unlisted' })
    const link = large.value.publicationId
    await write({ kind: 'share-labels', publicationId: link, expectedCollectionRevision: large.value.version,
      labels: [...firstBatch.added, ...secondBatch.added].map((placeId, i) => ({ placeId, label: '외부 ' + i })) })
    const largePage = await query({ scope: 'shared', publicationId: link }, 200, 'b')
    assert.equal(largePage.items.length, 20)
    const target = { collectionId: randomUUID(), name: '이천 곳' }
    const copiedLarge = await app.inject({ method: 'POST', url: '/v1/library/publication-copy-commands',
      headers: { authorization: 'b' }, payload: {
        schemaVersion: 'published-collection-copy-command.v2', commandId: randomUUID(), sourcePublicationId: link,
        expectedPublicationVersion: largePage.publicationVersion, target, selection: { kind: 'all' },
      } })
    assert.equal(copiedLarge.statusCode, 201, copiedLarge.body.slice(0, 300))
    assert.equal(copiedLarge.json().copiedPlaceCount, 2000)
    const actual = await pool.query(`SELECT p.display_name FROM library.collection_items i
      JOIN library.personal_places p ON p.id = i.personal_place_id AND p.membership_id = i.membership_id
      WHERE i.collection_id = $1 AND i.membership_id = $2 ORDER BY i.position`, [target.collectionId, memberB])
    assert.deepEqual(actual.rows.map(row => row.display_name), Array.from({ length: 2000 }, (_, i) => '외부 ' + i))
  } finally {
    await app.close()
    await fixture.close()
  }
})
