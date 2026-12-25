import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  PublicCatalogDataError,
  type PublicCatalogFileReceipt,
  type PublicCatalogSource,
} from '../../domain/public-catalog.js'
import { parsePublicCatalogCsv, type PublicCatalogCsvEncoding } from './csv.js'
import { normalizePublicCatalogRow } from './normalizers.js'

function sourceUrlForReceipt(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const url = new URL(value)
  url.username = ''
  url.password = ''
  for (const key of [...url.searchParams.keys()]) {
    if (/key|token|secret|password|signature|authorization/i.test(key)) url.searchParams.delete(key)
  }
  return url.toString()
}

export async function checksumPublicCatalogFile(
  options: Readonly<{ path: string; sourceUrl?: string; acquiredAt?: string }>,
): Promise<PublicCatalogFileReceipt> {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of createReadStream(options.path)) {
    hash.update(chunk as Buffer)
    bytes += (chunk as Buffer).byteLength
  }
  const sourceUrl = sourceUrlForReceipt(options.sourceUrl)
  return {
    path: resolve(options.path), sha256: hash.digest('hex'), bytes,
    acquiredAt: options.acquiredAt ?? new Date().toISOString(),
    ...(sourceUrl === undefined ? {} : { sourceUrl }),
  }
}

export async function* readPublicCatalogCsvFile(options: Readonly<{
  path: string
  encoding: PublicCatalogCsvEncoding
  source: PublicCatalogSource
}>) {
  for await (const row of parsePublicCatalogCsv(createReadStream(options.path), { encoding: options.encoding })) {
    yield { rowNumber: row.rowNumber, result: normalizePublicCatalogRow(row.row, options.source) }
  }
}

export async function downloadPublicCatalogFile(options: Readonly<{
  url: string
  path: string
  fetcher?: typeof fetch
  signal?: AbortSignal
  maxBytes?: number
  expectedSha256?: string
}>): Promise<PublicCatalogFileReceipt> {
  const url = new URL(options.url)
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    throw new PublicCatalogDataError('Public file URL must use HTTPS without embedded credentials')
  }
  const destination = resolve(options.path)
  const response = await (options.fetcher ?? fetch)(url, {
    signal: options.signal ?? AbortSignal.timeout(300_000), redirect: 'follow',
  })
  if (!response.ok || response.body === null) throw new PublicCatalogDataError(`Public file download failed with HTTP ${response.status}`)
  if (/text\/html/i.test(response.headers.get('content-type') ?? '')) {
    throw new PublicCatalogDataError('Public file download returned an HTML page')
  }
  const maxBytes = options.maxBytes ?? 10 * 1024 ** 3
  const hash = createHash('sha256')
  let bytes = 0
  let created = false
  await mkdir(dirname(destination), { recursive: true })
  const output = createWriteStream(destination, { flags: 'wx' })
  output.once('open', () => { created = true })
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.byteLength
      if (bytes > maxBytes) {
        callback(new PublicCatalogDataError('Public file exceeds configured download limit'))
        return
      }
      hash.update(chunk)
      callback(null, chunk)
    },
  })
  try {
    await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), meter, output)
    const sha256 = hash.digest('hex')
    if (options.expectedSha256 !== undefined && sha256 !== options.expectedSha256) {
      throw new PublicCatalogDataError('Public file checksum differs from expected receipt')
    }
    const etag = response.headers.get('etag') ?? undefined
    const lastModified = response.headers.get('last-modified') ?? undefined
    return {
      path: destination, sourceUrl: sourceUrlForReceipt(options.url)!, sha256, bytes,
      acquiredAt: new Date().toISOString(),
      ...(etag === undefined ? {} : { etag }), ...(lastModified === undefined ? {} : { lastModified }),
    }
  } catch (error) {
    if (created) await unlink(destination).catch(() => undefined)
    throw error
  }
}
