import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const portal = 'https://www.data.go.kr'
const licenseUrl = `${portal}/ugs/selectPortalPolicyView.do`
const commonFields = ['RDNMADR', 'LNMADR', 'LATITUDE', 'LONGITUDE', 'INSTITUTION_NM',
  'REFERENCE_DATE', 'INSTT_CODE', 'INSTT_NM']
const pageSize = 10_000
const gridLimit = 50_000

export const standardSources = Object.freeze({
  museums: { sourceKey: 'kr-museums', datasetId: '15017323', fields: ['FCLTY_NM', 'FCLTY_TYPE', ...commonFields] },
  'city-parks': { sourceKey: 'kr-city-parks', datasetId: '15012890', fields: ['MANAGE_NO', 'PARK_NM', 'PARK_SE', ...commonFields] },
  tourism: { sourceKey: 'kr-tourism', datasetId: '15021141', fields: ['TRRSRT_NM', 'TRRSRT_SE', ...commonFields] },
  libraries: { sourceKey: 'kr-libraries-standard', datasetId: '15013109', publicationReviewRequired: true,
    fields: ['LBRRY_NM', 'LBRRY_SE', 'CTPRVN_NM', 'SIGNGU_NM', 'RDNMADR', 'LATITUDE', 'LONGITUDE',
      'REFERENCE_DATE', 'INSTT_CODE', 'INSTT_NM'] },
  forests: { sourceKey: 'kr-forests', datasetId: '15013111', fields: ['RCRFRST_NM', 'RCRFRST_TYPE', 'CTPRVN_NM',
    ...commonFields.filter((field) => field !== 'LNMADR')] },
})

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

async function fetchJson(url, fetchImpl) {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error(`Official download failed: HTTP ${response.status}`)
  const raw = await response.text()
  try { return { raw, value: JSON.parse(raw), url: url.toString() } }
  catch { throw new Error('Official download did not return valid JSON') }
}

function validateHeader(header, source) {
  if (!Number.isSafeInteger(header?.totalCount) || header.totalCount < 1) {
    throw new Error('Official dataset is empty or has an invalid totalCount')
  }
  if (header.totalCount > gridLimit) throw new Error('Dataset exceeds the official 50,000-row grid limit; use its approved API')
  const columns = header.tableVO?.colNmList
  if (!Array.isArray(columns) || columns.length === 0 || !columns.every((field) => /^[A-Z][A-Z0-9_]*$/.test(field))
    || typeof header.tableVO?.svcTableNm !== 'string' || !/^[a-z][a-z0-9_]*$/.test(header.tableVO.svcTableNm)) {
    throw new Error('Official dataset header is invalid')
  }
  const available = new Set(header.columList?.map((field) => field.columCode))
  if (!source.fields.every((field) => available.has(field))) throw new Error('Official basic-fact fields changed')
}

export async function collectStandardData(sourceName, { fetchImpl = fetch } = {}) {
  const source = standardSources[sourceName]
  if (!source) throw new Error(`Unknown standard source: ${sourceName}`)
  const headerUrl = `${portal}/download/columList.json?pk=${source.datasetId}&ext=CSV`
  const initial = await fetchJson(headerUrl, fetchImpl)
  validateHeader(initial.value, source)
  const header = initial.value
  const pages = []
  const rows = []
  const fingerprints = new Set()
  const pageFingerprints = new Set()
  let rawRowCount = 0
  let exactDuplicateRows = 0
  const pageCount = Math.ceil(header.totalCount / pageSize)

  for (let page = 1; page <= pageCount; page += 1) {
    const url = new URL(`${portal}/download/standard.json`)
    url.searchParams.set('publicDataPk', source.datasetId)
    const requestFields = sourceName === 'libraries'
      ? source.fields.filter((field) => header.tableVO.colNmList.includes(field))
      : header.tableVO.colNmList
    for (const field of requestFields) url.searchParams.append('colNmList', field)
    url.searchParams.set('totalCount', String(header.totalCount))
    url.searchParams.set('svcTableNm', header.tableVO.svcTableNm)
    url.searchParams.set('perPage', String(pageSize))
    url.searchParams.set('page', String(page))
    const result = await fetchJson(url, fetchImpl)
    const expected = Math.min(pageSize, header.totalCount - rawRowCount)
    if (!Array.isArray(result.value) || result.value.length !== expected) {
      throw new Error(`Page ${page} is empty, incomplete, or has an unexpected row count`)
    }
    const identifiedRows = result.value.map((row) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`Page ${page} contains an invalid row`)
      const fingerprint = sha256(JSON.stringify(Object.keys(row).sort().map((key) => [key, row[key]])))
      return { row, fingerprint }
    })
    const pageFingerprint = sha256(identifiedRows.map(({ fingerprint }) => fingerprint).sort().join('\n'))
    if (pageFingerprints.has(pageFingerprint)) throw new Error(`Page ${page} repeats an entire previous page`)
    pageFingerprints.add(pageFingerprint)
    rawRowCount += result.value.length
    for (const { row, fingerprint } of identifiedRows) {
      if (fingerprints.has(fingerprint)) { exactDuplicateRows += 1; continue }
      fingerprints.add(fingerprint)
      rows.push(row)
    }
    pages.push({ ...result, page, rowCount: result.value.length })
  }

  const final = await fetchJson(headerUrl, fetchImpl)
  validateHeader(final.value, source)
  if (final.value.totalCount !== header.totalCount || rawRowCount !== header.totalCount
    || final.value.tableVO.svcTableNm !== header.tableVO.svcTableNm
    || JSON.stringify(final.value.tableVO.colNmList) !== JSON.stringify(header.tableVO.colNmList)) {
    throw new Error('Official totalCount or schema changed while downloading; snapshot is incomplete')
  }
  return { source, rows, pages, initial, final, rawRowCount, exactDuplicateRows }
}

