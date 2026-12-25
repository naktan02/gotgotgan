import { createHash } from 'node:crypto'

import { maximumImportItems, maximumImportListItems } from '@place/contracts/transfers'

import {
  NaverSharedLinkTransportError, normalizeNaverSharedLinkUrl, resolveNaverShareId,
  type NaverSharedLinkHttpClient,
} from './shared-list-http-policy.js'
import {
  NaverSharedListError, readSharedList,
  type NaverSharedLinkFailureCode, type NaverSharedList, type SharedListPageOptions,
} from './shared-list-pages.js'

export {
  PinnedNaverHttpsClient, type BoundedHttpResponse, type NaverSharedLinkHttpClient,
} from './shared-list-http-policy.js'
export type { NaverSharedList, NaverSharedLinkFailureCode } from './shared-list-pages.js'

export type NaverSharedLinkResult =
  | Readonly<{
      entryId: string
      position: number
      status: 'succeeded'
      inputUrlDigest: string
      shareId: string
      list: NaverSharedList
    }>
  | Readonly<{
      entryId: string
      position: number
      status: 'duplicate'
      inputUrlDigest: string
      duplicateOfEntryId: string
    }>
  | Readonly<{
      entryId: string
      position: number
      status: 'failed'
      inputUrlDigest: string
      code: NaverSharedLinkFailureCode
      retryable: boolean
    }>

function urlDigest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export type NaverSharedListSourceOptions = SharedListPageOptions & Readonly<{
  maximumRedirects: number
  maximumRedirectBytes: number
  maximumItems: number
  maximumNormalizedBytes: number
  maximumLinkDurationMilliseconds: number
  maximumBatchDurationMilliseconds: number
}>

const defaultOptions: NaverSharedListSourceOptions = {
  pageSize: 500,
  maximumRedirects: 3,
  maximumRedirectBytes: 32 * 1024,
  maximumResponseBytes: 2 * 1024 * 1024,
  maximumPagesPerList: 41, // 2,000 bookmarks in pages of 50, plus an end probe if the total is absent.
  maximumListItems: maximumImportListItems,
  maximumItems: maximumImportItems,
  maximumNormalizedBytes: 8 * 1024 * 1024,
  maximumLinkDurationMilliseconds: 30_000,
  maximumBatchDurationMilliseconds: 120_000,
  timeoutMilliseconds: 8_000,
}

type Entry = Readonly<{ entryId: string; position: number; url: string }>
type Identity = Pick<NaverSharedLinkResult, 'entryId' | 'position' | 'inputUrlDigest'>
type Prepared = NaverSharedLinkResult | (Identity & { status: 'resolved'; shareId: string; remaining: number })

// Two independent requests at most. Commit in input order so that the first link
// owns its share ID and its place in the batch budget, even on a slow response.
async function runOrdered<T, R>(
  inputs: readonly T[], run: (input: T) => Promise<R>, commit: (result: R) => void,
) {
  let next = 0
  let previous = Promise.resolve()
  async function consume() {
    while (next < inputs.length) {
      const pending = run(inputs[next++]!)
      previous = Promise.all([previous, pending]).then(([, result]) => commit(result))
      await previous
    }
  }
  await Promise.all([consume(), consume()])
}

export class NaverSharedListSource {
  readonly providerKey = 'naver' as const
  readonly method = 'shared-link' as const
  private readonly options: NaverSharedListSourceOptions

  constructor(
    private readonly client: NaverSharedLinkHttpClient,
    options: Partial<NaverSharedListSourceOptions> = {},
  ) {
    this.options = { ...defaultOptions, ...options }
  }

  async inspect(input: Readonly<{ entries: readonly Entry[]; signal: AbortSignal }>): Promise<readonly NaverSharedLinkResult[]> {
    if (input.entries.length < 1 || input.entries.length > 20) throw new NaverSharedListError('source-limit-exceeded', false)
    const options = this.options
    const limited = new AbortController()
    const batch = AbortSignal.any([
      input.signal, limited.signal, AbortSignal.timeout(options.maximumBatchDurationMilliseconds),
    ])
    function failure(identity: Identity, error: unknown, signal: AbortSignal): NaverSharedLinkResult {
      const reason = limited.signal.aborted ? new NaverSharedListError('provider-rate-limited', true)
        : error instanceof NaverSharedListError || error instanceof NaverSharedLinkTransportError ? error
        : new NaverSharedListError(signal.aborted ? 'request-timeout' : 'provider-unavailable', true)
      if (reason.code === 'provider-rate-limited') limited.abort()
      return { ...identity, status: 'failed', code: reason.code, retryable: reason.retryable }
    }

    const seenInput = new Map<string, string>()
    const seenShares = new Map<string, string>()
    const prepared: Prepared[] = []
    const sorted = [...input.entries].sort((a, b) => a.position - b.position)
    await runOrdered(sorted, async (entry): Promise<Prepared> => {
      const trimmed = entry.url.trim()
      const key = { entryId: entry.entryId, position: entry.position, inputUrlDigest: urlDigest(trimmed) }
      const signal = AbortSignal.any([batch, AbortSignal.timeout(options.maximumLinkDurationMilliseconds)])
      const started = performance.now()
      try {
        signal.throwIfAborted()
        const url = normalizeNaverSharedLinkUrl(trimmed)
        const duplicate = seenInput.get(url.href)
        if (duplicate !== undefined) return { ...key, status: 'duplicate', duplicateOfEntryId: duplicate }
        seenInput.set(url.href, entry.entryId)
        const shareId = await resolveNaverShareId(url, this.client, signal, options)
        signal.throwIfAborted()
        const remaining = options.maximumLinkDurationMilliseconds - Math.ceil(performance.now() - started)
        return { ...key, status: 'resolved', shareId, remaining }
      } catch (error) {
        return failure(key, error, signal)
      }
    }, result => prepared.push(result))

    const results: NaverSharedLinkResult[] = []
    let items = 0
    let bytes = 2 // JSON array brackets
    const limit = options.maximumNormalizedBytes
    const headroom = Math.min(512 * 1024, Math.floor(limit / 4))
    await runOrdered(prepared, async (entry): Promise<NaverSharedLinkResult> => {
      if (entry.status !== 'resolved') return entry
      const { entryId, position, inputUrlDigest, shareId, remaining } = entry
      const key = { entryId, position, inputUrlDigest }
      const duplicate = seenShares.get(shareId)
      if (duplicate !== undefined) return { ...key, status: 'duplicate', duplicateOfEntryId: duplicate }
      seenShares.set(shareId, entryId)
      const signal = AbortSignal.any([batch, AbortSignal.timeout(Math.max(0, remaining))])
      try {
        if (remaining <= 0) throw new NaverSharedListError('request-timeout', true)
        const list = await readSharedList(this.client, options, signal, shareId, position)
        return { ...key, status: 'succeeded', shareId, list }
      } catch (error) {
        return failure(key, error, signal)
      }
    }, result => {
      const size = (row: NaverSharedLinkResult) => Buffer.byteLength(JSON.stringify(row)) + (results.length ? 1 : 0)
      let cost = size(result)
      if (result.status === 'succeeded') {
        if (items + result.list.items.length > options.maximumItems || bytes + cost > limit - headroom) {
          const { entryId, position, inputUrlDigest } = result
          result = { entryId, position, inputUrlDigest, status: 'failed', code: 'source-limit-exceeded', retryable: false }
          cost = size(result)
        } else {
          items += result.list.items.length
        }
      }
      bytes += cost
      if (bytes > limit) throw new NaverSharedListError('source-limit-exceeded', false)
      results.push(result)
    })
    return results
  }
}
