import { createHash } from 'node:crypto'
import {
  PublicCatalogDataError,
  isPublicCatalogApiWindowInstant,
  type PublicCatalogNormalizationResult,
  type PublicCatalogRow,
  type PublicCatalogSource,
  type PublicCatalogWindow,
} from '../../domain/public-catalog.js'
import { normalizePublicCatalogRow, publicCatalogDate, publicCatalogTimestamp } from './normalizers.js'

export type PublicCatalogApiOptions = Readonly<{
  source: PublicCatalogSource
  endpoint: string
  serviceKey: string
  mode: 'full' | 'changes'
  window?: PublicCatalogWindow
  areaCode?: string
  municipalityCode?: string
  contentTypeId?: string
  pageSize?: number
  maxPages?: number
  sbizDateQuery?: 'on-date' | 'on-or-after'
  fetcher?: typeof fetch
  signal?: AbortSignal
}>
export type PublicCatalogApiRequestOptions = Omit<PublicCatalogApiOptions, 'serviceKey' | 'fetcher' | 'signal'>
export type PublicCatalogApiPage = Readonly<{
  pageNumber: number
  totalCount: number
  requestPath: string
  requestUrl: string
  responseText: string
  sha256: string
  receivedAt: string
  rows: readonly Readonly<{ rowNumber: number; rawRow: PublicCatalogRow; result: PublicCatalogNormalizationResult }>[]
}>

function koreanCompact(timestamp: string): string {
  return new Date(Date.parse(timestamp) + 9 * 3_600_000).toISOString().replace(/[-:T.]/g, '').slice(0, 14)
}
function validWindow(window: PublicCatalogWindow | undefined): PublicCatalogWindow {
  if (window === undefined || !Number.isFinite(Date.parse(window.fromInclusive)) ||
    !Number.isFinite(Date.parse(window.toExclusive)) || Date.parse(window.fromInclusive) >= Date.parse(window.toExclusive)) {
    throw new PublicCatalogDataError('Changes require a finite nonempty fixed checkpoint window')
  }
  if (Date.parse(window.toExclusive) > Date.now()) {
    throw new PublicCatalogDataError('Changes require a checkpoint window that has already ended')
  }
  return window
}
function windowAtSourcePrecision(options: PublicCatalogApiRequestOptions): PublicCatalogWindow | undefined {
  if (options.mode === 'full') return undefined
  const window = validWindow(options.window)
  const from = Date.parse(window.fromInclusive)
  const to = Date.parse(window.toExclusive)
  if (!isPublicCatalogApiWindowInstant(window.fromInclusive) || !isPublicCatalogApiWindowInstant(window.toExclusive)) {
    throw new PublicCatalogDataError('Changes require whole-second checkpoint boundaries at source precision')
  }
  if (options.source.family === 'sbiz') {
    if ((from + 9 * 3_600_000) % 86_400_000 !== 0 || (to + 9 * 3_600_000) % 86_400_000 !== 0) {
      throw new PublicCatalogDataError('Shop change-date precision requires Korean midnight checkpoint boundaries')
    }
    const today = Math.floor((Date.now() + 9 * 3_600_000) / 86_400_000) * 86_400_000 - 9 * 3_600_000
    if (to > today) throw new PublicCatalogDataError('Shop day-precision collection requires completed Korean calendar days')
  }
  return window
}
export function publicCatalogApiChangeTimestamp(row: PublicCatalogRow, family: PublicCatalogSource['family']): number {
  const fields = new Map(Object.entries(row).map(([key, value]) => [key.replace(/[\s_]/g, '').toLowerCase(), value]))
  const value = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const field = fields.get(key.replace(/[\s_]/g, '').toLowerCase())
      if ((typeof field === 'string' || typeof field === 'number') && String(field).trim() !== '') return String(field).trim()
    }
    return undefined
  }
  let parsed: string | undefined
  if (family === 'sbiz') {
    const date = publicCatalogDate(value('chgDt'))
    if (date !== undefined) parsed = new Date(`${date}T00:00:00+09:00`).toISOString()
  } else if (family === 'tourapi') parsed = publicCatalogTimestamp(value('modifiedtime'))
  else parsed = publicCatalogTimestamp(value('DAT_UPDT_PNT', '데이터갱신일자', '데이터갱신시점', 'updateDt') ?? value('LAST_MDFCN_PNT', '최종수정시점', 'lastModTs'))
  if (parsed === undefined) throw new PublicCatalogDataError('Changes response lacks a valid source timestamp at supported precision')
  return Date.parse(parsed)
}
function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
export const publicCatalogApiResponseMaxBytes = 32 * 1024 * 1024

