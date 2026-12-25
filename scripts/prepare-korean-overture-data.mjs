import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export const overtureCsvHeaders = [
  'overtureId', 'overtureName', 'overtureAddress', 'overtureLatitude', 'overtureLongitude',
  'overtureCategory', 'overtureCountry', 'overtureOperatingStatus',
  'overtureSourceLicenseIds', 'overtureSourceDatasets', 'overtureSourceReferences',
]
const licenseUrl = 'https://docs.overturemaps.org/attribution/#places'
const text = (value) => typeof value === 'string' ? value.trim() : ''
const csvLine = (values) => values.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',') + '\n'

function privateOutputPath(output) {
  if (!output || !path.isAbsolute(output)) throw new Error('--output must be an absolute private directory')
  const resolved = path.resolve(output)
  const relative = path.relative(path.resolve(import.meta.dirname, '..'), resolved)
  if (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)
    && relative.split(path.sep)[0] !== '.runtime') throw new Error('Inside this repository, prepared data must stay under ignored .runtime/')
  return resolved
}

function sourceReferences(sources) {
  const references = new Map()
  for (const source of Array.isArray(sources) ? sources : []) {
    if (source === null || typeof source !== 'object') continue
    const dataset = text(source.dataset)
    if (!dataset) continue
    const recordId = text(source.record_id)
    const licenseId = text(source.license)
    const reference = { dataset, ...(recordId ? { recordId } : {}), ...(licenseId ? { licenseId } : {}) }
    references.set(JSON.stringify(reference), reference)
  }
  return [...references].sort(([left], [right]) => left.localeCompare(right)).map(([, reference]) => reference)
}

export function prepareOvertureFeature(feature) {
  if (feature?.type !== 'Feature' || feature.properties === null || typeof feature.properties !== 'object' || Array.isArray(feature.properties)) {
    throw new Error('Raw record is not a GeoJSON Feature with properties')
  }
  const properties = feature.properties
  const addresses = Array.isArray(properties.addresses) ? properties.addresses : []
  const countries = [...new Set(addresses.map((address) => text(address?.country).toUpperCase()).filter(Boolean))].sort()
  const classification = countries.includes('KR') ? 'KR' : countries.length ? 'other' : 'missing'
  const koreanAddresses = addresses.filter((address) => text(address?.country).toUpperCase() === 'KR')
  const address = text((koreanAddresses.find((item) => text(item?.freeform)) ?? koreanAddresses[0])?.freeform)
  const name = text(properties.names?.primary)
  const id = text(feature.id)
  const coordinates = feature.geometry?.type === 'Point' ? feature.geometry.coordinates : undefined
  const numericCoordinates = Array.isArray(coordinates) && coordinates.length >= 2
    && typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number'
    && Number.isFinite(coordinates[0]) && Number.isFinite(coordinates[1])
  const validCoordinates = numericCoordinates
    && coordinates[0] >= 124 && coordinates[0] <= 133 && coordinates[1] >= 32 && coordinates[1] <= 40
  const references = sourceReferences(properties.sources)
  const licenseIds = [...new Set(references.map((reference) => reference.licenseId).filter(Boolean))].sort()
  const datasets = [...new Set(references.map((reference) => reference.dataset))].sort()
  const row = [id, name, address, numericCoordinates ? coordinates[1] : '', numericCoordinates ? coordinates[0] : '',
    text(properties.taxonomy?.primary) || text(properties.basic_category), classification === 'KR' ? 'KR' : countries.join('|'),
    text(properties.operating_status), JSON.stringify(licenseIds), JSON.stringify(datasets), JSON.stringify(references)]
  return { classification, countries, row, issues: [
    ...(!id ? ['missing-source-identity'] : []), ...(!name ? ['missing-name'] : []),
    ...(!address ? ['missing-address'] : []), ...(!validCoordinates ? ['invalid-location'] : []),
    ...(!licenseIds.length || !datasets.length ? ['missing-source-provenance'] : []),
  ] }
}

async function* utf8Lines(input, hash) {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let pending = ''
  for await (const bytes of createReadStream(input)) {
    hash.update(bytes)
    pending += decoder.decode(bytes, { stream: true })
    let end
    while ((end = pending.indexOf('\n')) !== -1) {
      yield pending.slice(0, end)
      pending = pending.slice(end + 1)
    }
  }
  pending += decoder.decode()
  if (pending) yield pending
}