function csvCell(value) {
  const text = value == null ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function privateOutputPath(output) {
  if (!output || !path.isAbsolute(output)) throw new Error('--output must be an absolute private directory')
  const resolved = path.resolve(output)
  const repositoryRoot = path.resolve(import.meta.dirname, '..')
  const relative = path.relative(repositoryRoot, resolved)
  if (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)
    && relative.split(path.sep)[0] !== '.runtime') {
    throw new Error('Inside this repository, downloads must stay under ignored .runtime/')
  }
  return resolved
}

export async function downloadStandardData(sourceName, output, options) {
  const outputRoot = privateOutputPath(output)
  const acquiredAt = new Date().toISOString()
  const collected = await collectStandardData(sourceName, options)
  const { source, rows, pages, initial, final, rawRowCount, exactDuplicateRows } = collected
  const directory = path.join(outputRoot, source.sourceKey, `${acquiredAt.replaceAll(':', '-')}-${randomUUID()}`)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const files = []
  async function save(name, contents, extra = {}) {
    await writeFile(path.join(directory, name), contents, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    files.push({ path: name, sha256: sha256(contents), bytes: Buffer.byteLength(contents), ...extra })
  }
  await save('header-before.json', initial.raw, { url: initial.url })
  for (const page of pages) await save(`page-${page.page}.json`, page.raw,
    { url: page.url, rowCount: page.rowCount })
  await save('header-after.json', final.raw, { url: final.url })
  const csvName = `${source.sourceKey}.csv`
  const csv = [source.fields.join(','), ...rows.map((row) => source.fields.map((field) => csvCell(row[field])).join(','))].join('\r\n') + '\r\n'
  await save(csvName, csv)
  const basisDates = [...new Set(rows.map((row) => row.REFERENCE_DATE).filter((value) => typeof value === 'string' && value))].sort()
  const manifest = {
    status: 'complete', sourceKey: source.sourceKey, datasetId: source.datasetId,
    sourceUrl: `${portal}/data/${source.datasetId}/standard.do`, acquiredAt,
    parserVersion: 'korean-standard-download.v1', expectedRows: initial.value.totalCount,
    downloadedRows: rawRowCount, rawRowCount, uniqueRowCount: rows.length, exactDuplicateRows,
    pageCount: pages.length, pageSize, basisDates,
    csvPath: csvName, encoding: 'UTF-8', fields: source.fields,
    rights: { licenseUrl, scope: 'basic-facts-only', attribution: '공공데이터포털 및 각 행 제공기관',
      ...(source.publicationReviewRequired ? { publicationReviewRequired: true } : {}),
      excludedFromCsv: ['description', 'photos', 'phone', 'personal-information'] },
    files,
    verification: { countAndSchemaUnchanged: true, repeatedPages: 0,
      limitation: 'The public grid does not guarantee an immutable snapshot; reconcile later full downloads.' },
  }
  const manifestPath = path.join(directory, 'manifest.json')
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  return { sourceKey: source.sourceKey, rowCount: rows.length, rawRowCount, exactDuplicateRows,
    csvPath: path.join(directory, csvName), manifestPath }
}

async function main() {
  const { values } = parseArgs({ options: {
    source: { type: 'string', default: 'all' }, output: { type: 'string' }, help: { type: 'boolean', default: false },
  } })
  if (values.help) {
    console.log('Usage: node scripts/download-korean-standard-data.mjs --source museums|city-parks|tourism|forests|libraries|all --output <absolute private directory>\nDownloads official anonymous nationwide JSON, basic-fact UTF-8 CSV and checksum manifests. No credentials or database writes.')
    return
  }
  privateOutputPath(values.output)
  const sources = values.source === 'all' ? Object.keys(standardSources) : [values.source]
  if (!sources.every((source) => standardSources[source])) throw new Error(`Unknown standard source: ${values.source}`)
  for (const source of sources) console.log(JSON.stringify(await downloadStandardData(source, values.output)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1 })
}