export function parsePublicCatalogApiResponse(responseText: string): Readonly<{
  rows: readonly PublicCatalogRow[]
  totalCount: number
  pageNumber?: number
  pageSize?: number
}> {
  let payload: unknown
  try { payload = JSON.parse(responseText.replace(/^\uFEFF/, '')) } catch { throw new PublicCatalogDataError('Public API did not return JSON data') }
  const root = object(payload)
  const response = object(root?.response) ?? root
  const header = object(response?.header)
  const resultCode = header?.resultCode ?? response?.resultCode
  if (resultCode !== undefined && !['00', '0000', 'NORMAL_SERVICE', '0', 0].includes(resultCode as string | number)) {
    const code = /^[A-Z0-9_-]{1,64}$/.test(String(resultCode)) ? String(resultCode) : 'unknown'
    throw new PublicCatalogDataError(`Public API returned an unsuccessful result code ${code}`)
  }
  const body = object(response?.body) ?? response
  const envelope = body?.items ?? body?.data ?? []
  const items = Array.isArray(envelope) ? envelope : object(envelope)?.item ?? []
  const rows = Array.isArray(items) ? items : object(items) === undefined ? [] : [items]
  const countValue = body?.totalCount ?? body?.total_count ?? body?.matchCount
  const count = Number(countValue)
  if (!['string', 'number'].includes(typeof countValue) || String(countValue).trim() === '' ||
    !Number.isSafeInteger(count) || count < 0 || rows.some((row) => object(row) === undefined)) {
    throw new PublicCatalogDataError('Public API response lacks valid rows or totalCount')
  }
  const pageMetadata = (value: unknown, name: string): number | undefined => {
    if (value === undefined) return undefined
    const parsed = Number(value)
    if (!['string', 'number'].includes(typeof value) || String(value).trim() === '' ||
      !Number.isSafeInteger(parsed) || parsed < 0) throw new PublicCatalogDataError(`Public API response has invalid ${name}`)
    return parsed
  }
  const pageNumber = pageMetadata(body?.pageNo, 'pageNo')
  const pageSize = pageMetadata(body?.numOfRows, 'numOfRows')
  return { rows: rows as PublicCatalogRow[], totalCount: count,
    ...(pageNumber === undefined ? {} : { pageNumber }), ...(pageSize === undefined ? {} : { pageSize }) }
}

async function readPublicApiResponse(response: Response): Promise<string> {
  const declaredSize = Number(response.headers.get('content-length'))
  if (declaredSize > publicCatalogApiResponseMaxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new PublicCatalogDataError('Public API response exceeds the 32 MiB byte limit')
  }
  const reader = response.body?.getReader()
  if (reader === undefined) return ''
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let bytes = 0
  let text = ''
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > publicCatalogApiResponseMaxBytes) throw new PublicCatalogDataError('Public API response exceeds the 32 MiB byte limit')
      text += decoder.decode(part.value, { stream: true })
    }
    return text + decoder.decode()
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    if (error instanceof PublicCatalogDataError) throw error
    throw new PublicCatalogDataError('Public API response was incomplete or invalid UTF-8')
  } finally { reader.releaseLock() }
}

function* koreanCalendarDates(window: PublicCatalogWindow): Generator<string> {
  const offset = 9 * 3_600_000
  const day = 86_400_000
  const first = Math.floor((Date.parse(window.fromInclusive) + offset) / day) * day - offset
  for (let instant = first; instant < Date.parse(window.toExclusive); instant += day) {
    yield koreanCompact(new Date(instant).toISOString()).slice(0, 8)
  }
}

