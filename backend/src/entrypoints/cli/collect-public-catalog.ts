import { parseArgs } from 'node:util'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve, isAbsolute } from 'node:path'
import { Pool, type PoolClient } from 'pg'
import {
  checksumPublicCatalogFile, readPublicCatalogCsvFile, PostgresPublicCatalogStore,
  stagePublicCatalog, processPublicCatalog, publicCatalogDate,
} from '../../modules/ingestion/index.js'
import { createPublicCatalogPublication, publicCatalogUuid } from '../catalog/public-catalog-publication.js'
import { publicCatalogSources, publicCatalogSource } from '../catalog/public-catalog-sources.js'

const help = `Korean public place collection
  --source <sbiz|tourapi|overture|wikidata|osm|museums|city-parks|tourism|camping|amusement-register|tourism-guides|forests|barrierfree-cultural|family-cultural|arboretums|gardens|mcst-culture|libraries|restaurants|cafes|bakeries|amusement|comprehensive-amusement|other-amusement|lodging|tourist-lodging>
  --input <absolute CSV file> --encoding <utf-8|cp949>
  [--basis-date YYYY-MM-DD] [--parser-version public-catalog.v1]
  [--stage-only] [--concurrency 1..16] [--report <absolute JSON path>]
  PLACE_DATABASE_URL_FILE must reference a protected runtime credential.
  Input files are fully staged before publication; rerunning resumes pending rows.
  File absence/deleted/hidden is not a venue closure command.
`
let pool: Pool | undefined
let lock: PoolClient | undefined
let phase = 'arguments'
let runId: string | undefined
function fail(code: string): never {
  throw Object.assign(new Error('Public catalog configuration rejected'), {publicCatalogCode:code})
}
function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined
}
try {
  const { values } = parseArgs({options:{source:{type:'string'},input:{type:'string'},encoding:{type:'string'},
    'basis-date':{type:'string'},'parser-version':{type:'string'},'stage-only':{type:'boolean'},
    concurrency:{type:'string'},report:{type:'string'},help:{type:'boolean'}}})
  if (values.help) process.stdout.write(help)
  else {
    const config = publicCatalogSources[values.source ?? '']
    if (!config || !values.input || !isAbsolute(values.input) || !['utf-8','cp949'].includes(values.encoding ?? '')) fail('INVALID_SOURCE_INPUT')
    const basis = values['basis-date']
    if (basis && (!/^\d{4}-\d{2}-\d{2}$/.test(basis) || publicCatalogDate(basis) !== basis)) fail('INVALID_BASIS_DATE')
    if (values.report && !isAbsolute(values.report)) fail('INVALID_REPORT_PATH')
    const concurrency = Number(values.concurrency ?? 4)
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) fail('INVALID_CONCURRENCY')
    phase = 'configuration'
    const credential = process.env.PLACE_DATABASE_URL_FILE
    if (!credential || !isAbsolute(credential)) fail('DATABASE_URL_FILE_REQUIRED')
    const connectionString = (await readFile(credential,'utf8')).trim()
    const databaseUrl = new URL(connectionString)
    if (!['postgres:','postgresql:'].includes(databaseUrl.protocol) || !databaseUrl.password || databaseUrl.pathname !== '/place' || databaseUrl.username !== 'place_app') fail('INVALID_DATABASE_RUNTIME')
    pool = new Pool({connectionString,max:Math.max(4,concurrency+2),connectionTimeoutMillis:5_000})
    phase = 'source-lock'
    lock = await pool.connect()
    if (!(await lock.query(`SELECT pg_try_advisory_lock(hashtextextended('place.public-catalog:'||$1,0)) AS locked`,[config.sourceKey])).rows[0]?.locked) fail('SOURCE_ALREADY_COLLECTING')
    phase = 'checksum'
    const receipt = await checksumPublicCatalogFile({path:resolve(values.input)})
    const parserVersion = values['parser-version'] ?? 'public-catalog.v1'
    const store = new PostgresPublicCatalogStore(pool)
    runId = publicCatalogUuid('public-run',config.sourceKey,receipt.sha256,parserVersion,basis ?? '')
    phase = 'open-run'
    let run = await store.openRun({id:runId,
      sourceKey:config.sourceKey,artifactSha256:receipt.sha256,parserVersion,...(basis ? {sourceBasisDate:basis} : {}),acquiredAt:receipt.acquiredAt,acquisitionKind:'dataset-file'})
    const source = publicCatalogSource(values.source!)
    if (!run.staged) {
      phase = 'staging'
      await stagePublicCatalog(run,readPublicCatalogCsvFile({path:values.input,encoding:values.encoding as 'utf-8'|'cp949',source}),store,async()=>{
        if ((await checksumPublicCatalogFile({path:values.input!})).sha256 !== receipt.sha256) fail('INPUT_CHANGED_DURING_STAGING')
      })
      run = await store.openRun(run)
    }
    let report: Readonly<Record<string, unknown>>
    if (values['stage-only']) {
      phase = 'report'
      report = await store.report(run.id)
    } else {
      phase = 'prepare-publication'
      const publisher = await createPublicCatalogPublication(pool)
      phase = 'publication'
      report = await processPublicCatalog(run,store,publisher,concurrency)
    }
    phase = 'report'
    if (values.report) await writeFile(values.report,JSON.stringify(report,null,2)+'\n',{mode:0o600})
    process.stdout.write(JSON.stringify(report)+'\n')
  }
} catch (error) {
  const outer = object(error)
  const underlying = object(outer?.cause) ?? outer
  const publicCodes = new Set(['INVALID_SOURCE_INPUT','INVALID_BASIS_DATE','INVALID_REPORT_PATH','INVALID_CONCURRENCY',
    'DATABASE_URL_FILE_REQUIRED','INVALID_DATABASE_RUNTIME','SOURCE_ALREADY_COLLECTING','INPUT_CHANGED_DURING_STAGING'])
  const code = outer?.code === 'PUBLIC_CATALOG_ROW_FAILED' ? 'PUBLIC_CATALOG_ROW_FAILED'
    : typeof underlying?.publicCatalogCode === 'string' && publicCodes.has(underlying.publicCatalogCode) ? underlying.publicCatalogCode
    : underlying?.name === 'PublicCatalogDataError' ? 'PUBLIC_CATALOG_DATA_INVALID' : 'PUBLIC_CATALOG_FAILED'
  const databaseCodes = new Set(['23505','23503','23514','42501','42P01','40001','40P01','08000','08006','53300','57014'])
  const databaseCode = typeof underlying?.code === 'string' && databaseCodes.has(underlying.code) ? underlying.code : undefined
  const csvRow = underlying?.name === 'PublicCatalogDataError' && typeof underlying.message === 'string'
    ? underlying.message.match(/^CSV column count differs at row ([1-9][0-9]*)$/)?.[1] : undefined
  const rowNumber = typeof outer?.rowNumber === 'number' ? outer.rowNumber : csvRow === undefined ? undefined : Number(csvRow)
  process.stderr.write(JSON.stringify({event:'public-catalog-failed',phase,code,
    ...(runId ? {runId} : {}),...(databaseCode ? {databaseCode} : {}),
    ...(Number.isSafeInteger(rowNumber) && rowNumber! > 0 ? {rowNumber} : {})})+'\n')
  process.stderr.write('Public catalog collection failed. Staged evidence and completed rows are preserved; use the same input to resume.\n')
  process.exitCode = 1
} finally {
  if (lock) { await lock.query('SELECT pg_advisory_unlock_all()').catch(()=>undefined); lock.release() }
  await pool?.end()
}
