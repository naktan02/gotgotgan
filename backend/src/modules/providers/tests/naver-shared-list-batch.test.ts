import { describe, expect, it } from 'vitest'

import { NaverSharedListSource, type NaverSharedLinkHttpClient } from '../adapters/naver/shared-list-source.js'

const entry = (share: string, position = 0) => ({
  entryId: `entry-${position}`, position, url: `https://map.naver.com/p/favorite/sharedPlace/folder/${share}`,
})

function response(body: unknown, status = 200) {
  return { status, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(body)) }
}

function page(start: number, length: number, totalCount?: number, shareId = 'a') {
  return response({
    folder: { name: '가게', shareId }, totalCount,
    bookmarkList: Array.from({ length }, (_, offset) => ({
      bookmarkId: String(start + offset), name: '장소', sid: String(start + offset),
    })),
  })
}

function inspect(get: NaverSharedLinkHttpClient['get'], entries = [entry('a')]) {
  return new NaverSharedListSource({ get }).inspect({ entries, signal: new AbortController().signal })
}

describe('NAVER shared-list completeness', () => {
  it('reads a full 2,000-place list in four bounded requests when larger pages are supported', async () => {
    const offsets: number[] = []
    const [result] = await inspect(async ({ url }) => {
      const start = Number(url.searchParams.get('start'))
      offsets.push(start)
      return page(start, Math.min(Number(url.searchParams.get('limit')), 2000 - start), 2000)
    })
    expect(result?.status).toBe('succeeded')
    expect(offsets).toEqual([0, 500, 1000, 1500])
  })

  it.each([230, 1000, 2000])('reads all %i items even if the server caps each response at 100', async total => {
    const offsets: number[] = []
    const [result] = await inspect(async ({ url }) => {
      const start = Number(url.searchParams.get('start'))
      offsets.push(start)
      return page(start, Math.min(100, total - start), total)
    })
    expect(offsets).toEqual(Array.from({ length: Math.ceil(total / 100) }, (_, n) => 100 * n))
    expect(result?.status).toBe('succeeded')
    if (result?.status !== 'succeeded') return
    expect(result.list.items.map(item => item.sourceItemId)).toEqual(Array.from({ length: total }, (_, i) => String(i)))
  })

  it('does not treat a page-local count as the whole list', async () => {
    const offsets: number[] = []
    const [result] = await inspect(async ({ url }) => {
      const start = Number(url.searchParams.get('start'))
      offsets.push(start)
      const count = Math.min(100, 230 - start)
      const bookmarks = Array.from({ length: count }, (_, n) => ({ bookmarkId: start + n, name: '장소' }))
      return response({ folder: { name: '가게', shareID: 'a' }, count, bookmarks })
    })
    expect(offsets).toEqual([0, 100, 200, 230])
    expect(result?.status === 'succeeded' && result.list.items.length).toBe(230)
  })

  it('confirms the end with an empty page if the total is missing', async () => {
    const offsets: number[] = []
    const [result] = await inspect(async ({ url }) => {
      const start = Number(url.searchParams.get('start'))
      offsets.push(start)
      return page(start, start === 2 ? 0 : 1)
    })
    expect(offsets).toEqual([0, 1, 2])
    expect(result).toMatchObject({ status: 'succeeded', list: { items: [{ sourceItemId: '0' }, { sourceItemId: '1' }] } })
  })

  it.each([
    ['early empty page', page(2, 0, 4)],
    ['overlapping bookmark', page(1, 2, 4)],
    ['changed total', page(2, 1, 3)],
    ['changed folder', page(2, 2, 4, 'other')],
    ['too many items', page(2, 3, 4)],
  ] as const)('rejects the entire list on %s', async (_, next) => {
    const [result] = await inspect(async ({ url }) =>
      url.searchParams.get('start') === '0' ? page(0, 2, 4) : next)
    expect(result).toMatchObject({ status: 'failed', code: 'provider-parser-drift' })
    expect(result).not.toHaveProperty('list')
  })

  it('rejects a foreign first page and an over-limit list without exposing a prefix', async () => {
    const results = await inspect(async ({ url }) =>
      url.pathname.includes('/a/') ? page(0, 1, 1, 'other') : page(0, 100, 2001, 'b'),
    [entry('a'), entry('b', 1)])
    expect(results).toMatchObject([
      { status: 'failed', code: 'provider-parser-drift' }, { status: 'failed', code: 'source-limit-exceeded' },
    ])
  })

  it('does not issue another request after cancellation or accept in-flight partial results', async () => {
    const abort = new AbortController()
    const calls: string[] = []
    const source = new NaverSharedListSource({ get: async ({ url }) => {
      const share = url.pathname.split('/').at(-2)!
      calls.push(share)
      await Promise.resolve()
      abort.abort()
      return page(0, 1, 1, share)
    } })
    const results = await source.inspect({ entries: [entry('a'), entry('b', 1), entry('c', 2)], signal: abort.signal })
    expect(calls).toEqual(['a', 'b'])
    expect(results.map(row => row.status)).toEqual(['failed', 'failed', 'failed'])
  })

  it('runs independent lists concurrently with bounded requests and preserves the first input and order', async () => {
    const calls: string[] = []
    let active = 0
    let peak = 0
    const results = await inspect(async ({ url }) => {
      const share = url.pathname.split('/').at(-2)!
      calls.push(share)
      peak = Math.max(peak, ++active)
      await new Promise<void>(resolve => setImmediate(resolve))
      active--
      return page(0, 1, 1, share)
    }, [entry('c', 3), entry('a'), entry('b', 1), entry('a', 2), entry('d', 4)])
    expect(peak).toBe(2)
    expect(calls).toEqual(['a', 'b', 'c', 'd'])
    expect(results.map(row => row.position)).toEqual([0, 1, 2, 3, 4])
    expect(results[2]).toMatchObject({ status: 'duplicate', duplicateOfEntryId: 'entry-0' })
  })
})