function endpointUrl(options: PublicCatalogApiRequestOptions, date: string | undefined, showflag?: string) {
  let base: URL
  try { base = new URL(options.endpoint) } catch { throw new PublicCatalogDataError('Invalid public API endpoint') }
  if (base.protocol !== 'https:' || base.username !== '' || base.password !== '' || base.search !== '' || base.hash !== '') {
    throw new PublicCatalogDataError('Public API endpoint must use HTTPS without credentials, query or fragment')
  }
  let operation = 'info'
  if (options.source.family === 'sbiz') operation = options.mode === 'changes' ? 'storeListByDate' : 'storeListInDong'
  if (options.source.family === 'tourapi') operation = options.mode === 'changes' ? 'areaBasedSyncList2' : 'areaBasedList2'
  const url = options.source.family === 'standard' ? base : new URL(`${base.pathname.replace(/\/$/, '')}/${operation}`, base.origin)
  if (options.source.family === 'sbiz') {
    url.searchParams.set('type', 'json')
    if (options.mode === 'changes') url.searchParams.set('key', date ?? '')
    else {
      if (options.areaCode === undefined) throw new PublicCatalogDataError('Full shop API collection requires a province areaCode')
      url.searchParams.set('divId', 'ctprvnCd')
      url.searchParams.set('key', options.areaCode)
    }
  } else if (options.source.family === 'tourapi') {
    url.searchParams.set('MobileOS', 'ETC')
    url.searchParams.set('MobileApp', 'Gotgotgan')
    url.searchParams.set('_type', 'json')
    if (options.contentTypeId !== undefined) url.searchParams.set('contentTypeId', options.contentTypeId)
    if (options.mode === 'changes') {
      url.searchParams.set('modifiedtime', date ?? '')
      url.searchParams.set('showflag', showflag ?? '')
    }
  } else if (options.source.family === 'localdata') {
    url.searchParams.set('returnType', 'JSON')
    if (options.municipalityCode !== undefined) url.searchParams.set('cond[OPN_ATMY_GRP_CD::EQ]', options.municipalityCode)
    if (options.mode === 'changes') {
      const window = validWindow(options.window)
      url.searchParams.set('cond[DAT_UPDT_PNT::GTE]', koreanCompact(window.fromInclusive))
      url.searchParams.set('cond[DAT_UPDT_PNT::LT]', koreanCompact(window.toExclusive))
    }
  } else {
    if (options.mode === 'changes') throw new PublicCatalogDataError('Standard datasets require full snapshot reconciliation')
    url.searchParams.set('type', 'json')
  }
  return url
}

export function* publicCatalogApiRequestQueries(options: PublicCatalogApiRequestOptions): Generator<string> {
  if (options.source.family === 'overture') throw new PublicCatalogDataError('Overture requires a prepared public snapshot, not this public API collector')
  if (options.mode === 'full' && options.window !== undefined) {
    throw new PublicCatalogDataError('Only changes require a fixed window')
  }
  if ((options.areaCode !== undefined && !(options.source.family === 'sbiz' && options.mode === 'full')) ||
      (options.municipalityCode !== undefined && options.source.family !== 'localdata') ||
      (options.contentTypeId !== undefined && options.source.family !== 'tourapi') ||
      (options.sbizDateQuery !== undefined && !(options.source.family === 'sbiz' && options.mode === 'changes'))) {
    throw new PublicCatalogDataError('Source filter is not supported by this operation')
  }
  const window = windowAtSourcePrecision(options)
  if (options.mode === 'changes' && options.source.family === 'sbiz' &&
    options.sbizDateQuery !== 'on-date' && options.sbizDateQuery !== 'on-or-after') {
    throw new PublicCatalogDataError('Shop change-date semantics must be verified before checkpoint collection')
  }
  function* queries(): Generator<Readonly<{ date?: string; showflag?: string }>> {
    if (window === undefined || options.source.family === 'localdata' || options.source.family === 'standard') {
      yield {}
    } else if (options.source.family === 'tourapi') {
      // Official v4.4 sync examples select a date, and document both visibility states explicitly.
      // https://www.data.go.kr/data/15101578/openapi.do (attached national guide)
      for (const date of koreanCalendarDates(window)) {
        yield { date, showflag: '0' }
        yield { date, showflag: '1' }
      }
    } else if (options.sbizDateQuery === 'on-date') {
      for (const date of koreanCalendarDates(window)) yield { date }
    } else {
      yield { date: koreanCompact(window.fromInclusive).slice(0, 8) }
    }
  }
  for (const query of queries()) yield endpointUrl(options, query.date, query.showflag).href
}

