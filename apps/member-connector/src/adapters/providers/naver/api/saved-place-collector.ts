import { z } from 'zod'

import type { AuthenticatedJsonClient } from '../../../../application/ports/authenticated-json-client.js'

const identifierSchema = z.union([
  z.string().min(1).max(512),
  z.number().int().safe(),
]).transform(String)
const optionalTextSchema = z.string().max(100_000).nullable().optional()
const optionalTimestampSchema = z.number().int().nonnegative().safe().nullable().optional()

const count = z.number().int().nonnegative().safe().optional()
const folderInfo = z.object({
  shareId: identifierSchema.optional(), shareID: identifierSchema.optional(), bookmarkCount: count,
})
const folderSchema = folderInfo.extend({ name: z.string().min(1).max(1000) }).transform(value => {
  if (value.shareID && value.shareId && value.shareID !== value.shareId) changed()
  return { listId: value.shareId ?? value.shareID ?? '', name: value.name, bookmarkCount: value.bookmarkCount }
}).refine(value => /^[A-Za-z0-9_-]{1,512}$/.test(value.listId))

const folderPageSchema = z.object({
  folders: z.array(folderSchema).optional(), folderList: z.array(folderSchema).optional(),
  count, totalCount: count,
}).refine(page => (page.folders === undefined) !== (page.folderList === undefined))
  .transform(page => ({ ...page, folderList: page.folders ?? page.folderList! }))

export function isNaverSavedFolderResponse(body: Uint8Array): boolean {
  try {
    return folderPageSchema.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))).success
  } catch { return false }
}

const bookmarkSchema = z.object({
  bookmarkId: identifierSchema,
  sid: identifierSchema.nullable().optional(),
  name: z.string().min(1).max(1_000),
  displayName: optionalTextSchema,
  px: z.number().finite().min(-180).max(180).nullable().optional(),
  py: z.number().finite().min(-90).max(90).nullable().optional(),
  type: optionalTextSchema,
  useTime: optionalTimestampSchema,
  lastUpdateTime: optionalTimestampSchema,
  creationTime: optionalTimestampSchema,
  address: optionalTextSchema,
  memo: optionalTextSchema,
  comment: optionalTextSchema,
  url: optionalTextSchema,
  mcid: optionalTextSchema,
  mcidName: optionalTextSchema,
  rcode: optionalTextSchema,
  cidPath: z.array(identifierSchema).max(200).nullable().optional(),
  available: z.boolean().nullable().optional(),
  isIndoor: z.boolean().nullable().optional(),
}).passthrough()

const bookmarkPageSchema = z.object({
  folder: folderInfo.optional(),
  shareId: identifierSchema.optional(),
  shareID: identifierSchema.optional(),
  bookmarkList: z.array(bookmarkSchema).optional(),
  bookmarks: z.array(bookmarkSchema).optional(),
  count: z.number().int().nonnegative().safe().optional(),
  totalCount: z.number().int().nonnegative().safe().optional(),
}).passthrough().refine(
  (value) => (value.bookmarkList !== undefined) !== (value.bookmarks !== undefined),
  { message: 'A bookmark collection is required.' },
)

export type NaverCollectedBookmark = Readonly<{
  bookmarkId: string
  providerPlaceId?: string
  name: string
  displayName?: string
  longitude?: number
  latitude?: number
  type?: string
  usedAtEpochMilliseconds?: number
  updatedAtEpochMilliseconds?: number
  createdAtEpochMilliseconds?: number
  address?: string
  memo?: string
  comment?: string
  url?: string
  categoryCode?: string
  categoryLabel?: string
  regionCode?: string
  categoryPath?: readonly string[]
  available?: boolean
  indoor?: boolean
}>

export type NaverCollectedList = Readonly<{
  listId: string
  name: string
  bookmarks: readonly NaverCollectedBookmark[]
}>

export type NaverSavedPlaceCollection = Readonly<{
  lists: readonly NaverCollectedList[]
  summary: Readonly<{
    listCount: number
    bookmarkCount: number
    requestCount: number
  }>
}>

