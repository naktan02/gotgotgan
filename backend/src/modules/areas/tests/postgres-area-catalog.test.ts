import type { Pool } from 'pg'
import { describe, expect, it } from 'vitest'
import { PostgresAreaCatalog, koreanPublicSbizAreaNodes, reviewedKoreanPublicSbizAreaVocabulary } from '../index.js'

describe('current Area version metadata', () => {
  it('retains exact source effective time and fingerprint for the alias review while preserving the old public node shape', async () => {
    const calls: string[] = []
    const pool = { query: async (sql: string) => {
      calls.push(sql)
      return { rows: koreanPublicSbizAreaNodes.map(node => ({ area_key: node.key, version: node.version,
        parent_area_key: node.parentKey, country_code: node.countryCode, kind: node.kind,
        localized_names: Object.fromEntries(node.names.map(name => [name.languageTag, name.name])),
        default_language_tag: node.defaultLanguageTag, active: node.active,
        effective_at: new Date(node.effectiveAt), fingerprint: node.fingerprint })) }
    } } as unknown as Pool
    const store = new PostgresAreaCatalog(pool)
    const versions = await store.listCurrentVersions()
    expect(versions).toEqual(koreanPublicSbizAreaNodes)
    expect(reviewedKoreanPublicSbizAreaVocabulary(versions).find(node => node.key.endsWith(':11'))?.searchAliases).toEqual(['서울'])
    const nodes = await store.listCurrent()
    expect(nodes[1]).not.toHaveProperty('effectiveAt')
    expect(nodes[1]).not.toHaveProperty('fingerprint')
    expect(nodes[1]).not.toHaveProperty('active')
    expect(nodes[1]?.names).toEqual([{ languageTag: 'ko', name: '서울특별시' }])
    expect(calls).toHaveLength(2)
    expect(calls.every(sql => sql.includes('DISTINCT ON (area_key)') && sql.includes('ORDER BY area_key, version DESC'))).toBe(true)
  })
})
