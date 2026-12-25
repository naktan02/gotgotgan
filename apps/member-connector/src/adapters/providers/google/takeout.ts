import { googleListV1Schema, isGoogleMapsUrl, maximumImportListItems, type GoogleListV1 } from '@place/contracts/transfers'
import { z } from 'zod'

type Bookmark = GoogleListV1['bookmarks'][number]
function invalid(): never { throw new Error('Unsupported Google Takeout file or row') }

// Quoted newlines belong to the field. Never silently discard an incomplete row.
function* csvRows(source: string) {
  let row: string[] = []
  let start = 0
  while (start <= source.length) {
    let i = start
    if (source[i] === '"') {
      i++
      while (true) {
        i = source.indexOf('"', i)
        if (i < 0) invalid()
        if (source[i + 1] !== '"') break
        i += 2
      }
      row.push(source.slice(start + 1, i++).replaceAll('""', '"'))
    } else {
      while (i < source.length && ![',', '\n', '\r'].includes(source[i]!)) {
        if (source[i] === '"') invalid()
        i++
      }
      row.push(source.slice(start, i))
    }
    if (row.length > 64) invalid()
    if (source[i] !== ',') {
      if (i < source.length && source[i] !== '\r' && source[i] !== '\n') invalid()
      if (row.some(field => field.trim())) yield row
      row = []
      if (source[i] === '\r' && source[i + 1] === '\n') i++
    }
    start = i + 1
  }
}

function saved(source: string) {
  const rows = csvRows(source)
  let header: string[] | undefined = rows.next().value ?? undefined
  if (header?.length === 1) header = rows.next().value ?? undefined
  if (!header) invalid()
  const fields = header.map(field => field.trim().toLowerCase())
  const find = (...labels: string[]) => fields.findIndex(field => labels.includes(field))
  const name = find('title', 'name', '제목', '이름', '장소 이름')
  const url = find('url', 'google maps url', '링크')
  const note = find('note', 'notes', '메모', '노트')
  const comment = find('comment', 'comments', '댓글', '의견')
  if (name < 0 || url < 0 || new Set(fields).size !== fields.length) invalid()
  const bookmarks: Bookmark[] = []
  let skippedNonMapLinks = 0
  for (const row of rows) {
    if (row.length !== fields.length || bookmarks.length + skippedNonMapLinks >= maximumImportListItems) invalid()
    const mapsUrl = row[url]!.trim()
    const target = URL.parse(mapsUrl)
    if (!target || !['https:', 'http:'].includes(target.protocol)) invalid()
    if (!isGoogleMapsUrl(target)) {
      skippedNonMapLinks++
      continue
    }
    bookmarks.push({
      name: row[name]!, mapsUrl,
      ...(row[note]?.trim() ? { note: row[note] } : {}),
      ...(row[comment]?.trim() ? { comment: row[comment] } : {}),
    })
  }
  return { bookmarks, skippedNonMapLinks }
}

const geojson = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(z.object({
    type: z.literal('Feature'),
    geometry: z.object({ type: z.literal('Point'), coordinates: z.tuple([z.number(), z.number()]) }).nullable(),
    properties: z.object({
      Title: z.string().optional(), 'Google Maps URL': z.string().optional(),
      Note: z.string().optional(), Comment: z.string().optional(),
      Location: z.object({
        'Business Name': z.string().optional(), Name: z.string().optional(), Address: z.string().optional(),
      }).optional(),
    }),
  })).max(maximumImportListItems),
})

function starred(source: string): Bookmark[] {
  return geojson.parse(JSON.parse(source)).features.map(({ properties: p, geometry }) => {
    const [longitude, latitude] = geometry?.coordinates ?? [0, 0]
    const name = p.Title || p.Location?.['Business Name'] || p.Location?.Name || p.Location?.Address
    const mapsUrl = p['Google Maps URL']
    if (!name || (!mapsUrl && !longitude && !latitude)) invalid()
    return {
      name, ...(mapsUrl ? { mapsUrl } : {}),
      ...(p.Note?.trim() ? { note: p.Note } : {}),
      ...(p.Comment?.trim() ? { comment: p.Comment } : {}),
      ...(p.Location?.Address ? { address: p.Location.Address } : {}),
      ...(longitude || latitude ? { location: { longitude, latitude } } : {}),
    }
  })
}

export function takeoutList(filename: string, content: string): { list: GoogleListV1; skippedNonMapLinks: number } {
  const source = content.replace(/^\uFEFF/u, '')
  const name = filename.replace(/\.(csv|geojson|json)$/i, '').normalize('NFC')
  const { bookmarks, skippedNonMapLinks } = /\.csv$/i.test(filename) ? saved(source)
    : /\.(geojson|json)$/i.test(filename) ? { bookmarks: starred(source), skippedNonMapLinks: 0 } : invalid()
  return { list: googleListV1Schema.parse({ listId: name, name, bookmarks }), skippedNonMapLinks }
}