type CollectorConfiguration = Readonly<{
  apiBaseUrl: string
  folderPageSize: number
  bookmarkPageSize: number
  maximumLists: number
  maximumBookmarks: number
  maximumResponseBytes: number
  delayMilliseconds: number
}>

function collectionError(message: string): Error {
  return new Error(message)
}

function decodedJson(response: Readonly<{
  status: number
  contentType: string
  body: Uint8Array
}>): unknown {
  if (new Set([0, 301, 302, 303, 307, 308, 401, 403, 405]).has(response.status)) {
    throw collectionError('NAVER saved-place collection requires user action')
  }
  if (response.status === 429) {
    throw collectionError('NAVER saved-place collection is temporarily unavailable')
  }
  if (
    response.status < 200 || response.status >= 300 ||
    !response.contentType.toLowerCase().includes('json')
  ) throw collectionError('NAVER saved-place response schema changed')
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.body)) as unknown
  } catch {
    throw collectionError('NAVER saved-place response schema changed')
  }
}

function present<T>(value: T | null | undefined): value is T {
  return value !== undefined && value !== null
}

function collectedBookmark(value: z.infer<typeof bookmarkSchema>): NaverCollectedBookmark {
  return {
    bookmarkId: value.bookmarkId,
    ...(present(value.sid) ? { providerPlaceId: value.sid } : {}),
    name: value.name,
    ...(present(value.displayName) ? { displayName: value.displayName } : {}),
    ...(present(value.px) ? { longitude: value.px } : {}),
    ...(present(value.py) ? { latitude: value.py } : {}),
    ...(present(value.type) ? { type: value.type } : {}),
    ...(present(value.useTime) ? { usedAtEpochMilliseconds: value.useTime } : {}),
    ...(present(value.lastUpdateTime) ? { updatedAtEpochMilliseconds: value.lastUpdateTime } : {}),
    ...(present(value.creationTime) ? { createdAtEpochMilliseconds: value.creationTime } : {}),
    ...(present(value.address) ? { address: value.address } : {}),
    ...(present(value.memo) ? { memo: value.memo } : {}),
    ...(present(value.comment) ? { comment: value.comment } : {}),
    ...(present(value.url) ? { url: value.url } : {}),
    ...(present(value.mcid) ? { categoryCode: value.mcid } : {}),
    ...(present(value.mcidName) ? { categoryLabel: value.mcidName } : {}),
    ...(present(value.rcode) ? { regionCode: value.rcode } : {}),
    ...(present(value.cidPath) ? { categoryPath: value.cidPath } : {}),
    ...(present(value.available) ? { available: value.available } : {}),
    ...(present(value.isIndoor) ? { indoor: value.isIndoor } : {}),
  }
}

function wait(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (milliseconds === 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    const timer = setTimeout(done, milliseconds)
    function done() {
      signal.removeEventListener('abort', aborted)
      resolve()
    }
    function aborted() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', aborted, { once: true })
  })
}

function changed(): never {
  throw collectionError('NAVER saved-place response schema changed')
}

function pageEnd(known: number | undefined, reported: number | undefined, start: number, length: number) {
  if (known !== undefined && reported !== undefined && known !== reported) changed()
  const total = known ?? reported
  const next = start + length
  if (total !== undefined && (next > total || (length === 0 && next !== total))) changed()
  return { next, total, done: total === undefined ? length === 0 : next === total }
}

export class NaverSavedPlaceCollector {
  private readonly apiBaseUrl: URL

  constructor(private readonly configuration: CollectorConfiguration) {
    this.apiBaseUrl = new URL(configuration.apiBaseUrl)
  }

