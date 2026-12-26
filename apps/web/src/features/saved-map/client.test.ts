import { afterEach, expect, it, vi } from 'vitest'
import { readLibrary } from './client'

const collectionId = '01992d20-3000-7000-8000-000000000101'

function pages(changed: boolean) {
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (url.startsWith('/api/library/collections?')) return Response.json({
      schemaVersion: 'library-collection-list.v1',
      items: [{ collectionId, name: '여행', description: null, visibility: 'private',
        publicationId: null, placeCount: 0, updatedAt: '2026-01-01T00:00:00Z' }],
    })
    const start = Number(JSON.parse(String(init.body)).cursor ?? 0)
    const items = Array.from({ length: Math.min(50, 230 - start) }, (_, index) => ({
      id: '01992d20-3000-7000-8000-' + String(index + start).padStart(12, '0'),
      name: '식당 ' + (start + index), note: null, canonicalPlaceId: null,
    }))
    return Response.json({
      schemaVersion: 'personal-place-page.v1', scope: 'list', items,
      collectionRevision: changed && start >= 100 ? 'revision2' : 'revision1',
      nextCursor: start + items.length < 230 ? String(start + items.length) : undefined,
    })
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

afterEach(() => vi.unstubAllGlobals())

it('reads every page even when the catalog count is zero', async () => {
  const fetcher = pages(false)
  const [list] = await readLibrary(new AbortController().signal)
  expect(fetcher).toHaveBeenCalledTimes(6)
  expect(list!.items).toHaveLength(230)
  expect(list!.items.at(-1)?.name).toBe('식당 229')
})

it('never reports the first 100 places as a complete list after a revision change', async () => {
  pages(true)
  await expect(readLibrary(new AbortController().signal)).rejects.toMatchObject({ status: 409 })
})