export async function prepareKoreanOvertureData({ input, output, sourceReceipt }) {
  if (!input || !path.isAbsolute(input) || !sourceReceipt || !path.isAbsolute(sourceReceipt)) {
    throw new Error('--input and --source-receipt must be absolute file paths')
  }
  const outputRoot = privateOutputPath(output)
  let originalReceipt
  let source
  try {
    originalReceipt = await readFile(sourceReceipt)
    source = JSON.parse(originalReceipt.toString('utf8'))
    if (source.status !== 'complete' || source.sourceKey !== 'overture' || !/^[a-f0-9]{64}$/.test(source.sha256 ?? '')
      || !Number.isSafeInteger(source.rows) || source.rows < 1 || typeof source.release !== 'string') {
      throw new Error('Source receipt must describe a complete checksummed Overture snapshot')
    }
  } catch (error) {
    throw Object.assign(new Error('Source receipt could not be validated', { cause: error }), { phase: 'source-receipt' })
  }
  const preparedAt = new Date().toISOString()
  const directory = path.join(outputRoot, 'kr-overture', `${preparedAt.replaceAll(':', '-')}-${randomUUID()}`)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const partialPath = path.join(directory, 'snapshot.csv.part')
  const csvPath = path.join(directory, 'snapshot.csv')
  const receiptPath = path.join(directory, 'receipt.json')
  const receipt = { status: 'incomplete', sourceKey: 'kr-overture', family: 'overture', preparedAt,
    parserVersion: 'korean-overture-prepare.v1', release: source.release, inputPath: input,
    sourceReceiptPath: sourceReceipt, sourceReceiptSha256: createHash('sha256').update(originalReceipt).digest('hex'),
    rights: { profileKey: 'overture-basic.v1', licenseUrl, attribution: 'Overture Maps Foundation; contributing sources preserved per row' },
    encoding: 'utf-8', headers: overtureCsvHeaders, sourceRows: 0, csvRows: 0,
    countries: { KR: 0, missing: 0, other: 0 }, missingCountryReviewIds: [], qualityIssueRows: {},
    limitations: ['Country KR selects source address metadata, not an independently verified national boundary.',
      'Freeform source addresses are preserved without synthesizing missing road addresses.',
      'Source update_time is field evidence, not a whole-place modification timestamp; it is not promoted.',
      'Rights profile overture-basic.v1 remains unapproved for automatic publication.'] }
  const inputHash = createHash('sha256')
  const csvHash = createHash('sha256')
  let csvBytes = 0
  let phase = 'raw-stream'
  let rowNumber
  try {
    async function* csv() {
      const header = Buffer.from(csvLine(overtureCsvHeaders))
      csvHash.update(header); csvBytes += header.length; yield header
      for await (const line of utf8Lines(input, inputHash)) {
        rowNumber = receipt.sourceRows + 1
        if (!line.trim()) throw new Error('Raw GeoJSON sequence contains an empty record')
        const prepared = prepareOvertureFeature(JSON.parse(line))
        receipt.sourceRows += 1
        receipt.countries[prepared.classification] += 1
        if (prepared.classification === 'missing' && receipt.missingCountryReviewIds.length < 100) receipt.missingCountryReviewIds.push(prepared.row[0])
        if (prepared.classification !== 'KR') continue
        for (const issue of prepared.issues) receipt.qualityIssueRows[issue] = (receipt.qualityIssueRows[issue] ?? 0) + 1
        const encoded = Buffer.from(csvLine(prepared.row))
        receipt.csvRows += 1; csvHash.update(encoded); csvBytes += encoded.length; yield encoded
      }
    }
    await pipeline(csv(), createWriteStream(partialPath, { flags: 'wx', mode: 0o600 }))
    phase = 'snapshot-verification'
    rowNumber = undefined
    const inputSha256 = inputHash.digest('hex')
    if (inputSha256 !== source.sha256 || receipt.sourceRows !== source.rows) throw new Error('Raw snapshot checksum or row count differs from the completed source receipt')
    if (receipt.csvRows === 0) throw new Error('No KR-address records were found; not a complete Korean snapshot')
    phase = 'artifact-write'
    await rename(partialPath, csvPath)
    Object.assign(receipt, { status: 'complete', csvPath: 'snapshot.csv', csvBytes, sha256: csvHash.digest('hex'), inputSha256 })
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    return { csvPath, receiptPath, rows: receipt.csvRows, bytes: csvBytes, sha256: receipt.sha256, countries: receipt.countries, qualityIssueRows: receipt.qualityIssueRows }
  } catch (error) {
    await unlink(partialPath).catch((cleanupError) => { if (cleanupError.code !== 'ENOENT') throw cleanupError })
    Object.assign(receipt, { status: 'failed', error: error.message, phase, ...(rowNumber === undefined ? {} : { rowNumber }) })
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    throw Object.assign(new Error('Overture preparation failed; inspect the private failed receipt', { cause: error }), { phase, rowNumber })
  }
}

async function main() {
  const { values } = parseArgs({ options: { input: { type: 'string' }, output: { type: 'string' }, 'source-receipt': { type: 'string' }, help: { type: 'boolean', default: false } } })
  if (values.help) {
    console.log('Usage: node scripts/prepare-korean-overture-data.mjs --input <absolute GeoJSONseq> --source-receipt <absolute receipt.json> --output <absolute private directory>\nStreams KR-address records into UTF-8 CSV with source/license references. No database writes or publication.')
    return
  }
  console.log(JSON.stringify(await prepareKoreanOvertureData({ input: values.input, output: values.output, sourceReceipt: values['source-receipt'] })))
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    const phase = ['source-receipt', 'raw-stream', 'snapshot-verification', 'artifact-write'].includes(error.phase) ? error.phase : 'preparation'
    console.error(JSON.stringify({ code: 'OVERTURE_PREPARATION_FAILED', phase,
      ...(Number.isSafeInteger(error.rowNumber) && error.rowNumber > 0 ? { rowNumber: error.rowNumber } : {}) }))
    process.exitCode = 1
  })
}
