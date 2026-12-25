import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'

import { personalPlaceCommandSchema, personalPlaceQuerySchema } from '../src/library/index.js'

const collectionId = randomUUID()
const command = {
  schemaVersion: 'personal-place-command.v1', commandId: randomUUID(),
  collectionId, expectedCollectionRevision: 'current', kind: 'save',
}
const query = { schemaVersion: 'personal-place-query.v1', scope: 'review', collectionId }

test('only manual fields enter a direct save, even in a batch', () => {
  const item = { name: '공원', note: '오후' }
  const save = (items: unknown[]) => personalPlaceCommandSchema.safeParse({ ...command, items }).success
  expect(save(Array(1000).fill(item))).toBe(true)
  expect(save(Array(1001).fill(item))).toBe(false)
  expect(save([])).toBe(false)
  for (const extra of [
    { memberId: randomUUID() }, { source: { provider: 'naver', placeId: '1' } },
    { canonicalPlaceId: randomUUID() }, { name: '  ' }, { name: 'a'.repeat(201) },
    { note: 'a'.repeat(4001) }, { name: 'x\u0000y' }, { note: '\ud800' },
  ]) expect(save([item, { ...item, ...extra }])).toBe(false)
})

test('review and restore accept a bounded unique selection with no actor override', () => {
  const id = 'ab8501cb-aa79-4507-bc80-abcdef123456'
  const restore = { ...command, kind: 'restore', placeIds: [id] }
  expect(personalPlaceCommandSchema.safeParse(restore).success).toBe(true)
  for (const extra of [{ memberId: id }, { placeIds: [] }, { placeIds: [id, id.toUpperCase()] }]) {
    expect(personalPlaceCommandSchema.safeParse({ ...restore, ...extra }).success).toBe(false)
  }
  expect(personalPlaceQuerySchema.safeParse({ ...query, reviewIds: [id], limit: 50 }).success).toBe(true)
  expect(personalPlaceQuerySchema.safeParse({ ...query, importPlanId: id }).success).toBe(true)
  expect(personalPlaceQuerySchema.safeParse({ ...query, scope: 'list', importPlanId: id }).success).toBe(false)
  for (const extra of [{ limit: 51 }, { limit: 0 }, { reviewIds: [] }, { memberId: id },
    { scope: 'history' }, { scope: 'list', reviewIds: [id] }, { query: 'a' }]) {
    expect(personalPlaceQuerySchema.safeParse({ ...query, ...extra }).success).toBe(false)
  }
})
