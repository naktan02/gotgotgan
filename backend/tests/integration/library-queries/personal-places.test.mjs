import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { startPreparedPlaceDatabase } from '../support/prepared-place-database.mjs'

import {
  at, collectionA, collectionA2, collectionB, memberA, memberB, places,
  startLibraryQueriesPostgresFixture,
} from './library-queries-postgres-fixture.mjs'

// Count actual PostgreSQL calls at the transaction boundary, including BEGIN and COMMIT.
function measuredCommands(library, pool) {
  let calls = 0
  const store = new library.PostgresPersonalPlaces({
    async connect() {
      const client = await pool.connect()
      return {
        release: (discard) => client.release(discard),
        query(...args) {
          calls += 1
          return client.query(...args)
        },
      }
    },
  })
  return async (input) => {
    const result = await store.change(input)
    return { calls, result }
  }
}

async function seedRelatedContent(fixture) {
  const { database: { pool }, library } = fixture
  const tagId = randomUUID()
  const documentId = randomUUID()
  await fixture.command(randomUUID(), memberA, { kind: 'create-tag', tagId, name: '기존 태그' })
  await fixture.command(randomUUID(), memberA, { kind: 'tag-place', tagId, placeId: places[0] })
  const writing = await import('../../../dist/modules/writing/index.js')
  const writingQueries = new writing.PostgresWritingQueries(pool)
  await writing.applyWritingCommand({
    commandId: randomUUID(), memberId: memberA, occurredAt: at, store: new writing.PostgresWritingStore(pool),
    command: { kind: 'create-entry', documentId, title: '기존 글', body: '기존 본문',
      placeIds: [places[0]], visibility: 'private' },
  })
  const transfer = new library.PostgresCollectionTransferReader(pool)
  return async () => ({
    tags: (await fixture.queries.listTags({ memberId: memberA, limit: 20 })).items,
    preferences: await fixture.libraryStore.getPlacePreferences(memberA, places[0]),
    document: (await writingQueries.get({ memberId: memberA, documentId })).document,
    exported: (await transfer.read({ memberId: memberA, collectionId: collectionA })).items,
  })
}

