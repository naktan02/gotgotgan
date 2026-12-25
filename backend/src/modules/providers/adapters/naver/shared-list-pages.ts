import { z } from 'zod'

import {
  naverSharedLinkResponseError, responseHeader,
  type BoundedHttpResponse, type NaverSharedLinkHttpClient, type NaverSharedLinkTransportFailureCode,
} from './shared-list-http-policy.js'

const apiOrigin = 'https://pages.map.naver.com'
const apiPrefix = '/save-pages/api/maps-bookmark/v3/'

const identifierSchema = z.union([
  z.string().min(1).max(512),
  z.number().int().safe(),
]).transform(String)
const optionalTextSchema = (maximumLength: number) =>
  z.string().trim().max(maximumLength).nullable().optional()

const bookmarkSchema = z.object({
  bookmarkId: identifierSchema,
  sid: identifierSchema.nullable().optional(),
  name: z.string().trim().min(1).max(300),
  displayName: optionalTextSchema(300),
  address: optionalTextSchema(500),
  mcidName: optionalTextSchema(300),
  px: z.number().finite().min(-180).max(180).nullable().optional(),
  py: z.number().finite().min(-90).max(90).nullable().optional(),
}).passthrough()

const sharedBookmarkPageSchema = z.object({
  bookmarkList: z.array(bookmarkSchema).max(500).optional(),
  bookmarks: z.array(bookmarkSchema).max(500).optional(),
  count: z.number().int().nonnegative().safe().optional(),
  totalCount: z.number().int().nonnegative().safe().optional(),
  folder: z.object({
    name: z.string().trim().min(1).max(200),
    shareId: identifierSchema.optional(),
    shareID: identifierSchema.optional(),
    bookmarkCount: z.number().int().nonnegative().safe().optional(),
  }).passthrough(),
}).passthrough().refine(
  (value) => value.bookmarkList !== undefined || value.bookmarks !== undefined,
  { message: 'A bookmark collection is required.' },
)

export type NaverSharedLinkFailureCode =
  | NaverSharedLinkTransportFailureCode
  | 'source-limit-exceeded'
  | 'provider-parser-drift'

export class NaverSharedListError extends Error {
  constructor(
    readonly code: NaverSharedLinkFailureCode,
    readonly retryable: boolean,
  ) {
    super(code)
  }
}

export type NaverSharedList = Readonly<{
  sourceListId: string
  observedName: string
  sourcePosition: number
  items: readonly Readonly<ReturnType<typeof normalizeBookmark>>[]
}>

function parsePage(response: BoundedHttpResponse) {
  if (response.status < 200 || response.status >= 300) {
    throw naverSharedLinkResponseError(response.status)
  }
  const contentType = responseHeader(response, 'content-type') ?? ''
  if (!contentType.toLowerCase().includes('json')) {
    throw new NaverSharedListError('provider-parser-drift', false)
  }
  try {
    const decoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.body))
    const parsed = sharedBookmarkPageSchema.safeParse(decoded)
    if (!parsed.success) throw new NaverSharedListError('provider-parser-drift', false)
    return parsed.data
  } catch (error) {
    if (error instanceof NaverSharedListError) throw error
    throw new NaverSharedListError('provider-parser-drift', false)
  }
}

export type SharedListPageOptions = Readonly<{
  pageSize: number
  maximumPagesPerList: number
  maximumListItems: number
  maximumResponseBytes: number
  timeoutMilliseconds: number
}>

function mismatch(): never {
  throw new NaverSharedListError('provider-parser-drift', false)
}

function normalizeBookmark(bookmark: z.infer<typeof bookmarkSchema>, sourcePosition: number) {
  const address = bookmark.address || null
  const categoryLabel = bookmark.mcidName || null
  const location = bookmark.py == null || bookmark.px == null
    ? null : { latitude: bookmark.py, longitude: bookmark.px }
  return {
    sourceItemId: bookmark.bookmarkId,
    providerPlaceId: bookmark.sid ?? null,
    observedName: bookmark.displayName || bookmark.name,
    ...(bookmark.sid == null ? {} : {
      providerListedFacts: {
        schemaVersion: 'provider-listed-facts.v1' as const,
        name: bookmark.name, address, categoryLabel, location,
      },
    }),
    observedAddress: address, observedCategory: categoryLabel, observedLocation: location, sourcePosition,
  }
}

// Offsets are based on the actual response. A short page is not an end marker.
export async function readSharedList(
  client: NaverSharedLinkHttpClient, options: SharedListPageOptions, signal: AbortSignal,
  shareId: string, sourcePosition: number,
): Promise<NaverSharedList> {
  const items: ReturnType<typeof normalizeBookmark>[] = []
  const seen = new Set<string>()
  let name: string | undefined
  let expected: number | undefined
  for (let pageNumber = 0; pageNumber < options.maximumPagesPerList; pageNumber++) {
    signal.throwIfAborted()
    const url = new URL(`${apiPrefix}shares/${encodeURIComponent(shareId)}/bookmarks`, apiOrigin)
    url.search = new URLSearchParams({
      start: String(items.length), limit: String(options.pageSize), sort: 'lastUseTime',
    }).toString()
    const response = await client.get({
      url, maximumBytes: options.maximumResponseBytes, timeoutMilliseconds: options.timeoutMilliseconds, signal,
    })
    signal.throwIfAborted()
    const page = parsePage(response)
    const { folder } = page
    name ??= folder.name
    if (folder.name !== name || [folder.shareId, folder.shareID].some(id => id !== undefined && id !== shareId)) {
      mismatch()
    }
    const bookmarks = page.bookmarks ?? page.bookmarkList ?? []
    // Some responses use count for the current page. An ambiguous count needs
    // a final empty page, even when the first request returned fewer than asked.
    const total = page.totalCount ?? folder.bookmarkCount ??
      (page.count !== bookmarks.length ? page.count : undefined)
    expected ??= total
    if ((total !== undefined && total !== expected) ||
        (folder.bookmarkCount !== undefined && folder.bookmarkCount !== expected)) mismatch()
    if (expected !== undefined && expected > options.maximumListItems) {
      throw new NaverSharedListError('source-limit-exceeded', false)
    }
    for (const bookmark of bookmarks) {
      if (seen.has(bookmark.bookmarkId)) mismatch()
      seen.add(bookmark.bookmarkId)
      items.push(normalizeBookmark(bookmark, items.length))
    }
    if (items.length > options.maximumListItems) throw new NaverSharedListError('source-limit-exceeded', false)
    if (expected !== undefined && items.length > expected) mismatch()
    if (bookmarks.length === 0 && expected !== undefined && items.length !== expected) mismatch()
    if (items.length === expected || bookmarks.length === 0) {
      return { sourceListId: shareId, observedName: name, sourcePosition, items }
    }
  }
  throw new NaverSharedListError('source-limit-exceeded', false)
}
