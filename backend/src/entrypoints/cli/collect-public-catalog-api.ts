import { parseArgs } from 'node:util'
import { readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve, sep } from 'node:path'
import { Pool } from 'pg'
import {
  capturePublicCatalogApiArtifact, readPublicCatalogApiArtifact, PublicCatalogDataError, isPublicCatalogApiWindowInstant,
  type PublicCatalogApiArtifact, type PublicCatalogApiOptions,
} from '../../modules/ingestion/index.js'
import { publicCatalogSources, publicCatalogSource } from '../catalog/public-catalog-sources.js'
import { processPublicCatalogApiArtifact } from '../catalog/public-catalog-api-collection.js'

const help = `Public place API acquisition and change processing
  --source <sbiz|tourapi|restaurants|cafes|bakeries|amusement|comprehensive-amusement|other-amusement|lodging|tourist-lodging> --artifact <new absolute directory inside .runtime>
  --mode <full|changes> --service-key-file <absolute protected decoded-key file>
  Changes: --from <ISO timestamp with zone, inclusive> --to <ISO timestamp with zone, exclusive>
  Full sbiz: --area-code <province code>
  Optional: --municipality-code (LOCALDATA sources), --content-type-id (tourapi), --page-size, --max-pages
  Sbiz changes: --sbiz-date-query <on-date|on-or-after> only after real response semantics were verified.
  Replay: --source <name> --artifact <completed directory> --replay (no service key or requests)
  [--stage-only] [--initialize] [--concurrency 1..16] [--parser-version public-catalog.v1] [--report <absolute JSON file>]
  PLACE_DATABASE_URL_FILE references the protected place_app credential.
  --initialize explicitly chooses the FIRST processed boundary; it does not prove earlier coverage.
  All later windows must overlap the processed range without a gap. Old replay never regresses progress.
  Source errors or incomplete acquisition never advance progress. Full empty snapshots remain rejected.
  LOCALDATA is documented as two days delayed; choose a completed lagged window and recheck overlap.
  A processed window can contain held/rejected source facts; it is not a claim of venue closure or current operation.
  Acquisition artifacts contain private raw provider responses, including fields not publicly displayed.
`
let pool: Pool | undefined
let phase = 'arguments'
try {
  const {values} = parseArgs({options:{source:{type:'string'},artifact:{type:'string'},mode:{type:'string'},
    replay:{type:'boolean'},'service-key-file':{type:'string'},from:{type:'string'},to:{type:'string'},
    'area-code':{type:'string'},'municipality-code':{type:'string'},'content-type-id':{type:'string'},
    'sbiz-date-query':{type:'string'},'page-size':{type:'string'},'max-pages':{type:'string'},
    initialize:{type:'boolean'},'stage-only':{type:'boolean'},concurrency:{type:'string'},
    'parser-version':{type:'string'},report:{type:'string'},help:{type:'boolean'}}})
  if (values.help) process.stdout.write(help)
  else {
    const config = publicCatalogSources[values.source ?? '']
    const directory = values.artifact
    const concurrency = Number(values.concurrency ?? 4)
    if (!config?.apiEndpoint || !directory || !isAbsolute(directory) || !resolve(directory).split(sep).includes('.runtime') ||
        !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16 ||
        (values.report !== undefined && !isAbsolute(values.report))) throw new PublicCatalogDataError('Invalid API collection configuration')
    phase = 'database-configuration'
    const credential = process.env.PLACE_DATABASE_URL_FILE
    if (!credential || !isAbsolute(credential)) throw new PublicCatalogDataError('Protected runtime database credential is required')
    const connectionString = (await readFile(credential,'utf8')).trim()
    const databaseUrl = new URL(connectionString)
    if (!['postgres:','postgresql:'].includes(databaseUrl.protocol) || !databaseUrl.password ||
        databaseUrl.username !== 'place_app' || databaseUrl.pathname !== '/place') throw new PublicCatalogDataError('Invalid database runtime')
    pool = new Pool({connectionString,max:Math.max(4,concurrency+2),connectionTimeoutMillis:5_000})
    await pool.query('SELECT 1')
    let artifact: PublicCatalogApiArtifact
    if (values.replay) {
      if ([values.mode,values.from,values.to,values['service-key-file'],values['area-code'],values['municipality-code'],
        values['content-type-id'],values['sbiz-date-query'],values['page-size'],values['max-pages']].some(value => value !== undefined)) {
        throw new PublicCatalogDataError('Replay uses only the complete artifact request')
      }
      phase = 'artifact-verification'
      artifact = await readPublicCatalogApiArtifact(directory)
    } else {
      if (!['full','changes'].includes(values.mode ?? '') || !values['service-key-file'] || !isAbsolute(values['service-key-file'])) {
        throw new PublicCatalogDataError('A collection mode and protected service-key file are required')
      }
      const mode = values.mode as 'full'|'changes'
      if (mode === 'changes' ? !values.from || !values.to : values.from !== undefined || values.to !== undefined) {
        throw new PublicCatalogDataError('Only changes require a fixed window')
      }
      if ((values['area-code'] !== undefined && !(config.family === 'sbiz' && mode === 'full')) ||
          (values['municipality-code'] !== undefined && config.family !== 'localdata') ||
          (values['content-type-id'] !== undefined && config.family !== 'tourapi') ||
          (values['sbiz-date-query'] !== undefined && !(config.family === 'sbiz' && mode === 'changes'))) {
        throw new PublicCatalogDataError('Source filter is not supported by this operation')
      }
      if (mode === 'changes' && ![values.from!,values.to!].every(isPublicCatalogApiWindowInstant)) {
        throw new PublicCatalogDataError('Change boundaries require whole-second ISO timestamps with explicit time zones')
      }
      if (values['sbiz-date-query'] !== undefined && !['on-date','on-or-after'].includes(values['sbiz-date-query'])) {
        throw new PublicCatalogDataError('Sbiz date semantics must be explicitly verified')
      }
      if (values.initialize && mode !== 'changes') throw new PublicCatalogDataError('Only a change run can initialize progress')
      phase = 'service-key'
      const serviceKey = (await readFile(values['service-key-file'],'utf8')).trim()
      if (!serviceKey || /\s/.test(serviceKey)) throw new PublicCatalogDataError('Invalid decoded service key')
      const api: PublicCatalogApiOptions = {source:publicCatalogSource(values.source!),endpoint:config.apiEndpoint,serviceKey,mode,
        ...(mode === 'changes' ? {window:{fromInclusive:values.from!,toExclusive:values.to!}} : {}),
        ...(values['area-code'] === undefined ? {} : {areaCode:values['area-code']}),
        ...(values['municipality-code'] === undefined ? {} : {municipalityCode:values['municipality-code']}),
        ...(values['content-type-id'] === undefined ? {} : {contentTypeId:values['content-type-id']}),
        ...(values['sbiz-date-query'] === undefined ? {} : {sbizDateQuery:values['sbiz-date-query'] as 'on-date'|'on-or-after'}),
        ...(values['page-size'] === undefined ? {} : {pageSize:Number(values['page-size'])}),
        ...(values['max-pages'] === undefined ? {} : {maxPages:Number(values['max-pages'])})}
      phase = 'acquisition'
      artifact = await capturePublicCatalogApiArtifact({directory,api})
    }
    if (values.initialize && artifact.manifest.request.mode !== 'changes') throw new PublicCatalogDataError('Only a change run can initialize progress')
    phase = 'processing'
    const report = await processPublicCatalogApiArtifact(pool,artifact,{sourceName:values.source!,
      concurrency,...(values.initialize === undefined ? {} : {initialize:values.initialize}),
      ...(values['stage-only'] === undefined ? {} : {stageOnly:values['stage-only']}),
      ...(values['parser-version'] === undefined ? {} : {parserVersion:values['parser-version']})})
    if (values.report) await writeFile(values.report,JSON.stringify(report,null,2)+'\n',{mode:0o600})
    process.stdout.write(JSON.stringify(report)+'\n')
  }
} catch {
  process.stderr.write(JSON.stringify({event:'public-catalog-api-failed',phase})+'\n')
  process.stderr.write('API collection failed. Original artifacts and completed rows remain; replay the same complete artifact after resolving the failure.\n')
  process.exitCode = 1
} finally { await pool?.end() }