test('private places survive removal and only selected items rejoin a list', { timeout: 120_000 }, async (t) => {
  const fixture = await startLibraryQueriesPostgresFixture('place-personal-places')
  try {
    const { database: { pool }, library, seedCollections } = fixture
    await seedCollections()
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM library.collection_items')).rows[0].n, 3)
    const store = new library.PostgresPersonalPlaces(pool)
    const context = (memberId = memberA) => ({ memberId, operationId: randomUUID(), occurredAt: at })
    const list = (collectionId = collectionA, memberId = memberA) =>
      store.list({ memberId, collectionId })
    const save = async (items, collectionId = collectionA, actor = context()) => {
      const { version } = await list(collectionId, actor.memberId)
      return store.change({ context: actor, collectionId, expectedVersion: version, kind: 'save', items })
    }
    const pageInput = { memberId: memberA, collectionId: collectionA, limit: 2 }
    const page = await store.list(pageInput)
    assert.equal(page.items.length, 2)
    assert.ok(page.nextCursor)
    const end = await store.list({ ...pageInput, cursor: page.nextCursor })
    assert.equal(end.items.length, 1)
    assert.equal(end.nextCursor, undefined)
    assert.deepEqual([...page.items, ...end.items], (await list()).items)
    for (const changes of [{ collectionId: collectionA2 }, { reviewIds: 'all' }, { memberId: memberB }]) {
      await assert.rejects(store.list({ ...pageInput, cursor: page.nextCursor, ...changes }), library.InvalidLibraryCursorError)
    }
    const related = await seedRelatedContent(fixture)
    const before = await related()
    assert.equal(before.tags[0].placeCount, 1)
    assert.equal(before.preferences.personalRating, 4.4)
    assert.equal(before.document.body, '기존 본문')
    assert.equal(before.exported.length, 3)
    const manual = { name: '우리 집 앞', note: '일요일 아침' }
    const original = { context: context(), kind: 'save', items: [manual],
      expectedVersion: (await list()).version, collectionId: collectionA }
    const first = await store.change(original)
    assert.equal(first.status, 'applied')
    await assert.rejects(store.list({ ...pageInput, cursor: page.nextCursor }), library.InvalidLibraryCursorError)
    assert.equal((await store.change(original)).status, 'replayed')
    assert.equal((await store.change({ ...original, items: [{ name: '바꿔치기' }] })).rejection.code, 'operation-id-reused')
    assert.equal((await store.change({ ...original, context: context() })).rejection.code, 'version-conflict')
    assert.equal((await store.change({ ...original, context: context(memberB) })).rejection.code, 'not-found')
    assert.equal(await list(collectionA, memberB), undefined)
    const positions = await pool.query(
      `SELECT position, canonical_place_id FROM library.collection_items
       WHERE collection_id = $1 AND excluded_at IS NULL ORDER BY position`, [collectionA],
    )
    assert.deepEqual(positions.rows.map((row) => row.position), [0, 1, 2, 3])
    assert.equal(positions.rows[3].canonical_place_id, null)
    assert.equal((await pool.query(
      "SELECT to_regclass('library.collection_places') AS old_view",
    )).rows[0].old_view, null)
    assert.deepEqual((await fixture.queries.getCollection({
      memberId: memberA, collectionId: collectionA, limit: 20,
    })).places.map((item) => item.placeId), positions.rows.slice(0, 3).map((row) => row.canonical_place_id))
    assert.deepEqual(await related(), before)
    const input = ['가', '나', '다'].map((name) => ({ name, source: { provider: 'naver', placeId: name } }))
    const saved = await save(input)
    const ids = saved.value.added
    assert.equal(ids.length, 3)
    assert.equal((await save([{ ...input[0], name: '다른 이름' }])).value.added.length, 0)
    assert.equal((await save([input[0]], collectionA2)).value.added[0], ids[0])
    assert.notEqual((await save([input[0]], collectionB, context(memberB))).value.added[0], ids[0])
    assert.equal((await list()).items.find((row) => row.id === ids[0]).name, '가')
    const select = async (kind, placeIds) => store.change({
      context: context(), kind, placeIds, collectionId: collectionA, expectedVersion: (await list()).version,
    })
    const visits = await import('../../../dist/modules/visits/index.js')
    const visit = {
      id: randomUUID(), memberId: memberA, placeKind: 'personal', placeId: ids[2],
      visitedAt: at, recordedAt: at, store: new visits.PostgresVisitStore(pool),
    }
    await visits.recordVisit(visit)
    await visits.recordVisit(visit)
    await assert.rejects(visits.recordVisit({ ...visit, id: randomUUID(), memberId: memberB }),
      { code: '23503' })
    await select('remove', [...first.value.added, ...ids])
    const history = new visits.PostgresVisitQueries(pool)
    const criteria = { memberId: memberA, placeId: ids[2], placeKind: 'personal', limit: 10 }
    assert.deepEqual((await history.listPlaceVisits(criteria)).items.map((v) => v.visitId), [visit.id])
    assert.equal((await history.listPlaceVisits({ ...criteria, memberId: memberB })).items.length, 0)
    assert.deepEqual((await store.search({ memberId: memberA, scope: 'history', query: '다' })).items
      .map((row) => row.id), [ids[2]])
    const review = await save(input)
    assert.deepEqual(review.value.review, ids)
    assert.deepEqual(review.value.added, [])
    const candidates = await store.list({ memberId: memberA, collectionId: collectionA, reviewIds: review.value.review })
    assert.deepEqual(candidates.items.map((p) => p.name).sort(), ['가', '나', '다'])
    assert.equal((await select('include', ids)).rejection.code, 'invalid-selection')
    assert.deepEqual((await list()).items.map((row) => row.id).filter((id) => ids.includes(id)), [])
    assert.deepEqual((await store.search({ memberId: memberA, scope: 'history', query: '일요일' })).items
      .map((row) => row.id), first.value.added)
    assert.deepEqual((await store.search({ memberId: memberB, scope: 'history', query: '일요일' })).items, [])
    const recommended = (await store.search({ memberId: memberA, scope: 'recommendations', query: '' })).items
    assert.deepEqual(recommended.filter((row) => row.canonicalPlaceId === null).map((row) => row.id), [ids[0]])
    assert.equal((await select('restore', [ids[0], randomUUID()])).status, 'rejected')
    assert.deepEqual((await save(input)).value.review, ids)
    await select('restore', ids.slice(0, 2))
    assert.deepEqual((await save(input)).value.review, ids.slice(2))
    await select('remove', [ids[0]])
    assert.deepEqual((await save(input)).value.review, [ids[0], ids[2]])
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM library.collection_items WHERE canonical_place_id IS NOT NULL')).rows[0].n, 3)

    // A failure after resolving one valid name must roll back the entire command.
    await assert.rejects(save([{ name: '롤백 확인' }, { name: 'X'.repeat(201) }]), { code: '23514' })
    assert.deepEqual((await store.search({ memberId: memberA, scope: 'history', query: '롤백 확인' })).items, [])
    const contenders = [{ name: '경합', source: { provider: 'google', placeId: '가' } }]
    const [left, right] = await Promise.all([save(contenders), save(contenders, collectionA2)])
    assert.deepEqual(left.value.added, right.value.added)
    assert.notEqual(left.value.added[0], ids[0])
    assert.equal((await save([{ name: '동명' }, { name: '동명' }])).value.added.length, 2)
    await assert.rejects(pool.query(
      `INSERT INTO library.collection_items (collection_id, membership_id, personal_place_id, position, added_at)
       VALUES ($1, $2, $3, 999, now())`,
      [collectionB, memberB, ids[1]],
    ), { code: '23503' })
    assert.equal((await store.change({
      context: context(), collectionId: collectionA2, kind: 'include',
      placeIds: first.value.added, expectedVersion: (await list(collectionA2)).version,
    })).status, 'applied')
    assert.ok((await list(collectionA2)).items.some((row) => row.id === first.value.added[0]))
    const batch = Array.from({ length: 1000 }, (_, i) => ({
      name: '일괄 ' + i, source: { provider: 'naver', placeId: 'bulk-' + i },
    }))
    const insert = async (items, memberId = memberA, collectionId = collectionA) =>
      measuredCommands(library, pool)({
        context: context(memberId), collectionId, expectedVersion: (await list(collectionId, memberId)).version,
        kind: 'save', items,
      })
    const single = await insert([{ name: '단일', source: { provider: 'naver', placeId: 'single' } }])
    const runBoth = () => Promise.all([insert(batch), insert(batch, memberB, collectionB)])
    const [bulk, other] = await runBoth()
    const [repeat, otherRepeat] = await runBoth()
    assert.equal(single.result.value.added.length, 1)
    for (const saved of [bulk, other]) {
      assert.equal(saved.result.value.added.length, 1000)
      assert.equal(saved.calls, single.calls)
    }
    assert.equal(new Set([...bulk.result.value.added, ...other.result.value.added]).size, 2000)
    for (const replay of [repeat, otherRepeat]) {
      assert.equal(replay.result.value.added.length, 0)
      assert.ok(replay.calls <= bulk.calls)
    }
    t.diagnostic('SQL calls (single, concurrent batches, repeated batches): ' +
      [single, bulk, other, repeat, otherRepeat].map(run => run.calls).join(', '))
    assert.deepEqual(await related(), before)
    const allIds = async (readPage) => {
      const ids = []
      let cursor
      do {
        const page = await readPage({ limit: 50, ...(cursor ? { cursor } : {}) })
        assert.ok(page.items.length <= 50)
        ids.push(...page.items.map((row) => row.id))
        assert.ok(ids.length < 1100)
        cursor = page.nextCursor
      } while (cursor)
      return ids
    }
    assert.deepEqual((await allIds((input) => store.list({ ...pageInput, ...input }))).slice(-1000),
      bulk.result.value.added)
    assert.deepEqual((await allIds(input => store.list({ memberId: memberB, collectionId: collectionB, ...input })))
      .slice(-1000), other.result.value.added)
    const historyInput = { memberId: memberA, scope: 'history', query: '일괄' }
    const hits = await allIds((input) => store.search({ ...historyInput, ...input }))
    assert.deepEqual(hits, [...bulk.result.value.added].sort().reverse())
    const { nextCursor: cursor } = await store.search(historyInput)
    for (const changes of [{ memberId: memberB }, { query: '' }, { scope: 'recommendations' }]) {
      await assert.rejects(store.search({ ...historyInput, cursor, ...changes }), library.InvalidLibraryCursorError)
    }

    const lifecycle = new library.PostgresCollectionLifecycle(pool)
    assert.equal((await lifecycle.apply({
      context: context(), kind: 'delete', collectionId: collectionA, expectedVersion: (await list()).version,
    })).status, 'applied')
    assert.equal(await list(), undefined)
    assert.deepEqual((await history.listPlaceVisits(criteria)).items.map((v) => v.visitId), [visit.id])
    assert.deepEqual((await store.search({ memberId: memberA, scope: 'history', query: '일요일' })).items
      .map((row) => row.id), first.value.added)
    assert.deepEqual((await store.search({ memberId: memberA, scope: 'recommendations', query: '일괄 ' })).items, [])
  } finally {
    await fixture.close()
  }
})

