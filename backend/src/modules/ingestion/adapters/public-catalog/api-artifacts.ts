import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, open, readFile, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { z } from 'zod'
import { PublicCatalogDataError, isPublicCatalogApiWindowInstant, type PublicCatalogRow, type PublicCatalogSource } from '../../domain/public-catalog.js'
import {
  collectPublicCatalogApiPages, parsePublicCatalogApiResponse, publicCatalogApiChangeTimestamp, publicCatalogApiResponseMaxBytes,
  publicCatalogApiRequestQueries,
  type PublicCatalogApiOptions,
} from './api.js'
import { normalizePublicCatalogRow } from './normalizers.js'

const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/)
const timestamp = z.string().datetime({ offset: true })
const positive = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const text = z.string().min(1).max(4_096)
const sourceSchema = z.object({
  sourceKey: z.string().regex(/^[a-z][a-z0-9-]{0,62}$/),
  family: z.enum(['sbiz', 'localdata', 'standard', 'tourapi', 'overture']),
  rights: z.object({ profileKey: text, licenseUrl: text, attribution: text.optional() }).strict(),
  serviceId: text.optional(), defaultCategory: text.optional(),
}).strict()
const requestSchema = z.object({
  source: sourceSchema, endpoint: text, mode: z.enum(['full', 'changes']),
  window: z.object({ fromInclusive: timestamp, toExclusive: timestamp }).strict().optional(),
  areaCode: text.optional(), municipalityCode: text.optional(), contentTypeId: text.optional(),
  pageSize: positive.max(1_000), sbizDateQuery: z.enum(['on-date', 'on-or-after']).optional(),
}).strict()
const pageSchema = z.object({
  path: z.string().regex(/^pages\/page-[0-9]{8}\.json$/), pageNumber: positive,
  requestUrl: text, sha256: hashSchema, bytes: positive.max(publicCatalogApiResponseMaxBytes),
  receivedAt: timestamp, totalCount: count, sourceRows: count, selectedRows: count,
  firstRowNumber: positive.nullable(), lastRowNumber: positive.nullable(),
}).strict()
const manifestSchema = z.object({
  schemaVersion: z.literal('public-catalog-api-artifact.v1'), status: z.literal('complete'),
  request: requestSchema, acquiredAt: timestamp, completedAt: timestamp,
  pages: z.array(pageSchema).min(1).max(100_000), sourceRows: count, rowCount: count,
  rawRows: z.object({ path: z.literal('rows.ndjson'), sha256: hashSchema, bytes: count, count }).strict(),
}).strict()
export type PublicCatalogApiArtifactRequest = Readonly<Pick<PublicCatalogApiOptions,
  'source' | 'endpoint' | 'mode' | 'window' | 'areaCode' | 'municipalityCode' | 'contentTypeId' | 'sbizDateQuery'> & { pageSize: number }>
export type PublicCatalogApiArtifactManifest = Readonly<Omit<z.infer<typeof manifestSchema>, 'request'> & {
  request: PublicCatalogApiArtifactRequest
}>
export type PublicCatalogApiArtifact = Readonly<{
  directory: string
  sha256: string
  manifest: PublicCatalogApiArtifactManifest
  verify: () => Promise<void>
}>

