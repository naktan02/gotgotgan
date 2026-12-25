import type { GoogleListV1 } from '@place/contracts/transfers'

import { transferFingerprint } from './identity.js'

const placeId = /^[A-Za-z0-9_-]{1,512}$/
const cid = /^[0-9]{1,21}$/
const shortlistBase = 'https://www.google.com/maps/@?api=1&map_action=shortlist&place_ids='

// Treat a URL as untrusted text. Never resolve a redirect or fetch it on behalf of a member.
function mapsUrl(value: string) {
  let url: URL
  try { url = new URL(value) } catch { return }
  if (url.username || url.password || url.port || !['https:', 'http:'].includes(url.protocol)) return
  const short = url.hostname === 'maps.app.goo.gl' && /^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)
  const maps = /^(www\.)?google\.(com|co\.kr)$/.test(url.hostname) && /^\/maps(?:\/|$)/.test(url.pathname)
  const legacy = /^maps\.google\.(com|co\.kr)$/.test(url.hostname) && /^\/(?:maps(?:\/|$)|$)/.test(url.pathname)
  if (!(short || maps || legacy)) return
  url.protocol = 'https:'
  url.hash = ''
  for (const key of [...url.searchParams.keys()]) {
    if (!['q', 'query', 'query_place_id', 'cid', 'place_id', 'api', 'ftid', 'data'].includes(key)) url.searchParams.delete(key)
  }
  return url
}

export function googleReference(item: GoogleListV1['bookmarks'][number]): string | undefined {
  if (!item.mapsUrl) {
    const p = item.location
    return p && (p.longitude || p.latitude) ? `geo:${p.latitude},${p.longitude}` : undefined
  }
  const url = mapsUrl(item.mapsUrl)
  if (!url) return
  const params = url.searchParams
  const id = params.get('query_place_id') ?? params.get('place_id') ?? params.get('q')?.match(/^place_id:(.+)$/)?.[1]
  if (id !== undefined) return placeId.test(id) ? id : undefined
  const number = params.get('cid')
  if (number !== null) return cid.test(number) ? 'cid:' + number : undefined
  if (['/', '/maps', '/maps/'].includes(url.pathname) && !url.search) return
  return url.href.length <= 508 ? 'url:' + url.href : 'link-hash:' + transferFingerprint(url.href)
}

function field(raw: string) {
  const value = /^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(raw) ? "'" + raw : raw
  return '"' + value.replaceAll('"', '""') + '"'
}

function destination(ref: string, name: string) {
  if (placeId.test(ref)) return shortlistBase + ref
  if (ref.startsWith('cid:') && cid.test(ref.slice(4))) return 'https://maps.google.com/?cid=' + ref.slice(4)
  if (ref.startsWith('url:')) return mapsUrl(ref.slice(4))?.href
  const geo = /^geo:(-?\d+(\.\d+)?),(-?\d+(\.\d+)?)$/.test(ref) ? ref.slice(4) : undefined
  const query = geo ?? name
  return query ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query) : undefined
}

export type ExportRow = { id: string; name: string | null; reference: string | null }

export function googleExport(rows: ExportRow[], includeNames: boolean) {
  const needsReview: string[] = []
  const shortlists: { count: number; url: string }[] = []
  const files: { rows: number; csv: string }[] = []
  const ids = new Set<string>()
  let group: string[] = []
  const flush = () => {
    if (group.length) shortlists.push({ count: group.length, url: shortlistBase + group.join(',') })
    group = []
  }
  for (const [index, row] of rows.entries()) {
    const ref = row.reference ?? ''
    const name = includeNames ? row.name ?? '' : ''
    const link = destination(ref, name)
    if (placeId.test(ref) && !ids.has(ref)) {
      if (group.length === 20 || (shortlistBase + [...group, ref].join(',')).length > 2048) flush()
      group.push(ref)
      ids.add(ref)
    } else if (!placeId.test(ref)) needsReview.push(row.id)
    if (!files.length || files.at(-1)!.rows >= 2000) files.push({ rows: 0, csv: '\uFEFFRow,Name,Google Maps URL\r\n' })
    const file = files.at(-1)!
    file.csv += String(index + 1) + ',' + field(name) + ',' + field(link ?? '') + '\r\n'
    file.rows++
  }
  flush()
  return { schemaVersion: 'google-export-result.v1', total: rows.length, shortlists, files, needsReview }
}