test('a new member saves with a completely empty public catalog', { timeout: 120_000 }, async () => {
  const database = await startPreparedPlaceDatabase('place-empty-personal')
  try {
    const library = await import('../../../dist/modules/library/index.js')
    const store = new library.PostgresPersonalPlaces(database.pool)
    await database.pool.query(
      `INSERT INTO access.memberships
         (id, issuer, subject, status, authority_role, product_tier, user_grade, created_at, updated_at)
       VALUES ($1,'https://identity.example.test','empty','active','member','standard','unclassified',$2,$2)`,
      [memberA, at],
    )
    await library.applyLibraryCommand({
      commandId: randomUUID(), memberId: memberA, occurredAt: at,
      command: { kind: 'create-collection', collectionId: collectionA, name: '내 목록' },
      store: new library.PostgresLibraryStore(database.pool),
    })
    const owner = { memberId: memberA, collectionId: collectionA }
    const empty = await store.list(owner)
    assert.deepEqual(empty.items, [])
    const saved = await store.change({
      context: { memberId: memberA, operationId: randomUUID(), occurredAt: at },
      collectionId: collectionA, expectedVersion: empty.version, kind: 'save',
      items: [{ name: '골목 카페' }],
    })
    const { items } = await store.list(owner)
    assert.match(items[0].privateRevision, /^[0-9a-f-]{36}$/)
    assert.deepEqual(items, [{
      privateRevision: items[0].privateRevision, privateRating: null, privateTagIds: [],
      id: saved.value.added[0], name: '골목 카페', note: null, canonicalPlaceId: null,
    }])
    assert.equal((await database.pool.query('SELECT count(*)::int AS n FROM places.canonical_places')).rows[0].n, 0)
    assert.equal((await database.pool.query('SELECT count(*)::int AS n FROM library.collection_items WHERE canonical_place_id IS NOT NULL')).rows[0].n, 0)
  } finally {
    await database.close()
  }
})