export async function* collectPublicCatalogApiPages(
  options: PublicCatalogApiOptions,
): AsyncGenerator<PublicCatalogApiPage> {
  if (options.source.family === 'overture') throw new PublicCatalogDataError('Overture requires a prepared public snapshot, not this public API collector')
  if (options.serviceKey.trim() === '') throw new PublicCatalogDataError('A public API service key is required')
  const window = windowAtSourcePrecision(options)
  const limit = options.source.family === 'sbiz' ? 1_000 : 100
  const pageSize = options.pageSize ?? limit
  const maxPages = options.maxPages ?? 100_000
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > limit ||
    !Number.isSafeInteger(maxPages) || maxPages < 1) throw new PublicCatalogDataError('Invalid public API page limits')
  let globalRow = 0
  let requestedPages = 0
  for (const query of publicCatalogApiRequestQueries(options)) {
    const url = new URL(query)
    url.searchParams.set(options.source.family === 'sbiz' ? 'ServiceKey' : 'serviceKey', options.serviceKey)
    let seen = 0
    let priorCount: number | undefined
    const seenPageRows = new Set<string>()
    for (let page = 1; ; page += 1) {
      requestedPages += 1
      if (requestedPages > maxPages) throw new PublicCatalogDataError('Public API page budget exhausted before completion')
      url.searchParams.set('pageNo', String(page))
      url.searchParams.set('numOfRows', String(pageSize))
      const timeout = AbortSignal.timeout(30_000)
      const signal = options.signal === undefined ? timeout : AbortSignal.any([timeout, options.signal])
      let response: Response
      try {
        response = await (options.fetcher ?? fetch)(url, { signal, redirect: 'error' })
      } catch {
        throw new PublicCatalogDataError('Public API request failed or timed out')
      }
      if (!response.ok) throw new PublicCatalogDataError(`Public API HTTP status ${response.status}`)
      const text = await readPublicApiResponse(response)
      const parsed = parsePublicCatalogApiResponse(text)
      if (parsed.rows.length > pageSize) throw new PublicCatalogDataError('Public API exceeded requested page size')
      if (parsed.pageNumber !== undefined && parsed.pageNumber !== page) throw new PublicCatalogDataError('Public API returned a different pageNo')
      if (priorCount !== undefined && parsed.totalCount !== priorCount) throw new PublicCatalogDataError('Public API totalCount changed during pagination; replay the window')
      priorCount = parsed.totalCount
      if (parsed.rows.length > 0) {
        const pageRowsHash = createHash('sha256').update(JSON.stringify(parsed.rows)).digest('hex')
        if (seenPageRows.has(pageRowsHash)) throw new PublicCatalogDataError('Public API repeated a page of source rows')
        seenPageRows.add(pageRowsHash)
      }
      const rows: PublicCatalogApiPage['rows'][number][] = []
      for (const row of parsed.rows) {
        const rowNumber = ++globalRow
        if (window !== undefined) {
          const changedAt = publicCatalogApiChangeTimestamp(row, options.source.family)
          if (changedAt < Date.parse(window.fromInclusive) || changedAt >= Date.parse(window.toExclusive)) continue
        }
        rows.push({ rowNumber, rawRow: row, result: normalizePublicCatalogRow(row, options.source) })
      }
      seen += parsed.rows.length
      const requestUrl = new URL(url)
      requestUrl.searchParams.delete('serviceKey')
      requestUrl.searchParams.delete('ServiceKey')
      yield {
        pageNumber: requestedPages, totalCount: parsed.totalCount, requestPath: url.pathname, requestUrl: requestUrl.href, responseText: text,
        sha256: createHash('sha256').update(text).digest('hex'), receivedAt: new Date().toISOString(), rows,
      }
      if (seen === parsed.totalCount) break
      if (seen > parsed.totalCount || parsed.rows.length === 0 || parsed.rows.length < pageSize) {
        throw new PublicCatalogDataError('Public API page sequence ended before all source rows were received')
      }
    }
  }
}