function reject(message: string): never { throw new PublicCatalogDataError(`Public API artifact ${message}`) }
function publicUrl(value: string, preserveShopQueryKey = false): string {
  let url: URL
  try { url = new URL(value) } catch { reject('URL is invalid') }
  if (url.protocol !== 'https:') reject('URL must use HTTPS')
  url.username = ''
  url.password = ''
  url.hash = ''
  for (const key of [...url.searchParams.keys()]) {
    if (preserveShopQueryKey && key === 'key') continue
    if (/key|token|secret|password|signature|authorization/i.test(key)) url.searchParams.delete(key)
  }
  return url.toString()
}
async function utf8File(path: string): Promise<string> {
  const bytes = await readFile(path)
  const contents = bytes.toString('utf8')
  if (!Buffer.from(contents, 'utf8').equals(bytes)) reject('file is not valid UTF-8')
  return contents
}
function publicSource(source: PublicCatalogSource): PublicCatalogSource {
  return { sourceKey: source.sourceKey, family: source.family,
    rights: { profileKey: source.rights.profileKey, licenseUrl: publicUrl(source.rights.licenseUrl),
      ...(source.rights.attribution === undefined ? {} : { attribution: source.rights.attribution }) },
    ...(source.serviceId === undefined ? {} : { serviceId: source.serviceId }),
    ...(source.defaultCategory === undefined ? {} : { defaultCategory: source.defaultCategory }) }
}
function artifactRequest(api: PublicCatalogApiOptions): PublicCatalogApiArtifactManifest['request'] {
  return requestSchema.parse({ source: publicSource(api.source), endpoint: publicUrl(api.endpoint), mode: api.mode,
    ...(api.mode === 'changes' && api.window !== undefined ? { window: { ...api.window } } : {}),
    ...(api.areaCode === undefined ? {} : { areaCode: api.areaCode }),
    ...(api.municipalityCode === undefined ? {} : { municipalityCode: api.municipalityCode }),
    ...(api.contentTypeId === undefined ? {} : { contentTypeId: api.contentTypeId }),
    pageSize: api.pageSize ?? (api.source.family === 'sbiz' ? 1_000 : 100),
    ...(api.sbizDateQuery === undefined ? {} : { sbizDateQuery: api.sbizDateQuery }) }) as PublicCatalogApiArtifactRequest
}
function validateRequest(request: PublicCatalogApiArtifactManifest['request']): void {
  if (request.endpoint !== publicUrl(request.endpoint) || request.source.rights.licenseUrl !== publicUrl(request.source.rights.licenseUrl)) {
    reject('metadata contains credentials or a noncanonical URL')
  }
  if (request.source.family === 'overture') reject('source requires a prepared snapshot')
  if (request.mode === 'changes') {
    const window = request.window
    if (!window || Date.parse(window.fromInclusive) >= Date.parse(window.toExclusive)) reject('change window is invalid')
    if (!isPublicCatalogApiWindowInstant(window.fromInclusive) || !isPublicCatalogApiWindowInstant(window.toExclusive)) reject('change precision is invalid')
    if (request.source.family === 'standard') reject('standard changes are unsupported')
    const from = Date.parse(window.fromInclusive)
    const to = Date.parse(window.toExclusive)
    if (request.source.family === 'sbiz') {
      if (!request.sbizDateQuery || (from + 9 * 3_600_000) % 86_400_000 !== 0 || (to + 9 * 3_600_000) % 86_400_000 !== 0) {
        reject('shop change precision or semantics is invalid')
      }
    }
  } else if (request.window !== undefined) reject('full request cannot contain a change window')
  if (request.source.family === 'sbiz' && request.mode === 'full' && request.areaCode === undefined) reject('shop partition is missing')
  if (request.pageSize > (request.source.family === 'sbiz' ? 1_000 : 100)) reject('page size exceeds source limit')
}
function immutable<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) immutable(child)
    Object.freeze(value)
  }
  return value
}
async function filePath(directory: string, relative: string): Promise<string> {
  const path = resolve(directory, relative)
  if (path !== join(directory, ...relative.split('/'))) reject('path escapes its directory')
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink() || await realpath(path) !== path) reject('file is not a regular owned artifact')
  return path
}
async function fileHash(path: string): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of createReadStream(path)) { hash.update(chunk as Buffer); bytes += (chunk as Buffer).byteLength }
  return { sha256: hash.digest('hex'), bytes }
}
type RawRow = Readonly<{ rowNumber: number; rawRow: PublicCatalogRow }>
const rawRowSchema = z.object({ rowNumber: positive, rawRow: z.record(z.string(), z.unknown()) }).strict()
async function* rawRows(path: string): AsyncGenerator<RawRow> {
  const input = createReadStream(path)
  const lines = createInterface({ input, crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      if (Buffer.byteLength(line) > 64 * 1024 ** 2) reject('raw row exceeds byte limit')
      let row: RawRow
      try { row = rawRowSchema.parse(JSON.parse(line)) } catch { reject('raw row is invalid') }
      yield row
    }
  } finally { lines.close(); input.destroy() }
}
function inWindow(raw: PublicCatalogRow, request: PublicCatalogApiArtifactManifest['request']): boolean {
  if (request.mode === 'full') return true
  const changedAt = publicCatalogApiChangeTimestamp(raw, request.source.family)
  return changedAt >= Date.parse(request.window!.fromInclusive) && changedAt < Date.parse(request.window!.toExclusive)
}
async function verifyFiles(artifact: PublicCatalogApiArtifact): Promise<void> {
  const { manifest, directory } = artifact
  validateRequest(manifest.request)
  if (manifest.request.window && Date.parse(manifest.request.window.toExclusive) > Date.parse(manifest.acquiredAt)) reject('window ends after acquisition')
  const manifestPath = await filePath(directory, 'manifest.json')
  if ((await fileHash(manifestPath)).sha256 !== artifact.sha256) reject('manifest changed after preflight')
  const rowsPath = await filePath(directory, manifest.rawRows.path)
  const rowsReceipt = await fileHash(rowsPath)
  if (rowsReceipt.sha256 !== manifest.rawRows.sha256 || rowsReceipt.bytes !== manifest.rawRows.bytes) reject('raw rows checksum or size differs')
  const input = rawRows(rowsPath)
  let sourceRows = 0
  let selectedRows = 0
  const pageFingerprints = new Set<string>()
  const expectedQueries = publicCatalogApiRequestQueries(manifest.request)
  const completedQueries = new Set<string>()
  let activeQuery: string | undefined
  let queryRows = 0
  let queryTotal = 0
  let queryPage = 0
  try {
    for (let index = 0; index < manifest.pages.length; index += 1) {
      const page = manifest.pages[index]!
      if (page.pageNumber !== index + 1 || page.path !== `pages/page-${String(index + 1).padStart(8, '0')}.json`) reject('page order is invalid')
      if (page.requestUrl !== publicUrl(page.requestUrl, manifest.request.source.family === 'sbiz')) reject('page URL contains credentials')
      const path = await filePath(directory, page.path)
      const receipt = await fileHash(path)
      if (receipt.sha256 !== page.sha256 || receipt.bytes !== page.bytes) reject('page checksum or size differs')
      const parsed = parsePublicCatalogApiResponse(await utf8File(path))
      if (parsed.totalCount !== page.totalCount || parsed.rows.length !== page.sourceRows) reject('page counts differ')
      const pageQuery = new URL(page.requestUrl)
      if (pageQuery.origin !== new URL(manifest.request.endpoint).origin) reject('page origin differs from request')
      const remotePage = Number(pageQuery.searchParams.get('pageNo') ?? pageQuery.searchParams.get('page'))
      const remotePageSize = Number(pageQuery.searchParams.get('numOfRows') ?? pageQuery.searchParams.get('perPage'))
      if (remotePageSize !== manifest.request.pageSize) reject('query page size differs')
      pageQuery.searchParams.delete('pageNo')
      pageQuery.searchParams.delete('page')
      pageQuery.searchParams.delete('numOfRows')
      pageQuery.searchParams.delete('perPage')
      const query = pageQuery.toString()
      if (query !== activeQuery) {
        if (activeQuery !== undefined) {
          if (queryRows !== queryTotal) reject('query pages are incomplete')
          completedQueries.add(activeQuery)
        }
        if (completedQueries.has(query)) reject('query page order is invalid')
        const expected = expectedQueries.next()
        if (expected.done || expected.value !== query) reject('query partition or window coverage differs')
        activeQuery = query
        queryRows = 0
        queryTotal = page.totalCount
        queryPage = 0
      }
      queryPage += 1
      if (remotePage !== queryPage || parsed.pageNumber !== undefined && parsed.pageNumber !== queryPage ||
        page.totalCount !== queryTotal || parsed.rows.length > manifest.request.pageSize) reject('query pagination differs')
      if (queryRows === queryTotal && queryPage > 1) reject('query contains pages after completion')
      queryRows += parsed.rows.length
      if (queryRows > queryTotal || queryRows < queryTotal && parsed.rows.length !== manifest.request.pageSize) reject('query pages are incomplete')
      const fingerprint = `${query}:${digest(JSON.stringify(parsed.rows))}`
      if (parsed.rows.length > 0 && pageFingerprints.has(fingerprint)) reject('page repeats an earlier response')
      pageFingerprints.add(fingerprint)
      let selected = 0
      let first: number | null = null
      let last: number | null = null
      for (const raw of parsed.rows) {
        sourceRows += 1
        if (!inWindow(raw, manifest.request)) continue
        const stored = await input.next()
        if (stored.done || stored.value.rowNumber !== sourceRows || JSON.stringify(stored.value.rawRow) !== JSON.stringify(raw)) {
          reject('raw row content, order or selected coverage differs from source pages')
        }
        selected += 1
        selectedRows += 1
        first ??= sourceRows
        last = sourceRows
      }
      if (selected !== page.selectedRows || first !== page.firstRowNumber || last !== page.lastRowNumber) reject('selected page row range differs')
    }
    if (queryRows !== queryTotal || !expectedQueries.next().done) reject('query pages are incomplete')
    if (!(await input.next()).done || sourceRows !== manifest.sourceRows || selectedRows !== manifest.rawRows.count ||
      selectedRows !== manifest.rowCount) reject('artifact row count differs')
  } finally { await input.return(undefined) }
}
export async function verifyPublicCatalogApiArtifact(artifact: PublicCatalogApiArtifact): Promise<void> {
  await verifyFiles(artifact)
}
export async function readPublicCatalogApiArtifact(directory: string): Promise<PublicCatalogApiArtifact> {
  if (!isAbsolute(directory)) reject('directory must be absolute')
  const ownedDirectory = await realpath(directory)
  try {
    await lstat(join(ownedDirectory, 'incomplete.json'))
    reject('acquisition is incomplete')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const path = await filePath(ownedDirectory, 'manifest.json')
  if ((await lstat(path)).size > 64 * 1024 ** 2) reject('manifest exceeds byte limit')
  const contents = await utf8File(path)
  let manifest: PublicCatalogApiArtifactManifest
  try { manifest = manifestSchema.parse(JSON.parse(contents)) as PublicCatalogApiArtifactManifest } catch { reject('complete manifest is missing or invalid') }
  const artifact: PublicCatalogApiArtifact = Object.freeze({ directory: ownedDirectory, sha256: digest(contents),
    manifest: immutable(manifest), verify: () => verifyFiles(artifact) })
  await artifact.verify()
  return artifact
}
export async function capturePublicCatalogApiArtifact(options: Readonly<{
  directory: string; api: PublicCatalogApiOptions
}>): Promise<PublicCatalogApiArtifact> {
  if (!isAbsolute(options.directory)) reject('directory must be absolute')
  const directory = resolve(options.directory)
  const request = artifactRequest(options.api)
  validateRequest(request)
  await mkdir(dirname(directory), { recursive: true, mode: 0o700 })
  await mkdir(directory, { mode: 0o700 })
  await mkdir(join(directory, 'pages'), { mode: 0o700 })
  const acquiredAt = new Date().toISOString()
  const pages: PublicCatalogApiArtifactManifest['pages'] = []
  const hash = createHash('sha256')
  let bytes = 0
  let count = 0
  let sourceRows = 0
  let priorRow = 0
  let phase = 'capture'
  const output = await open(join(directory, 'rows.ndjson'), 'wx', 0o600)
  try {
    for await (const page of collectPublicCatalogApiPages(options.api)) {
      if (page.pageNumber !== pages.length + 1) reject('captured page order is invalid')
      const responseBytes = Buffer.byteLength(page.responseText)
      if (responseBytes > publicCatalogApiResponseMaxBytes || digest(page.responseText) !== page.sha256) reject('captured page checksum or size differs')
      const path = `pages/page-${String(page.pageNumber).padStart(8, '0')}.json`
      const response = await open(join(directory, path), 'wx', 0o600)
      try { await response.writeFile(page.responseText, 'utf8'); await response.sync() } finally { await response.close() }
      const parsed = parsePublicCatalogApiResponse(page.responseText)
      sourceRows += parsed.rows.length
      const lines: string[] = []
      for (const row of page.rows) {
        if (row.rowNumber <= priorRow) reject('captured rows are unordered')
        priorRow = row.rowNumber
        const line = JSON.stringify({ rowNumber: row.rowNumber, rawRow: row.rawRow }) + '\n'
        lines.push(line)
      }
      const batch = lines.join('')
      if (batch !== '') await output.writeFile(batch, 'utf8')
      hash.update(batch)
      bytes += Buffer.byteLength(batch)
      count += page.rows.length
      pages.push({ path, pageNumber: page.pageNumber, requestUrl: publicUrl(page.requestUrl, request.source.family === 'sbiz'), sha256: page.sha256,
        bytes: responseBytes, totalCount: page.totalCount, receivedAt: page.receivedAt, sourceRows: parsed.rows.length,
        selectedRows: page.rows.length, firstRowNumber: page.rows[0]?.rowNumber ?? null,
        lastRowNumber: page.rows.at(-1)?.rowNumber ?? null })
    }
    phase = 'completion'
    await output.sync()
    await output.close()
    const manifest = manifestSchema.parse({ schemaVersion: 'public-catalog-api-artifact.v1', status: 'complete', request,
      acquiredAt, completedAt: new Date().toISOString(), pages, sourceRows, rowCount: count,
      rawRows: { path: 'rows.ndjson', sha256: hash.digest('hex'), bytes, count } }) as PublicCatalogApiArtifactManifest
    const manifestFile = await open(join(directory, 'manifest.json'), 'wx', 0o600)
    try { await manifestFile.writeFile(JSON.stringify(manifest, null, 2) + '\n', 'utf8'); await manifestFile.sync() } finally { await manifestFile.close() }
    return await readPublicCatalogApiArtifact(directory)
  } catch (error) {
    await output.close().catch(() => undefined)
    const incomplete = await open(join(directory, 'incomplete.json'), 'wx', 0o600)
    try { await incomplete.writeFile(JSON.stringify({ schemaVersion: 'public-catalog-api-artifact.v1', status: 'incomplete',
      request, acquiredAt, failedAt: new Date().toISOString(), phase, receivedPages: pages.length, sourceRows,
      selectedRows: count }) + '\n', 'utf8'); await incomplete.sync() } finally { await incomplete.close() }
    throw error
  }
}
export async function* replayPublicCatalogApiArtifact(artifact: PublicCatalogApiArtifact) {
  await artifact.verify()
  const source = artifact.manifest.request.source as PublicCatalogSource
  for await (const row of rawRows(await filePath(artifact.directory, artifact.manifest.rawRows.path))) {
    yield { rowNumber: row.rowNumber, result: normalizePublicCatalogRow(row.rawRow, source) }
  }
}
