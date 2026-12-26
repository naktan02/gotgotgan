import type { Pool } from 'pg'
import { describe, expect, it, vi } from 'vitest'
import {
  PostgresCanonicalCatalogProjection,
  type CanonicalCatalogProfile,
} from '../adapters/persistence/postgres-canonical-catalog-projection.js'

function uuid(value: number): string {
  return '00000000-0000-5000-8000-' + String(value).padStart(12, '0')
}

function currentProfile(index: number, taxonomyCount = 0, identityState = 'active'): CanonicalCatalogProfile {
  return {
    placeId: uuid(index), identityState, revision: 1, policyVersion: 'korean-public-catalog.v1',
    publishedAt: '2026-10-02T00:00:00Z',
    profile: {
      displayName: { value: { text: '문화시설 ' + index }, sourceAssertionId: uuid(index * 100) },
      formattedAddress: null, location: null, operationalStatus: null,
      phone: null, website: null, openingHours: null,
      taxonomyAssignments: Array.from({ length: taxonomyCount }, (_, ordinal) => ({
        key: 'category-' + ordinal, version: 1, role: ordinal === 0 ? 'primary' : 'secondary',
        sourceAssertionId: uuid(index * 100 + ordinal + 1),
      })),
      areaAssignments: [],
    },
  }
}

function taxonomyRows(values: unknown[]) {
  return (JSON.parse(values[0] as string) as { key: string; version: number; role: string }[])
    .map(assignment => ({ ...assignment, kind: 'category', label: assignment.key }))
}

const sourceNotice = { label: '공공데이터포털', uri: 'https://www.data.go.kr/' }