  async collectAll(input: Readonly<{
    client: AuthenticatedJsonClient
    signal: AbortSignal
  }>): Promise<NaverSavedPlaceCollection> {
    let requestCount = 0
    const request = async (url: URL): Promise<unknown> => {
      if (input.signal.aborted) throw input.signal.reason
      if (requestCount > 0) await wait(this.configuration.delayMilliseconds, input.signal)
      requestCount += 1
      if (requestCount > 2 * this.configuration.maximumLists + this.configuration.maximumBookmarks + 2) {
        throw collectionError('NAVER saved-place collection exceeded configured limits')
      }
      return decodedJson(await input.client.get({
        url,
        maximumBytes: this.configuration.maximumResponseBytes,
        signal: input.signal,
      }))
    }

    const folders: Array<z.infer<typeof folderSchema>> = []
    const seenLists = new Set<string>()
    let folderStart = 0
    let folderTotal: number | undefined
    while (true) {
      const url = new URL('folders', this.apiBaseUrl)
      url.search = new URLSearchParams({
        start: String(folderStart),
        limit: String(this.configuration.folderPageSize),
        sort: 'lastUseTime',
        folderType: 'all',
      }).toString()
      const parsed = folderPageSchema.safeParse(await request(url))
      if (!parsed.success) throw collectionError('NAVER saved-place response schema changed')
      for (const folder of parsed.data.folderList) {
        if (seenLists.has(folder.listId)) changed()
        seenLists.add(folder.listId)
        folders.push(folder)
        if (folders.length > this.configuration.maximumLists) {
          throw collectionError('NAVER saved-place collection exceeded configured limits')
        }
      }
      const length = parsed.data.folderList.length
      const total = parsed.data.totalCount ?? (parsed.data.count === length ? undefined : parsed.data.count)
      const page = pageEnd(folderTotal, total, folderStart, length)
      folderStart = page.next
      folderTotal = page.total
      if (page.done) break
    }

    const lists: NaverCollectedList[] = []
    let bookmarkCount = 0
    let cursor = 0
    let failed = false
    const read = async (folder: typeof folders[number]): Promise<NaverCollectedList> => {
      let total = folder.bookmarkCount
      const bookmarks: NaverCollectedBookmark[] = []
      const seenBookmarks = new Set<string>()
      let bookmarkStart = 0
      while (true) {
        const url = new URL(
          `shares/${encodeURIComponent(folder.listId)}/bookmarks`,
          this.apiBaseUrl,
        )
        url.search = new URLSearchParams({
          start: String(bookmarkStart),
          limit: String(this.configuration.bookmarkPageSize),
          sort: 'lastUseTime',
        }).toString()
        const parsed = bookmarkPageSchema.safeParse(await request(url))
        if (!parsed.success) throw collectionError('NAVER saved-place response schema changed')
        const info = parsed.data.folder
        const ids = [parsed.data.shareId, parsed.data.shareID, info?.shareId, info?.shareID]
        if (ids.some(id => id !== undefined && id !== folder.listId)) changed()
        const pageBookmarks = parsed.data.bookmarks ?? parsed.data.bookmarkList ?? []
        for (const bookmark of pageBookmarks) {
          if (seenBookmarks.has(bookmark.bookmarkId)) changed()
          seenBookmarks.add(bookmark.bookmarkId)
          bookmarks.push(collectedBookmark(bookmark))
          bookmarkCount += 1
          if (bookmarkCount > this.configuration.maximumBookmarks) {
            throw collectionError('NAVER saved-place collection exceeded configured limits')
          }
        }
        const reported = parsed.data.totalCount ?? info?.bookmarkCount ??
          (parsed.data.count === pageBookmarks.length ? undefined : parsed.data.count)
        const page = pageEnd(total, reported, bookmarkStart, pageBookmarks.length)
        if (info?.bookmarkCount !== undefined && page.total !== info.bookmarkCount) changed()
        total = page.total
        bookmarkStart = page.next
        if (page.done) break
        if (failed) changed()
      }
      return { listId: folder.listId, name: folder.name, bookmarks }
    }
    // Each worker owns a list at a time. No page races within a list.
    const worker = async () => {
      while (!failed && cursor < folders.length) {
        const index = cursor++
        try { lists[index] = await read(folders[index]!) }
        catch (error) { failed = true; throw error }
      }
    }
    await Promise.all([worker(), worker()])

    return {
      lists,
      summary: { listCount: lists.length, bookmarkCount, requestCount },
    }
  }
}
