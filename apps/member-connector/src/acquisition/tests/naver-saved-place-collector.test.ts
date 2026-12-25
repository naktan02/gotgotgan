import { readFile } from 'node:fs/promises'

import { describe, expect, it, vi } from 'vitest'

import { createNaverSavedPlaceCollector } from '../../adapters/providers/naver/api/saved-place-source.js'
import { NaverSavedPlaceCollector } from '../../adapters/providers/naver/api/saved-place-collector.js'

function json(body: unknown) {
  return {
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: new TextEncoder().encode(JSON.stringify(body)),
  }
}

describe('NAVER member saved-place collector', () => {
  it.each(['current', 'legacy'] as const)(
    'replays the reviewed sanitized %s parser fixture',
    async (variant) => {
      const fixture = JSON.parse(await readFile(
        new URL(`./fixtures/naver-saved-place-${variant}.json`, import.meta.url),
        'utf8',
      )) as Readonly<{ folderPage: unknown; bookmarkPage: unknown }>
      const collector = new NaverSavedPlaceCollector({
        apiBaseUrl: 'https://pages.map.naver.com/save-pages/api/maps-bookmark/v3/',
        folderPageSize: 20,
        bookmarkPageSize: 100,
        maximumLists: 10,
        maximumBookmarks: 100,
        maximumResponseBytes: 1_048_576,
        delayMilliseconds: 0,
      })

      const result = await collector.collectAll({
        client: {
          get: async ({ url }) => json(
            url.searchParams.get('start') === '0'
              ? (url.pathname.endsWith('/folders') ? fixture.folderPage : fixture.bookmarkPage)
              : (url.pathname.endsWith('/folders') ? { folders: [] } : { bookmarks: [] }),
          ),
        },
        signal: AbortSignal.timeout(1_000),
      })

      expect(result).toEqual({
        lists: [{
          listId: 'list-fixture-1',
          name: '검증 목록',
          bookmarks: [{
            bookmarkId: 'bookmark-fixture-1',
            providerPlaceId: 'place-fixture-1',
            name: '검증 장소',
            longitude: 126.978,
            latitude: 37.5665,
            address: '대한민국 서울특별시',
            categoryLabel: '공공기관',
          }],
        }],
        summary: { listCount: 1, bookmarkCount: 1, requestCount: variant === 'legacy' ? 4 : 2 },
      })
    },
  )

  it('paginates every folder and bookmark page without dropping personal source fields', async () => {
    const get = vi.fn(async ({ url }: { url: URL }) => {
      const start = Number(url.searchParams.get('start'))
      if (url.pathname.endsWith('/folders')) {
        return json({
          folderList: start === 0
            ? [{ shareID: 'list-a', name: '식당' }, { shareID: 'list-b', name: '여행' }]
            : [{ shareID: 'list-c', name: '카페' }],
          totalCount: 3,
        })
      }
      const listId = url.pathname.split('/').at(-2)
      if (listId === 'list-a' && start === 0) return json({
        bookmarks: [{
          bookmarkId: 101,
          sid: 'place-101',
          name: '장소 A',
          displayName: '별칭 A',
          px: 126.9,
          py: 37.5,
          type: 'place',
          creationTime: 1_700_000_000_000,
          lastUpdateTime: 1_700_000_100_000,
          useTime: 1_700_000_200_000,
          address: '주소 A',
          memo: '개인 메모 A',
          comment: '개인 댓글 A',
          url: 'https://example.invalid/a',
          mcid: 'DINING',
          mcidName: '음식점',
          rcode: 'region-a',
          cidPath: ['category-a'],
          available: true,
          isIndoor: false,
        }, {
          bookmarkId: '102',
          name: '장소 B',
        }],
        count: 3,
      })
      if (listId === 'list-a') return json({
        bookmarkList: [{ bookmarkId: 103, sid: 203, name: '장소 C' }],
        totalCount: 3,
      })
      return json({ bookmarkList: [], totalCount: 0 })
    })
    const collector = new NaverSavedPlaceCollector({
      apiBaseUrl: 'https://pages.map.naver.com/save-pages/api/maps-bookmark/v3/',
      folderPageSize: 2,
      bookmarkPageSize: 2,
      maximumLists: 10,
      maximumBookmarks: 20,
      maximumResponseBytes: 1_048_576,
      delayMilliseconds: 0,
    })

    const result = await collector.collectAll({
      client: { get },
      signal: AbortSignal.timeout(1_000),
    })

    expect(result.summary).toEqual({ listCount: 3, bookmarkCount: 3, requestCount: 6 })
    expect(result.lists[0]).toEqual({
      listId: 'list-a',
      name: '식당',
      bookmarks: [expect.objectContaining({
        bookmarkId: '101',
        providerPlaceId: 'place-101',
        name: '장소 A',
        displayName: '별칭 A',
        longitude: 126.9,
        latitude: 37.5,
        memo: '개인 메모 A',
        comment: '개인 댓글 A',
        categoryCode: 'DINING',
        categoryLabel: '음식점',
        categoryPath: ['category-a'],
        available: true,
      }), expect.objectContaining({ bookmarkId: '102', name: '장소 B' }),
      expect.objectContaining({ bookmarkId: '103', providerPlaceId: '203' })],
    })
    expect(get).toHaveBeenCalledWith(expect.objectContaining({
      url: expect.objectContaining({ origin: 'https://pages.map.naver.com' }),
      maximumBytes: 1_048_576,
    }))
  })

  it.each([302, 401, 403, 405])('classifies HTTP %i as a user-action boundary', async (status) => {
    const base = {
      apiBaseUrl: 'https://pages.map.naver.com/save-pages/api/maps-bookmark/v3/',
      folderPageSize: 20,
      bookmarkPageSize: 100,
      maximumLists: 1,
      maximumBookmarks: 10,
      maximumResponseBytes: 1_048_576,
      delayMilliseconds: 0,
    }
    await expect(new NaverSavedPlaceCollector(base).collectAll({
      client: { get: async () => ({
        status,
        contentType: 'text/html',
        body: new TextEncoder().encode('<html>login</html>'),
      }) },
      signal: AbortSignal.timeout(1_000),
    })).rejects.toThrow('NAVER saved-place collection requires user action')
  })

  it('fails closed on schema drift and collection caps', async () => {
    const base = {
      apiBaseUrl: 'https://pages.map.naver.com/save-pages/api/maps-bookmark/v3/',
      folderPageSize: 20,
      bookmarkPageSize: 100,
      maximumLists: 1,
      maximumBookmarks: 10,
      maximumResponseBytes: 1_048_576,
      delayMilliseconds: 0,
    }

    await expect(new NaverSavedPlaceCollector(base).collectAll({
      client: { get: async () => json({ unknown: true }) },
      signal: AbortSignal.timeout(1_000),
    })).rejects.toThrow('NAVER saved-place response schema changed')

    await expect(new NaverSavedPlaceCollector(base).collectAll({
      client: { get: async () => json({
        folderList: [
          { shareID: 'list-a', name: 'A' },
          { shareID: 'list-b', name: 'B' },
        ],
      }) },
      signal: AbortSignal.timeout(1_000),
    })).rejects.toThrow('NAVER saved-place collection exceeded configured limits')
  })
})

