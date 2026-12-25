import type { Pool } from 'pg'
import { describe, expect, it, vi } from 'vitest'

import { searchCatalogNames } from '../adapters/persistence/postgres-catalog-name-search.js'

describe('catalog name substring search', () => {
  it.each([
    ['이마트', '이마트', '%이마트%'],
    ['  ＣＡＦＥ  ', 'cafe', '%cafe%'],
    ['10%_!', '10%_!', '%10!%!_!!%'],
    ['%', '%', '%!%%'],
    ['_', '_', '%!_%'],
    ['!', '!', '%!!%'],
    [String.raw`back\slash`, String.raw`back\slash`, String.raw`%back\slash%`],
    ['', '', '%%'],
  ])('binds %j as a literal substring after normalization', async (input, normalized, pattern) => {
    const query = vi.fn(async (_text: string, _values: unknown[]) => ({ rows: [] }))
    await searchCatalogNames({ query } as unknown as Pool, {
      query: input, taxonomyReferences: [], limit: 20,
    })

    const [text, values] = query.mock.calls[0]!
    expect(values[0]).toBe(normalized)
    expect(values[13]).toBe(pattern)
    expect(text).toContain("normalized_name LIKE $14::text ESCAPE '!'")
  })
})
