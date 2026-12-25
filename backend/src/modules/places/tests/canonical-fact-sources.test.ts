import type { Pool } from 'pg'
import { describe, expect, it, vi } from 'vitest'
import { PostgresCanonicalPlaceKnowledgeStore } from '../adapters/persistence/postgres-canonical-place-knowledge.js'

describe('canonical selected fact source lookup', () => {
  it('looks up only supplied assertion IDs within the Places boundary and the caller transaction', async () => {
    const poolQuery = vi.fn()
    const query = vi.fn(async (_text: string, _values: unknown[]) => ({ rows: [{ id: 'selected', source_observation_id: 'source', rights_profile_key: 'korean-public-basic.v1' }] }))
    const store = new PostgresCanonicalPlaceKnowledgeStore({ query: poolQuery } as unknown as Pool)
    expect(await store.readFactSources(['selected', 'selected'], { query } as unknown as Pool)).toEqual([
      { sourceObservationId: 'source', rightsProfileKey: 'korean-public-basic.v1' },
    ])
    expect(poolQuery).not.toHaveBeenCalled()
    expect(query.mock.calls[0]![1]).toEqual([['selected']])
    expect(query.mock.calls[0]![0]).not.toMatch(/ingestion\.|evidence_role/)
  })

  it('retains selected fact order when PostgreSQL returns assertions in a different order', async () => {
    const query = vi.fn(async () => ({ rows: [
      { id: 'second', source_observation_id: 'two', rights_profile_key: 'korean-public-basic.v1' },
      { id: 'first', source_observation_id: 'one', rights_profile_key: 'korean-public-basic.v1' },
    ] }))
    const store = new PostgresCanonicalPlaceKnowledgeStore({ query } as unknown as Pool)
    expect((await store.readFactSources(['first', 'second'])).map(source => source.sourceObservationId)).toEqual(['one', 'two'])
  })

  it('fails when a selected fact is missing instead of silently dropping its license', async () => {
    const query = vi.fn(async () => ({ rows: [] }))
    const store = new PostgresCanonicalPlaceKnowledgeStore({ query } as unknown as Pool)
    await expect(store.readFactSources(['missing'])).rejects.toThrow('Selected canonical fact source is unavailable')
  })
})
