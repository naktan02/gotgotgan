import type { Pool } from 'pg'
import { describe, expect, it, vi } from 'vitest'
import { readCatalogAttributions } from '../domain/catalog-attributions.js'
import { PostgresCanonicalCatalogProjection } from '../adapters/persistence/postgres-canonical-catalog-projection.js'
import { toCatalogPlaceSummary } from '../adapters/persistence/postgres-search-projection-reader.js'

const source = { label: '한국문화정보원', uri: 'https://www.data.go.kr/data/15111386/fileData.do' }

describe('selected source attribution projection', () => {
  it('uses actual selected scalar, taxonomy, and area assertions, omitting supporting evidence', async () => {
    const query = vi.fn(async (text: string, _values: unknown[]) => ({ rows: text.includes('JOIN taxonomy.node_versions')
      ? [{ key: 'category', version: 1, role: 'primary', kind: 'category', label: '문화시설' }]
      : text.includes('FROM areas.area_node_versions') ? [{ label: '서울' }] : [], rowCount: 1 }))
    const database = { query } as unknown as Pool
    const readAttributions = vi.fn(async (_ids: readonly string[], _database: unknown) => [source])
    const projection = new PostgresCanonicalCatalogProjection({ query: vi.fn() } as unknown as Pool, readAttributions)
    await projection.projectProfile({ placeId: 'place', identityState: 'active', revision: 2,
      policyVersion: 'korean-public-catalog.v1', publishedAt: '2026-10-02T00:00:00Z',
      evidenceAssertionIds: ['supporting'],
      profile: { displayName: { value: { text: '문화시설' }, sourceAssertionId: 'name' },
        formattedAddress: { value: { text: '서울' }, sourceAssertionId: 'address' },
        location: { value: { latitude: 37.5, longitude: 127 }, sourceAssertionId: 'location' },
        operationalStatus: null, phone: null, website: null, openingHours: null,
        taxonomyAssignments: [{ key: 'category', version: 1, role: 'primary', sourceAssertionId: 'taxonomy' }],
        areaAssignments: [{ key: 'area', version: 1, role: 'primary', sourceAssertionId: 'area' }],
      },
    } as Parameters<typeof projection.projectProfile>[0], database)
    expect(readAttributions).toHaveBeenCalledWith(['name', 'address', 'location', 'taxonomy', 'area'], database)
    const insert = query.mock.calls.find(call => call[0].includes('INSERT INTO search.place_documents'))!
    expect(JSON.parse(insert[1].at(-1) as string)).toEqual([source])
    expect(insert[0]).toContain('attributions=EXCLUDED.attributions')
    expect(insert[0]).toContain('canonical_profile_revision<=EXCLUDED.canonical_profile_revision')
    expect(query.mock.calls.map(call => call[0]).join(' ')).not.toContain('ingestion.')
  })

  it('delivers safe attributions in current catalog results', () => {
    const result = toCatalogPlaceSummary({ place_id: 'place', display_name: '문화시설', area_label: null, area_key: null,
      area_version: null, latitude: 37.5, longitude: 127, primary_taxonomy_key: null, primary_taxonomy_label: null,
      taxonomy_references: [], evidence_status: 'verified', projected_at: '2026-10-02T00:00:00Z', score: 1, attributions: [source] })
    expect(result.attributions).toEqual([source])
    expect(result).not.toHaveProperty('sourceObservationId')
  })

  it.each([
    [{ label: 'bad', uri: 'javascript:alert(1)' }],
    [{ label: 'bad', uri: 'https://user:password@example.com' }],
    [{ label: 'bad', capturePath: 'private' }],
  ])('rejects unsafe persisted source metadata', (item) => {
    expect(() => readCatalogAttributions([item])).toThrow()
  })
})
