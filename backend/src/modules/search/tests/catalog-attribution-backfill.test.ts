import type { Pool } from 'pg'
import { describe, expect, it, vi } from 'vitest'
import { PostgresCatalogAttributionBackfill } from '../adapters/persistence/postgres-catalog-attribution-backfill.js'

describe('source notice-only catalog backfill', () => {
  it('reads a bounded UUID cursor page of empty Search documents without a feed lock', async () => {
    const query = vi.fn(async (_text: string, _values: unknown[]) => ({ rows: [{ place_id: 'place', revision: '3' }] }))
    const adapter = new PostgresCatalogAttributionBackfill({ query } as unknown as Pool)
    expect(await adapter.readPage('after')).toEqual([{ placeId: 'place', canonicalRevision: 3 }])
    const [sql, values] = query.mock.calls[0]!
    expect(values).toEqual(['after'])
    expect(sql).toContain('place_id>$1::uuid')
    expect(sql).toContain('ORDER BY place_id LIMIT 100')
    expect(sql).toContain("attributions='[]'::jsonb")
    expect(sql).not.toMatch(/places\.|ingestion\.|lock|FOR UPDATE|taxonomy/)
  })

  it('updates only source notices with revision and empty-value compare-and-set', async () => {
    const query = vi.fn(async (_text: string, _values: unknown[]) => ({ rowCount: 1 }))
    const adapter = new PostgresCatalogAttributionBackfill({ query } as unknown as Pool)
    const attributions = [{ label: '한국문화정보원', uri: 'https://www.data.go.kr/data/15111386/fileData.do' }]
    expect(await adapter.write([{ placeId: 'place', canonicalRevision: 3, attributions },
      { placeId: 'empty', canonicalRevision: 2, attributions: [] }])).toBe(1)
    const [sql, values] = query.mock.calls[0]!
    expect(JSON.parse(values[0] as string)).toEqual([
      { place_id: 'place', revision: 3, attributions }, { place_id: 'empty', revision: 2, attributions: [] },
    ])
    expect(sql).toContain('jsonb_to_recordset')
    expect(sql).toContain('document.canonical_profile_revision=repair.revision')
    expect(sql).toContain('repair.attributions<>document.attributions')
    expect(sql).not.toMatch(/SET[\s\S]*(?:search_text|projected_at|taxonomy_keys)\s*=|places\.|ingestion\.|lock/)
    expect(await adapter.write([])).toBe(0)
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('rejects unsafe metadata before any batch mutation', async () => {
    const query = vi.fn()
    const adapter = new PostgresCatalogAttributionBackfill({ query } as unknown as Pool)
    await expect(adapter.write([{ placeId: 'place', canonicalRevision: 1,
      attributions: [{ label: 'unsafe', uri: 'javascript:alert(1)' }] }])).rejects.toThrow()
    expect(query).not.toHaveBeenCalled()
  })
})
