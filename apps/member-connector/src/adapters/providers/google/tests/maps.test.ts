import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { submitLists } from '../../../../application/personal-import.js'
import { localBrowserEndpoint } from '../../../browser/test-chrome.js'
import { collectMaps, type SavedMapsPage } from '../maps-capture.js'
import { isListResponse, mapsList } from '../maps-list.js'
import { isMapsPage, readCard } from '../maps-page.js'

const card = { name: '서울', count: 1 }
function row(id = '-1') {
  const item: unknown[] = []
  item[1] = [null, null, '', null, '', [null, null, 37.5, 127], ['2', id]]
  item[2] = '가게'
  item[3] = '원문\n개인 메모'
  item[8] = [[1], ['2', id]]
  item[12] = ['ko', 'unrelated-avatar', 'private-author']
  return item
}
function body(rows: unknown[] = [row()], token = 'secret-token', title = card.name, count = rows.length, kind = 1) {
  const list: unknown[] = []
  list[0] = [token, kind]
  list[4] = title
  list[8] = rows
  list[12] = count
  return new TextEncoder().encode(")]}'\n" + JSON.stringify([list]))
}

it('retains full unsigned CID precision, the displayed name and the note without the raw Google response', () => {
  const list = mapsList(card, body())
  expect(list.bookmarks).toEqual([{ name: '가게', mapsUrl: 'https://maps.google.com/?cid=18446744073709551615',
    location: { latitude: 37.5, longitude: 127 }, note: '원문\n개인 메모' }])
  expect(JSON.stringify(list)).not.toMatch(/private-author|avatar|secret-token/)
  expect(mapsList(card, body()).listId).toBe(list.listId)
  expect(mapsList({ name: '제주', count: 1 }, body([row()], 'secret-token', '제주')).listId).toBe(list.listId)
  expect(mapsList({ name: '가고 싶은 장소', count: 0 }, body([], '', 'Want to go', 0, 3)).name).toBe('가고 싶은 장소')
  expect(mapsList({ name: '즐겨찾기', count: 1 }, body([row()], 'token', 'Favorite places', 1, 2)).name).toBe('즐겨찾기')
})

it('aborts on a wrong list, missing row, malformed identity, excess count, bad body or mismatched CID', () => {
  const mismatch = row()
  mismatch[8] = [[1], ['2', '42']]
  for (const bytes of [body([], 's', '서울', 1), body([row()], 's', '다른 목록'), body([row()], ''),
    body([row('18446744073709551616')]), body([mismatch]), body([row()], 's', '서울', 2),
    new TextEncoder().encode('<html>expired</html>')]) {
    expect(() => mapsList(card, bytes)).toThrow('Google Maps list verification failed')
  }
})

it('reads all 143 rows and a verified empty starred list in order before submitting anything', async () => {
  const cards = [{ name: '서울', count: 143 }, { name: '별표 표시된 장소', count: 0 }]
  const page: SavedMapsPage = { cards: async () => cards,
    open: async c => c.count ? body(Array.from({ length: c.count }, (_, i) => row(String(i + 1)))) : 'empty-starred',
    back: vi.fn(async () => {}) }
  const input = await collectMaps(page, 2, new AbortController().signal)
  expect(input).toMatchObject({ source: 'maps-browser', providerKey: 'google' })
  expect(input.lists.map(l => l.bookmarks.length)).toEqual([143, 0])
  expect(page.back).toHaveBeenCalledTimes(2)
  const send = vi.fn(async () => ({
    schemaVersion: 'personal-import-result.v1', status: 'applied', snapshots: [{
      snapshotId: randomUUID(), snapshotVersion: 'test', lists: [{
        sourceListId: input.lists[0]!.listId, name: '서울', itemCount: 143,
      }],
    }],
  }))
  await expect(submitLists(input, send, vi.fn(), vi.fn())).rejects.toThrow('Incomplete member capture')
  expect(send).toHaveBeenCalledTimes(1)
})

it('stops before consent when the session changes, counts drift, a response repeats, or the member cancels', async () => {
  const controller = new AbortController()
  const page: SavedMapsPage = { cards: async () => [card],
    open: async c => body([row()], 'same-id', c.name), back: async () => {} }
  const read = (overrides: Partial<SavedMapsPage>, count = 1) => collectMaps({ ...page, ...overrides }, count, controller.signal)
  await expect(read({}, 2)).rejects.toThrow()
  await expect(read({ cards: async () => [card, { ...card, name: '부산' }] }, 2)).rejects.toThrow()
  await expect(read({ open: async () => 'empty-starred' })).rejects.toThrow()
  let reads = 0
  await expect(read({ cards: async () => [{ ...card, count: ++reads }] })).rejects.toThrow()
  await expect(read({ open: async () => { controller.abort(); return body() } })).rejects.toThrow()
})

it('limits browser inputs to the local permission endpoint and the observed Maps surface', () => {
  expect(localBrowserEndpoint('4321\r\n/devtools/browser/abcd-1234\r\n')).toBe('ws://127.0.0.1:4321/devtools/browser/abcd-1234')
  for (const value of ['ws://remote', '99999\n/devtools/browser', '4321\n/devtools/browser/../x', '4321\n/devtools/browser/hi?user=x']) {
    expect(() => localBrowserEndpoint(value)).toThrow()
  }
  const list = 'https://www.google.com/maps/preview/entitylist/getlist?opaque=secret'
  expect(isListResponse(list)).toBe(true)
  expect(isListResponse(list.replace('getlist', 'edit'))).toBe(false)
  expect(isListResponse(list.replace('google.com', 'google.com.example.org'))).toBe(false)
  expect(isMapsPage('https://accounts.google.com/')).toBe(false)
  expect(isMapsPage('https://www.google.com/maps/@0')).toBe(true)
  expect(readCard('서울\n비공개·1개 장소')).toEqual(card)
  expect(readCard('도쿄 공유됨 · 1,221개 장소')).toEqual({ name: '도쿄', count: 1221 })
  expect(() => readCard('서울 공개범위 변경')).toThrow()
})
