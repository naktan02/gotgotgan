import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  capturePublicCatalogApiArtifact, readPublicCatalogApiArtifact, replayPublicCatalogApiArtifact,
  type PublicCatalogApiArtifact,
} from '../adapters/public-catalog/api-artifacts.js'
import type { PublicCatalogApiOptions } from '../adapters/public-catalog/api.js'
import * as normalizers from '../adapters/public-catalog/normalizers.js'
import type { PublicCatalogRow, PublicCatalogSource } from '../domain/public-catalog.js'

const source: PublicCatalogSource = { sourceKey: 'kr-restaurants', family: 'localdata', serviceId: '07_24_04_P',
  rights: { profileKey: 'korean-public-basic.v1', licenseUrl: 'https://www.data.go.kr/data/15045016/fileData.do' } }
const secret = 'artifact-fixture-service-secret'
const window = { fromInclusive: '2020-01-01T00:00:00.000Z', toExclusive: '2020-01-02T00:00:00.000Z' }
const roots: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const directory of roots.splice(0)) {
    if (dirname(resolve(directory)) !== resolve(tmpdir()) || !basename(directory).startsWith('gotgotgan-public-api-artifact-')) {
      throw new Error('Refuse to remove a directory not created by this fixture')
    }
    await rm(directory, { recursive: true, force: true })
  }
})
async function directory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gotgotgan-public-api-artifact-'))
  roots.push(root)
  return join(root, 'capture')
}
const row = (id: string, changed = '20200101100000'): PublicCatalogRow => ({
  OPN_ATMY_GRP_CD: '111', MNG_NO: id, BPLC_NM: `식당 ${id}`, ROAD_NM_ADDR: `서울특별시 중구 ${id}`,
  DAT_UPDT_PNT: changed, UPTAE_NM: '한식', extraUnnormalizedField: `preserved-${id}`,
})
function response(rows: readonly PublicCatalogRow[], totalCount: number, pageNo: number, numOfRows: number): Response {
  return new Response(JSON.stringify({ response: { header: { resultCode: '00' },
    body: { items: { item: rows }, totalCount, pageNo, numOfRows } } }), { headers: { 'content-type': 'application/json' } })
}
function options(rows: readonly PublicCatalogRow[], extras: Partial<PublicCatalogApiOptions> = {}): PublicCatalogApiOptions {
  const pageSize = extras.pageSize ?? 2
  return { source, endpoint: 'https://apis.data.go.kr/1741000/general_restaurants', serviceKey: secret,
    mode: 'full', pageSize,
    fetcher: async input => {
      const url = new URL(String(input))
      expect(url.searchParams.get('serviceKey')).toBe(secret)
      const page = Number(url.searchParams.get('pageNo'))
      return response(rows.slice((page - 1) * pageSize, page * pageSize), rows.length, page, pageSize)
    }, ...extras }
}
async function values(artifact: PublicCatalogApiArtifact) {
  const result = []
  for await (const value of replayPublicCatalogApiArtifact(artifact)) result.push(value)
  return result
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
async function changeManifest(directory: string, change: (manifest: Record<string, any>) => void) {
  const path = join(directory, 'manifest.json')
  const manifest = JSON.parse(await readFile(path, 'utf8')) as Record<string, any>
  change(manifest)
  await writeFile(path, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
}
async function replaceRows(artifact: PublicCatalogApiArtifact, lines: readonly unknown[]) {
  const contents = lines.map(line => JSON.stringify(line) + '\n').join('')
  await writeFile(join(artifact.directory, 'rows.ndjson'), contents, 'utf8')
  await changeManifest(artifact.directory, manifest => {
    manifest.rawRows.sha256 = hash(contents)
    manifest.rawRows.bytes = Buffer.byteLength(contents)
  })
}

describe('public catalog API artifacts', () => {
  it('captures each received response once, excludes credentials, and replays without fetching', async () => {
    const input = options([row('1'), row('2'), row('3')], { municipalityCode: '111' })
    const fetcher = vi.fn(input.fetcher!)
    const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(), api: { ...input, fetcher } })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(artifact.manifest).toMatchObject({ status: 'complete', sourceRows: 3, rowCount: 3,
      rawRows: { path: 'rows.ndjson', count: 3 }, request: { mode: 'full', municipalityCode: '111', source } })
    expect(artifact.manifest.pages.map(page => [page.sourceRows, page.selectedRows, page.firstRowNumber, page.lastRowNumber]))
      .toEqual([[2, 2, 1, 2], [1, 1, 3, 3]])
    const manifest = await readFile(join(artifact.directory, 'manifest.json'), 'utf8')
    expect(manifest).not.toContain(secret)
    expect(manifest).not.toContain('serviceKey')
    expect(manifest).not.toContain('fetcher')
    expect(manifest).not.toContain('signal')
    const reopened = await readPublicCatalogApiArtifact(artifact.directory)
    expect(reopened.sha256).toBe(artifact.sha256)
    expect((await values(reopened)).map(item => item.result)).toMatchObject([
      { outcome: 'accepted', record: { externalId: '07_24_04_P:111:1', name: '식당 1' } },
      { outcome: 'accepted', record: { externalId: '07_24_04_P:111:2', name: '식당 2' } },
      { outcome: 'accepted', record: { externalId: '07_24_04_P:111:3', name: '식당 3' } },
    ])
    expect(fetcher).toHaveBeenCalledTimes(2)
    await artifact.verify()
    await expect(capturePublicCatalogApiArtifact({ directory: artifact.directory, api: { ...input, fetcher } })).rejects.toThrow()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('stores raw rows and uses the current normalizer rather than captured normalized results', async () => {
    const original = normalizers.normalizePublicCatalogRow
    const spy = vi.spyOn(normalizers, 'normalizePublicCatalogRow').mockImplementation((raw, selected) => {
      const result = original(raw, selected)
      return result.outcome === 'accepted' ? { outcome: 'accepted', record: { ...result.record, name: 'stale captured result' } } : result
    })
    const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(), api: options([row('1')]) })
    spy.mockRestore()
    expect(await readFile(join(artifact.directory, 'rows.ndjson'), 'utf8')).toContain('extraUnnormalizedField')
    expect(await readFile(join(artifact.directory, 'rows.ndjson'), 'utf8')).not.toContain('stale captured result')
    expect((await values(artifact))[0]?.result).toMatchObject({ outcome: 'accepted', record: { name: '식당 1' } })
  })

  it('creates nested parents and preserves exact NDJSON bytes, count and digest across page batches', async () => {
    const input = [row('1'), row('2'), row('3'), row('4'), row('5')]
    const target = join(await directory(), 'new-source', 'new-window', 'artifact')
    const artifact = await capturePublicCatalogApiArtifact({ directory: target, api: options(input) })
    const expected = input.map((rawRow, index) => JSON.stringify({ rowNumber: index + 1, rawRow }) + '\n').join('')
    const contents = await readFile(join(target, 'rows.ndjson'), 'utf8')
    expect(contents).toBe(expected)
    expect(artifact.manifest.rawRows).toMatchObject({ count: 5, bytes: Buffer.byteLength(expected), sha256: hash(expected) })
    expect(artifact.manifest.pages).toHaveLength(3)
    expect((await values(artifact)).map(value => value.rowNumber)).toEqual([1, 2, 3, 4, 5])
    await expect(capturePublicCatalogApiArtifact({ directory: target, api: options(input) })).rejects.toThrow()
    expect(await readFile(join(target, 'rows.ndjson'), 'utf8')).toBe(expected)
  })

  it.each([
    ['fromInclusive', '2020-01-01T00:00:00.000001Z'],
    ['toExclusive', '2020-01-02T00:00:00.000000001Z'],
    ['fromInclusive', '2020-01-01T09:00:00.000001+09:00'],
  ] as const)('rejects nonzero fractional %s boundary before capture and when reading a modified manifest', async (boundary, instant) => {
    const target = await directory()
    const fetcher = vi.fn(options([]).fetcher!)
    const invalidWindow = { ...window, [boundary]: instant }
    await expect(capturePublicCatalogApiArtifact({ directory: target,
      api: options([], { mode: 'changes', window: invalidWindow, fetcher }) })).rejects.toThrow('precision')
    expect(fetcher).not.toHaveBeenCalled()
    const artifact = await capturePublicCatalogApiArtifact({ directory: target,
      api: options([], { mode: 'changes', window }) })
    await changeManifest(target, manifest => { manifest.request.window[boundary] = instant })
    await expect(readPublicCatalogApiArtifact(artifact.directory)).rejects.toThrow('precision')
  })

  it('accepts optional fractional zeros as whole-second instants', async () => {
    const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(), api: options([], {
      mode: 'changes', window: { fromInclusive: '2020-01-01T00:00:00.000000Z', toExclusive: '2020-01-02T09:00:00.000000000+09:00' },
    }) })
    expect(artifact.manifest.rowCount).toBe(0)
    expect(await values(artifact)).toEqual([])
  })

  it.each([{ rows: [] }, { rows: [row('old', '20191231100000')] }])('keeps valid zero selected-row change receipts: $rows', async ({ rows }) => {
    const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(),
      api: options(rows, { mode: 'changes', window }) })
    expect(artifact.manifest.sourceRows).toBe(rows.length)
    expect(artifact.manifest.rowCount).toBe(0)
    expect(artifact.manifest.rawRows).toMatchObject({ count: 0, bytes: 0, sha256: hash('') })
    expect(artifact.manifest.pages[0]).toMatchObject({ selectedRows: 0, firstRowNumber: null, lastRowNumber: null })
    expect(await values(artifact)).toEqual([])
  })

  it('preserves filtered-out source rows and their global ordinal positions', async () => {
    const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(), api: options([
      row('old', '20191231100000'), row('inside'), row('future', '20200102100000'),
    ], { mode: 'changes', window }) })
    expect(artifact.manifest.sourceRows).toBe(3)
    expect(artifact.manifest.rowCount).toBe(1)
    expect((await values(artifact)).map(value => value.rowNumber)).toEqual([2])
    expect(await readFile(join(artifact.directory, artifact.manifest.pages[1]!.path), 'utf8')).toContain('future')
  })

  it('preserves incomplete evidence after a later-page failure and refuses replay', async () => {
    const target = await directory()
    const fetcher = vi.fn<typeof fetch>(async input => {
      const page = Number(new URL(String(input)).searchParams.get('pageNo'))
      return page === 1 ? response([row('1'), row('2')], 3, 1, 2) : new Response('', { status: 500 })
    })
    await expect(capturePublicCatalogApiArtifact({ directory: target, api: options([], { fetcher }) })).rejects.toThrow('HTTP status 500')
    await expect(readFile(join(target, 'manifest.json'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(JSON.parse(await readFile(join(target, 'incomplete.json'), 'utf8'))).toMatchObject({ status: 'incomplete', receivedPages: 1 })
    expect(await readFile(join(target, 'incomplete.json'), 'utf8')).not.toContain(secret)
    expect(await readFile(join(target, 'pages/page-00000001.json'), 'utf8')).toContain('식당 1')
    await expect(readPublicCatalogApiArtifact(target)).rejects.toThrow('incomplete')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('refuses repeated source pages instead of accepting an apparently complete count', async () => {
    const target = await directory()
    const fetcher: typeof fetch = async input => response([row('1'), row('2')], 4,
      Number(new URL(String(input)).searchParams.get('pageNo')), 2)
    await expect(capturePublicCatalogApiArtifact({ directory: target, api: options([], { fetcher }) })).rejects.toThrow('repeated')
    await expect(readPublicCatalogApiArtifact(target)).rejects.toThrow('incomplete')
  })

  it.each(['page-modified', 'page-missing', 'rows-modified', 'rows-missing', 'manifest-modified'])(
    'rejects %s before staging and through the retained verification callback', async fault => {
      const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(), api: options([row('1')]) })
      const page = join(artifact.directory, artifact.manifest.pages[0]!.path)
      const rows = join(artifact.directory, 'rows.ndjson')
      if (fault === 'page-modified') await writeFile(page, '{}', 'utf8')
      if (fault === 'page-missing') await unlink(page)
      if (fault === 'rows-modified') await writeFile(rows, '{}\n', 'utf8')
      if (fault === 'rows-missing') await unlink(rows)
      if (fault === 'manifest-modified') await changeManifest(artifact.directory, manifest => { manifest.rowCount = 2 })
      await expect(artifact.verify()).rejects.toThrow()
      await expect(readPublicCatalogApiArtifact(artifact.directory)).rejects.toThrow()
    },
  )

  it.each(['escape', 'secret-field', 'order', 'count', 'page-size'])('rejects invalid manifest %s', async fault => {
    const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(), api: options([row('1')]) })
    await changeManifest(artifact.directory, manifest => {
      if (fault === 'escape') manifest.pages[0].path = '../outside.json'
      if (fault === 'secret-field') manifest.request.serviceKey = secret
      if (fault === 'order') manifest.pages[0].pageNumber = 2
      if (fault === 'count') manifest.rawRows.count = 2
      if (fault === 'page-size') {
        const url = new URL(manifest.pages[0].requestUrl)
        url.searchParams.set('numOfRows', '1')
        manifest.pages[0].requestUrl = url.toString()
      }
    })
    await expect(readPublicCatalogApiArtifact(artifact.directory)).rejects.toThrow()
  })

  it.each(['wrong-raw-row', 'wrong-ordinal', 'omitted-row'])('rejects self-consistent rows hashes with %s', async fault => {
    const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(), api: options([row('1'), row('2')]) })
    const lines = (await readFile(join(artifact.directory, 'rows.ndjson'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    if (fault === 'wrong-raw-row') lines[0].rawRow.BPLC_NM = 'forged'
    if (fault === 'wrong-ordinal') lines[0].rowNumber = 2
    if (fault === 'omitted-row') lines.splice(0, 1)
    await replaceRows(artifact, lines)
    await expect(readPublicCatalogApiArtifact(artifact.directory)).rejects.toThrow('raw row')
  })

  it('rejects a self-consistent manifest that omits the last remote page', async () => {
    const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(), api: options([row('1'), row('2'), row('3')]) })
    await replaceRows(artifact, [{ rowNumber: 1, rawRow: row('1') }, { rowNumber: 2, rawRow: row('2') }])
    await changeManifest(artifact.directory, manifest => {
      manifest.pages = [manifest.pages[0]]
      manifest.sourceRows = 2
      manifest.rowCount = 2
      manifest.rawRows.count = 2
    })
    await expect(readPublicCatalogApiArtifact(artifact.directory)).rejects.toThrow('incomplete')
  })

  it('proves every TourAPI calendar-date visibility query even when all responses contain zero rows', async () => {
    const tourSource: PublicCatalogSource = { ...source, sourceKey: 'kr-tourapi', family: 'tourapi' }
    const fetcher: typeof fetch = async () => response([], 0, 1, 2)
    const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(),
      api: options([], { source: tourSource, mode: 'changes', window, fetcher }) })
    expect(artifact.manifest.pages).toHaveLength(4)
    expect(artifact.manifest.rowCount).toBe(0)
    expect(artifact.manifest.pages.map(page => {
      const url = new URL(page.requestUrl)
      return [url.searchParams.get('modifiedtime'), url.searchParams.get('showflag')]
    })).toEqual([['20200101', '0'], ['20200101', '1'], ['20200102', '0'], ['20200102', '1']])
    await changeManifest(artifact.directory, manifest => { manifest.pages.pop() })
    await expect(readPublicCatalogApiArtifact(artifact.directory)).rejects.toThrow('incomplete')
  })

  it('keeps public shop date query keys while removing its ServiceKey', async () => {
    const shopSource: PublicCatalogSource = { sourceKey: 'kr-sbiz', family: 'sbiz', rights: source.rights }
    const fetcher: typeof fetch = async input => {
      expect(new URL(String(input)).searchParams.get('ServiceKey')).toBe(secret)
      return response([], 0, 1, 2)
    }
    const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(), api: options([], {
      source: shopSource, mode: 'changes', sbizDateQuery: 'on-date', fetcher,
      window: { fromInclusive: '2019-12-31T15:00:00.000Z', toExclusive: '2020-01-02T15:00:00.000Z' },
    }) })
    expect(artifact.manifest.pages.map(page => new URL(page.requestUrl).searchParams.get('key'))).toEqual(['20200101', '20200102'])
    expect(JSON.stringify(artifact.manifest)).not.toContain(secret)
    await artifact.verify()
  })

  it.each([
    ['localdata', 'contentTypeId', '39'],
    ['localdata', 'areaCode', '11'],
    ['tourapi', 'municipalityCode', '111'],
    ['localdata', 'sbizDateQuery', 'on-date'],
  ] as const)('rejects a rewritten %s manifest with ignored %s filter', async (family, filter, value) => {
    const selected: PublicCatalogSource = family === 'localdata' ? source : {
      sourceKey: 'kr-tourapi', family: 'tourapi', rights: source.rights,
    }
    const endpoint = family === 'localdata' ? 'https://apis.data.go.kr/1741000/general_restaurants'
      : 'https://apis.data.go.kr/B551011/KorService2'
    const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(),
      api: options([], { source: selected, endpoint }) })
    await changeManifest(artifact.directory, manifest => { manifest.request[filter] = value })
    await expect(readPublicCatalogApiArtifact(artifact.directory)).rejects.toThrow('filter is not supported')
  })

  it('rejects a manifest partition that differs from its actual captured request', async () => {
    const artifact = await capturePublicCatalogApiArtifact({ directory: await directory(),
      api: options([row('1')], { municipalityCode: '111' }) })
    await changeManifest(artifact.directory, manifest => { manifest.request.municipalityCode = '222' })
    await expect(readPublicCatalogApiArtifact(artifact.directory)).rejects.toThrow('partition')
  })
})
