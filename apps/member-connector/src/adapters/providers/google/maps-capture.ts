import { randomUUID } from 'node:crypto'
import { maximumImportListItems, personalImportV1Schema, type GoogleListV1 } from '@place/contracts/transfers'
import { invalid, mapsList, type MapsCard } from './maps-list.js'

export interface SavedMapsPage {
  cards(): Promise<MapsCard[]>
  open(card: MapsCard): Promise<Uint8Array | 'empty-starred'>
  back(): Promise<void>
}

export async function collectMaps(page: SavedMapsPage, expected: number, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!Number.isInteger(expected) || expected < 1 || expected > 400) invalid()
  const cards = await page.cards()
  if (cards.length !== expected || new Set(cards.map(c => c.name)).size !== expected ||
    cards.some(c => !c.name.trim() || !Number.isSafeInteger(c.count) || c.count < 0 || c.count > maximumImportListItems) ||
    cards.reduce((total, card) => total + card.count, 0) > 50_000) invalid()

  const lists: GoogleListV1[] = []
  const ids = new Set<string>()
  for (const card of cards) {
    signal.throwIfAborted()
    const result = await page.open(card)
    signal.throwIfAborted()
    let list: GoogleListV1
    if (result === 'empty-starred') {
      if (card.count !== 0 || !isStarred(card.name)) invalid()
      list = { listId: 'maps-empty-starred', name: card.name, bookmarks: [] }
    } else {
      list = mapsList(card, result)
    }
    if (ids.has(list.listId)) invalid()
    ids.add(list.listId)
    lists.push(list)
    await page.back()
  }
  const after = await page.cards()
  const counts = new Map(after.map(c => [c.name, c.count]))
  signal.throwIfAborted()
  if (after.length !== cards.length || cards.some(c => counts.get(c.name) !== c.count)) invalid()
  return personalImportV1Schema.parse({
    schemaVersion: 'personal-import.v1', providerKey: 'google', source: 'maps-browser', commandId: randomUUID(), lists,
  })
}

export function isStarred(name: string) {
  return name === '별표 표시된 장소'
}
