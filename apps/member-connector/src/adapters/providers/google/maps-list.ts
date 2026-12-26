import { createHash } from 'node:crypto'
import { googleListV1Schema, maximumImportListItems, type GoogleListV1 } from '@place/contracts/transfers'

export type MapsCard = Readonly<{ name: string; count: number }>
export const mapsError = 'Google Maps list verification failed'
export function invalid(): never { throw new Error(mapsError) }

const builtinTitles = new Map([
  [2, ['즐겨찾기', 'Favorite places', 'Favorites']],
  [3, ['가고 싶은 장소', 'Want to go']],
  [5, ['여행 계획', 'Travel plans']],
])

function cid(pair: unknown) {
  if (!Array.isArray(pair) || pair.length !== 2 || pair.some(n => typeof n !== 'string' || !/^-?\d{1,20}$/.test(n))) invalid()
  const value = BigInt(pair[1])
  if (!value || value < -(1n << 63n) || value >= 1n << 64n) invalid()
  return BigInt.asUintN(64, value).toString()
}

function bookmark(row: unknown): GoogleListV1['bookmarks'][number] {
  if (!Array.isArray(row) || !Array.isArray(row[1]) || typeof row[2] !== 'string' ||
    (row[3] != null && typeof row[3] !== 'string')) invalid()
  const point = row[1][5]
  if (point != null && (!Array.isArray(point) || typeof point[2] !== 'number' || typeof point[3] !== 'number')) invalid()
  const location = point && { latitude: point[2], longitude: point[3] }
  const pair = row[1][6]
  const copy = row[8]?.[1]
  if (pair == null && copy == null && (!location || (!location.latitude && !location.longitude))) invalid()
  if (pair != null && copy != null && cid(pair) !== cid(copy)) invalid()
  return {
    name: row[2],
    ...(row[3]?.trim() ? { note: row[3] } : {}),
    ...(location ? { location } : {}),
    ...(pair != null || copy != null ? { mapsUrl: 'https://maps.google.com/?cid=' + cid(pair ?? copy) } : {}),
  }
}

// Only parse the response generated when opening this card. No session headers or share tokens leave the PC.
export function mapsList(card: MapsCard, bytes: Uint8Array): GoogleListV1 {
  try {
    if (bytes.length > 16 * 1024 * 1024) invalid()
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const root: unknown = JSON.parse(text.replace(/^\)\]\}'\r?\n/u, ''))
    const list: unknown = Array.isArray(root) ? root[0] : null
    if (!Array.isArray(list) || !Array.isArray(list[0]) || typeof list[4] !== 'string') invalid()
    const [token, kind] = list[0]
    const localized = builtinTitles.get(kind)
    if (card.name !== list[4] && !(localized?.includes(card.name) && localized.includes(list[4]))) invalid()
    const rows = list[8] ?? []
    if (!Array.isArray(rows) || rows.length !== card.count || list[12] !== card.count ||
        card.count > maximumImportListItems) invalid()
    const hasToken = typeof token === 'string' && token.length <= 512 && !!token.trim()
    if (!hasToken && (rows.length || !localized?.includes(card.name) || (token != null && token !== ''))) invalid()
    const listId = hasToken
      ? 'maps-' + createHash('sha256').update(token).digest('hex')
      : 'maps-empty-' + kind
    return googleListV1Schema.parse({ listId, name: card.name, bookmarks: rows.map(bookmark) })
  } catch { return invalid() }
}

export function isListResponse(value: string) {
  const url = URL.parse(value)
  return !!url && url.origin === 'https://www.google.com' && !url.username && !url.password &&
    url.pathname === '/maps/preview/entitylist/getlist'
}
