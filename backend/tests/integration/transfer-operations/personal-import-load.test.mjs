import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { buildHttpApplication } from '../../../dist/entrypoints/http/app.js'
import { runTransferOnce } from './run-transfer-once.mjs'
import {
  startReadyTransferOperationsFixture, transferOperationIds,
} from './transfer-operations-postgres-fixture.mjs'

test('two members concurrently import and review 2,000 bookmarks each across twenty lists', {
  timeout: 120_000,
}, async t => {
  const fixture = await startReadyTransferOperationsFixture('gotgotgan-personal-import-load')
  const { database, library, transfersModule } = fixture
  const members = [transferOperationIds.memberId, transferOperationIds.otherMemberId]
  let queries = 0
  const countQueries = db => (...args) => {
    queries++
    return db.query(...args)
  }
  const pool = {
    query: countQueries(database.pool),
    async connect() {
      const client = await database.pool.connect()
      return { query: countQueries(client), release: () => client.release() }
    },
  }
  const transfers = new transfersModule.PostgresProviderTransfers({
    pool, collections: new library.PostgresCollectionTransferReader(pool),
  })
  const app = buildHttpApplication({ transfers: {
    transfers, authorizer: async memberId => ({ status: 'authorized', memberId }),
  } })
  t.after(async () => { await app.close(); await fixture.close() })

  async function post(memberId, url, payload) {
    const result = await app.inject({ method: 'POST', headers: { authorization: memberId }, url, payload })
    assert.equal(result.statusCode, 201, result.body.slice(0, 300))
    return result.json()
  }
  async function command(memberId, payload) {
    const { plan } = await post(memberId, '/v4/transfers/import-plan-commands',
      { schemaVersion: 'import-plan-command.v4', commandId: randomUUID(), ...payload })
    return plan
  }
  async function measure(label, operation, sqlBudget) {
    const started = performance.now()
    const before = queries
    const result = await Promise.all(members.map(operation))
    const trackedSqlCalls = queries - before
    t.diagnostic(label + ' ' + JSON.stringify({ milliseconds: Math.round(performance.now() - started),
      trackedSqlCalls }))
    if (sqlBudget !== undefined) assert.ok(trackedSqlCalls <= sqlBudget, label + ' SQL calls exceeded ' + sqlBudget)
    return result
  }
  async function round(reimport) {
    const captures = await measure('capture', async memberId => post(memberId, '/v1/transfers/personal-imports', {
      schemaVersion: 'personal-import.v1', commandId: randomUUID(), providerKey: 'naver',
      lists: Array.from({ length: 20 }, (_, list) => ({
        listId: 'list-' + list, name: '개인 목록 ' + list,
        bookmarks: Array.from({ length: 100 }, (_, item) => ({
          bookmarkId: 'bookmark-' + item, providerPlaceId: String(list * 100 + item),
          name: '식당 ' + list + '-' + item,
          ...(item === 0 ? { note: reimport ? '바뀐 메모' : '기존 메모' } : {}),
        })),
      })),
    }))
    const plans = await measure(reimport ? 're-import draft' : 'initial draft', async (memberId, index) => {
      const [snapshot] = captures[index].snapshots
      const plan = await command(memberId, {
        kind: 'create', planId: randomUUID(), snapshotId: snapshot.snapshotId,
        expectedSnapshotVersion: snapshot.snapshotVersion, mappings: snapshot.lists.map(list => ({
          sourceListId: list.sourceListId, target: { kind: 'new', collectionId: randomUUID(), name: list.name },
        })),
      })
      const preview = plan.personalPreview
      assert.equal(preview.items.length, 2000)
      assert.equal(preview.newCount, reimport ? 0 : 2000)
      assert.equal(preview.existingCount, reimport ? 1980 : 0)
      assert.equal(preview.changedCount, reimport ? 20 : 0)
      return plan
    }, 34)
    await measure('approval', async (memberId, index) => {
      const { planId, planRevision, review, personalPreview } = plans[index]
      await command(memberId, { kind: 'approve', planId, expectedPlanRevision: planRevision,
        expectedPersonalPreviewVersion: personalPreview.version,
        ...(review ? { review: { version: review.version, choices: review.changes.map(() => 'overwrite') } } : {}),
      })
    })
    // Workers create their own pools, so only their elapsed time is measured here.
    const started = performance.now()
    assert.deepEqual(await Promise.all(members.map(() => runTransferOnce(database.runtimeUrl))),
      ['completed', 'completed'])
    t.diagnostic('two workers ' + Math.round(performance.now() - started) + ' ms')
    return plans.flatMap(plan => plan.mappings.map(mapping => mapping.target.collectionId)).sort()
  }

  const collections = await round(false)
  assert.deepEqual(await round(true), collections)
  const { rows } = await database.pool.query(`
    SELECT count(DISTINCT membership_id)::int AS owners, count(*)::int AS memberships,
           count(DISTINCT personal_place_id)::int AS places
    FROM library.collection_items WHERE collection_id = ANY($1::uuid[])
      AND personal_place_id IS NOT NULL AND excluded_at IS NULL
  `, [collections])
  assert.deepEqual(rows, [{ owners: 2, memberships: 4000, places: 4000 }])
  const notes = await database.pool.query(`
    SELECT count(*)::int AS count FROM library.personal_import_notes WHERE body = '바뀐 메모'
  `)
  assert.equal(notes.rows[0].count, 40)
})
