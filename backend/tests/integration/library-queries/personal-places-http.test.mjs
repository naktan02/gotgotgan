import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { buildHttpApplication } from '../../../dist/entrypoints/http/app.js'
import {
  at, collectionA, collectionA2, collectionB, memberA, memberB,
  startLibraryQueriesPostgresFixture,
} from './library-queries-postgres-fixture.mjs'

test('personal HTTP commands enforce member, revision, request identity and restoration scope', { timeout: 120_000 }, async () => {
  const fixture = await startLibraryQueriesPostgresFixture('place-personal-http')
  const { database: { pool }, library, libraryStore, queries } = fixture
  const events = []
  const app = buildHttpApplication({
    onRequestCompleted: event => events.push(event),
    library: {
      authorizer: async (auth, permission) => {
        if (auth === 'unavailable') throw new Error('private authorization failure')
        if (!auth) return { status: 'authentication-required' }
        if (auth === 'reader' && permission !== 'library.read') return { status: 'access-denied' }
        return { status: 'authorized', memberId: auth === 'b' ? memberB : memberA }
      },
      now: () => new Date(at), store: libraryStore, queries,
      personalPlaces: new library.PostgresPersonalPlaces(pool),
    },
  })
  async function post(path, payload, expected, auth) {
    const response = await app.inject({
      method: 'POST', url: '/v1/library/personal-places/' + path, payload,
      headers: auth ? { authorization: auth } : {},
    })
    assert.equal(response.statusCode, expected, response.body.slice(0, 300))
    assert.equal(response.headers['cache-control'], 'no-store')
    const event = events.at(-1)
    assert.equal(event.route, '/v1/library/personal-places/' + path)
    assert.equal(event.http_status, expected)
    assert.equal(event.request_id, response.headers['x-request-id'])
    if (response.json().correlationRef) assert.equal(response.json().correlationRef, event.request_id)
    return response.json()
  }
  const query = (body, status = 200, auth = 'a') =>
    post('query', { schemaVersion: 'personal-place-query.v1', ...body }, status, auth)
  const write = (body, status = 201, auth = 'a') => post('commands', {
    schemaVersion: 'personal-place-command.v1', commandId: randomUUID(), collectionId: collectionA2, ...body,
  }, status, auth)
  const list = { scope: 'list', collectionId: collectionA2 }
  try {
    await fixture.seedCollections()
    await query(list, 401, '')
    assert.equal((await query(list, 503, 'unavailable')).retryable, true)
    await query(list, 404, 'b')
    await query({ ...list, memberId: memberB }, 400)
    const { collectionRevision } = await query(list, 200, 'reader')
    const save = {
      kind: 'save', commandId: randomUUID(), expectedCollectionRevision: collectionRevision,
      items: ['하나', '둘', '셋'].map(name => ({ name, note: '비공개 기록' })),
    }
    await write(save, 403, 'reader')
    await write({ ...save, items: [{ name: '위조', source: { provider: 'naver', placeId: '1' } }] }, 400)
    await write({ ...save, collectionId: collectionB, commandId: randomUUID() }, 404)
    const saved = await write(save)
    assert.equal(saved.added.length, 3)
    assert.equal((await write(save, 200)).receipt.status, 'replayed')
    assert.equal((await write({ ...save, items: [{ name: '변경' }] }, 409)).rejection.code, 'operation-id-reused')
    assert.equal((await write({ ...save, commandId: randomUUID() }, 409)).rejection.code, 'version-conflict')
    const page = await query({ ...list, limit: 1 })
    const next = await query({ ...list, cursor: page.nextCursor })
    assert.deepEqual([...page.items, ...next.items].map(p => p.id), saved.added)
    const remove = { kind: 'remove', expectedCollectionRevision: page.collectionRevision, placeIds: saved.added }
    const canonical = (await query({ ...list, collectionId: collectionA })).items[0]
    await write({ ...remove, kind: 'include', placeIds: [canonical.id] }, 422)
    const removed = await write(remove)
    await query({ ...list, cursor: page.nextCursor }, 400)
    const search = { scope: 'history', query: '비공개' }
    const history = await query({ ...search, limit: 2 })
    assert.equal(history.items.length, 2)
    assert.equal((await query({ ...search, cursor: history.nextCursor })).items.length, 1)
    await query({ ...search, cursor: history.nextCursor }, 400, 'b')
    assert.deepEqual((await query(search, 200, 'b')).items, [])
    const active = { ...search, scope: 'recommendations' }
    assert.deepEqual((await query(active)).items, [])
    const pick = saved.added.slice(1)
    const review = { ...list, scope: 'review', reviewIds: pick }
    const candidates = await query({ ...review, limit: 1 })
    assert.ok(candidates.nextCursor)
    await query({ ...list, scope: 'review', cursor: candidates.nextCursor }, 400)
    const restore = { kind: 'restore', expectedCollectionRevision: removed.collectionRevision, placeIds: pick }
    await write({ ...restore, kind: 'include' }, 422)
    await write({ ...restore, placeIds: [...pick, randomUUID()] }, 422)
    assert.equal((await query(review)).items.length, 2)
    assert.deepEqual((await write(restore)).added, pick)
    assert.deepEqual((await query(active)).items.map(p => p.id).sort(), [...pick].sort())
    assert.deepEqual((await query({ ...list, scope: 'review' })).items.map(p => p.id), saved.added.slice(0, 1))
    const b = (await query({ ...list, collectionId: collectionB }, 200, 'b'))
    await write({
      kind: 'include', collectionId: collectionB, expectedCollectionRevision: b.collectionRevision, placeIds: pick,
    }, 422, 'b')
    const revision = (await query(list)).collectionRevision
    const race = await Promise.all(pick.map(id => app.inject({
      method: 'POST', url: '/v1/library/personal-places/commands', headers: { authorization: 'a' },
      payload: { schemaVersion: 'personal-place-command.v1', collectionId: collectionA2,
        commandId: randomUUID(), kind: 'remove', placeIds: [id], expectedCollectionRevision: revision },
    })))
    assert.deepEqual(race.map(r => r.statusCode).sort(), [201, 409])
    assert.equal((await query(list)).items.length, 1)
    const otherList = await query({ ...list, collectionId: collectionA })
    const included = await write({
      kind: 'include', collectionId: collectionA,
      expectedCollectionRevision: otherList.collectionRevision, placeIds: saved.added,
    })
    assert.deepEqual(included.added, saved.added)
    assert.equal((await query(active)).items.length, 3)
    assert.equal((await query(list)).items.length, 1)
    const menu = {
      kind: 'confirm-menu', collectionId: collectionA, expectedCollectionRevision: included.collectionRevision,
      placeId: saved.added[0], label: '시오 라멘', priceKrw: 12000, commandId: randomUUID(),
    }
    await write(menu, 403, 'reader')
    await write({ ...menu, collectionId: collectionB, expectedCollectionRevision: b.collectionRevision,
      commandId: randomUUID() }, 422, 'b')
    await write({ ...menu, commandId: randomUUID(), placeId: randomUUID() }, 422)
    await write({ ...menu, priceKrw: -1 }, 400)
    await write(menu)
    const directory = await query({ ...list, collectionId: collectionA })
    assert.deepEqual(directory.items.find(item => item.id === saved.added[0]).menuPrices,
      [{ label: '시오 라멘', priceKrw: 12000 }])
    assert.deepEqual(directory.items.find(item => item.id === saved.added[0]).menus, ['시오 라멘'])
    assert.equal((await write(menu, 200)).receipt.status, 'replayed')
    await write({ ...menu, commandId: randomUUID(), placeId: saved.added[1], label: '시오라멘' })
    await write({ ...menu, commandId: randomUUID(), label: '지로라멘' })
    const menuSearch = { scope: 'menu', query: '시오라멘' }
    const firstMenu = await query({ ...menuSearch, limit: 1 })
    assert.ok(firstMenu.nextCursor)
    const nextMenu = await query({ ...menuSearch, cursor: firstMenu.nextCursor })
    const matches = [...firstMenu.items, ...nextMenu.items]
    assert.deepEqual(matches.map(item => item.id).sort(), saved.added.slice(0, 2).sort())
    assert.equal(matches.find(item => item.id === menu.placeId).matchedMenu.label, '시오 라멘')
    await query({ ...menuSearch, cursor: firstMenu.nextCursor }, 400, 'b')
    await query({ ...menuSearch, inCollectionId: collectionA, cursor: firstMenu.nextCursor }, 400)
    assert.deepEqual((await query(menuSearch, 200, 'b')).items, [])
    assert.deepEqual((await query({ ...menuSearch, query: '비공개' })).items, [])
    assert.deepEqual((await query({ ...menuSearch, query: '지로라멘' })).items.map(item => item.id), [menu.placeId])
    assert.equal((await query({ ...menuSearch, inCollectionId: collectionA, limit: 50 })).items.length, 2)
    await write({ ...menu, commandId: randomUUID(), kind: 'remove-menu' }, 400)
    await write({ collectionId: menu.collectionId, expectedCollectionRevision: menu.expectedCollectionRevision,
      placeId: menu.placeId, commandId: randomUUID(), kind: 'remove-menu', label: '시오라멘' })
    assert.deepEqual((await query(menuSearch)).items.map(item => item.id), [saved.added[1]])
    await write({ collectionId: collectionA, expectedCollectionRevision: included.collectionRevision,
      kind: 'remove', placeIds: [menu.placeId] })
    assert.deepEqual((await query({ ...menuSearch, query: '지로라멘' })).items, [])
    const logged = JSON.stringify(events)
    for (const marker of [memberA, memberB, collectionA, ...saved.added, '비공개', '시오라멘', 'private authorization failure']) {
      assert.equal(logged.includes(marker), false)
    }
  } finally {
    await app.close()
    await fixture.close()
  }
})