describe('bounded canonical catalog projection', () => {
  it.each(['redirected', 'retired'])('skips a %s identity without reading facts or source notices', async identityState => {
    const query = vi.fn()
    const readAttributions = vi.fn(async () => [sourceNotice])
    const projection = new PostgresCanonicalCatalogProjection({ query } as unknown as Pool, readAttributions)

    expect(await projection.projectProfile(currentProfile(1, 0, identityState))).toBe('skipped')
    expect(query).not.toHaveBeenCalled()
    expect(readAttributions).not.toHaveBeenCalled()
  })

  it('skips a rich profile beyond the Search contract before reading facts or source notices', async () => {
    const query = vi.fn()
    const readAttributions = vi.fn(async () => [sourceNotice])
    const projection = new PostgresCanonicalCatalogProjection({ query } as unknown as Pool, readAttributions)

    expect(await projection.projectProfile(currentProfile(1, 33))).toBe('skipped')
    expect(query).not.toHaveBeenCalled()
    expect(readAttributions).not.toHaveBeenCalled()
  })

  it('projects all 32 supported taxonomy assignments with their source notices', async () => {
    const query = vi.fn(async (sql: string, values: unknown[] = []) => ({
      rows: sql.includes('JOIN taxonomy.search_nodes_v1') ? taxonomyRows(values) : [], rowCount: 1,
    }))
    const database = { query } as unknown as Pool
    const readAttributions = vi.fn(async () => [sourceNotice])
    const projection = new PostgresCanonicalCatalogProjection(database, readAttributions)
    const profile = currentProfile(1, 32)

    expect(await projection.projectProfile(profile)).toBe('projected')
    expect(readAttributions).toHaveBeenCalledOnce()
    const sourceReads = query.mock.calls.flatMap(([sql]) =>
      [...sql.matchAll(/(?:FROM|JOIN)\s+((?:places|areas|taxonomy)\.\w+)/gi)].map(match => match[1]))
    expect(sourceReads).toContain('places.search_names_v1')
    expect(sourceReads).toContain('taxonomy.search_nodes_v1')
    expect(sourceReads.every(name => name?.endsWith('_v1'))).toBe(true)
    const insert = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO search.place_documents'))!
    expect(insert[1]![0]).toBe(profile.placeId)
    expect(insert[1]![2]).toBe(profile.profile.displayName.value.text)
    expect(insert[1]![9]).toHaveLength(32)
    expect(JSON.parse(insert[1]![12] as string)).toHaveLength(32)
    expect(JSON.parse(insert[1]![16] as string)).toEqual([sourceNotice])
  })

  it('recovers later supported places across pages after skipping an unsupported rich profile', async () => {
    const profiles = [currentProfile(1, 33), currentProfile(2), currentProfile(3)]
    const byId = new Map(profiles.map(profile => [profile.placeId, profile]))
    const changes = profiles.map((profile, index) => ({ sequence: String(index + 1), canonical_place_id: profile.placeId }))
    let durableCheckpoint = '0'
    let pendingCheckpoint = durableCheckpoint
    let feedFenceHeld = false
    let fenceSavepoint = false
    const written = new Map<string, string>()
    const savedPositions: string[] = []
    const release = vi.fn()
    const query = vi.fn(async (sql: string, values: unknown[] = []) => {
      let rows: unknown[] = []
      if (sql === 'BEGIN') pendingCheckpoint = durableCheckpoint
      else if (sql.startsWith('SAVEPOINT ')) fenceSavepoint = true
      else if (sql.includes('SELECT after_sequence::text')) rows = [{ after_sequence: pendingCheckpoint }]
      else if (sql.includes('lock_catalog_change_feed()')) {
        expect(fenceSavepoint).toBe(true)
        feedFenceHeld = true
      } else if (sql.includes('SELECT sequence::text')) {
        expect(feedFenceHeld).toBe(true)
        rows = changes.filter(change => Number(change.sequence) > Number(values[0])).slice(0, 2)
      } else if (sql.startsWith('ROLLBACK TO ')) feedFenceHeld = false
      else if (sql.startsWith('RELEASE ')) {
        expect(feedFenceHeld).toBe(false)
        fenceSavepoint = false
      } else if (sql.includes('JOIN taxonomy.search_nodes_v1')) rows = taxonomyRows(values)
      else if (sql.includes('INSERT INTO search.place_documents')) {
        expect(feedFenceHeld).toBe(false)
        written.set(values[0] as string, values[2] as string)
      } else if (sql.includes('UPDATE search.catalog_projection_checkpoints SET after_sequence=$1')) {
        pendingCheckpoint = values[0] as string
        savedPositions.push(pendingCheckpoint)
      } else if (sql === 'COMMIT') durableCheckpoint = pendingCheckpoint
      else if (sql === 'ROLLBACK') pendingCheckpoint = durableCheckpoint
      return { rows, rowCount: 1 }
    })
    const client = { query, release }
    const pool = { connect: vi.fn(async () => client) } as unknown as Pool
    const readAttributions = vi.fn(async () => [sourceNotice])
    const projection = new PostgresCanonicalCatalogProjection(pool, readAttributions)
    const readProfiles = vi.fn(async (placeIds: readonly string[], database: unknown) => {
      // Profile reads and writes must start after the feed fence is released.
      expect(feedFenceHeld).toBe(false)
      expect(fenceSavepoint).toBe(false)
      expect(database).toBe(client)
      return placeIds.map(placeId => byId.get(placeId)!)
    })

    expect(await projection.rebuild(readProfiles)).toEqual({ projected: 2, skipped: 1, afterSequence: '3' })
    expect(durableCheckpoint).toBe('3')
    expect(savedPositions).toEqual(['2', '3'])
    expect([...written]).toEqual([
      [profiles[1]!.placeId, profiles[1]!.profile.displayName.value.text],
      [profiles[2]!.placeId, profiles[2]!.profile.displayName.value.text],
    ])
    expect(readAttributions).toHaveBeenCalledTimes(2)
    expect(readProfiles).toHaveBeenCalledTimes(2)
    expect(release).toHaveBeenCalledTimes(3)
  })
})