describe('account completeness', () => {
  const collect = (reply: (id: string, start: number) => unknown) => new NaverSavedPlaceCollector({
    apiBaseUrl: 'https://pages.map.naver.com/save-pages/api/maps-bookmark/v3/',
    folderPageSize: 20, bookmarkPageSize: 100, maximumLists: 400, maximumBookmarks: 50000,
    maximumResponseBytes: 1048576, delayMilliseconds: 0,
  }).collectAll({ signal: AbortSignal.timeout(2000), client: { get: async ({ url }) =>
    json(reply(url.pathname.endsWith('folders') ? 'folders' : url.pathname.split('/').at(-2)!,
      Number(url.searchParams.get('start')))) } })
  const folders = { folderList: [{ shareId: 'private', name: '비공개' }], totalCount: 1 }
  const item = { bookmarkId: '1', name: '장소' }
  it('requests the whole supported page and accepts a smaller response from Naver', async () => {
    const starts: number[] = []
    const result = await createNaverSavedPlaceCollector().collectAll({
      signal: AbortSignal.timeout(5000), client: { get: async ({ url }) => {
        if (url.pathname.endsWith('folders')) return json(folders)
        const start = Number(url.searchParams.get('start'))
        starts.push(start)
        const length = Math.min(start === 0 ? 200 : 500, 700 - start, Number(url.searchParams.get('limit')))
        return json({ totalCount: 700, bookmarks: Array.from({ length }, (_, i) => ({ ...item, bookmarkId: start + i })) })
      } },
    })
    expect(starts).toEqual([0, 200])
    expect(result.summary.bookmarkCount).toBe(700)
  })

  it('requires an empty page when count describes the page rather than the total', async () => {
    const result = await collect((id, start) => id === 'folders'
      ? { folders: start === 0 ? folders.folderList : [], count: start === 0 ? 1 : 0 }
      : { bookmarks: start < 2 ? [{ ...item, bookmarkId: start }] : [], count: start < 2 ? 1 : 0 })
    expect(result.summary).toMatchObject({ listCount: 1, bookmarkCount: 2, requestCount: 5 })
  })
  it('does not stop at short folder or bookmark pages', async () => {
    const result = await collect((id, start) => id === 'folders'
      ? { folderList: [{ shareId: 'id' + start, name: '비공개' }], totalCount: 2 }
      : { shareId: id, totalCount: 230, bookmarks: Array.from({ length: Math.min(70, 230 - start) },
          (_, i) => ({ ...item, bookmarkId: i + start })) })
    expect(result.lists.map(l => [l.listId, l.bookmarks.length])).toEqual([['id0', 230], ['id1', 230]])
  })
  it.each([
    { totalCount: 1, bookmarks: [] }, { totalCount: 2, bookmarks: [item] },
    { totalCount: 1, shareId: 'other', bookmarks: [item] },
    { totalCount: 1, shareID: 'other', bookmarks: [item] },
    { totalCount: 1, folder: { shareId: 'other' }, bookmarks: [item] },
    { totalCount: 1, folder: { bookmarkCount: 230 }, bookmarks: [item] },
  ])('rejects incomplete, repeating or mismatched pages', async page => {
    await expect(collect(id => id === 'folders' ? folders : page)).rejects.toThrow()
  })
})
