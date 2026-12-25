import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Pool } from 'pg'
import {
  PostgresPublicCatalogStore, PostgresPublicCatalogCheckpoints, stagePublicCatalog, processPublicCatalog,
  processPublicCatalogChanges, replayPublicCatalogApiArtifact, PublicCatalogDataError,
  type PublicCatalogApiArtifact, type PublicCatalogApiOptions,
} from '../../modules/ingestion/index.js'
import { publicCatalogSource, publicCatalogSources } from './public-catalog-sources.js'
import { createPublicCatalogPublication, publicCatalogUuid } from './public-catalog-publication.js'

export function publicCatalogApiPartition(request: Omit<PublicCatalogApiOptions,'serviceKey' | 'fetcher' | 'signal'>): string {
  // Mode/window/page size do not change the identity of the source filter being maintained.
  return createHash('sha256').update(JSON.stringify([
    'public-catalog-api-partition.v1',request.source.sourceKey,request.endpoint,
    request.areaCode ?? null,request.municipalityCode ?? null,request.contentTypeId ?? null,request.sbizDateQuery ?? null,
  ])).digest('hex')
}

/** Composition of verified acquisition, domain processing and PostgreSQL implementations. */
export async function processPublicCatalogApiArtifact(pool: Pool, artifact: PublicCatalogApiArtifact, options: Readonly<{
  sourceName: string; parserVersion?: string; concurrency?: number; initialize?: boolean; stageOnly?: boolean
}>) {
  const config = publicCatalogSources[options.sourceName]
  const request = artifact.manifest.request
  if (!config?.apiEndpoint || request.endpoint !== config.apiEndpoint ||
      !isDeepStrictEqual(request.source,publicCatalogSource(options.sourceName))) {
    throw new PublicCatalogDataError('API artifact source differs from approved source configuration')
  }
  await artifact.verify()
  const lock = await pool.connect()
  try {
    const locked = await lock.query(`SELECT pg_try_advisory_lock(hashtextextended('place.public-catalog:'||$1,0)) AS locked`, [config.sourceKey])
    if (!locked.rows[0]?.locked) throw new PublicCatalogDataError('Source is already collecting')
    const store = new PostgresPublicCatalogStore(pool)
    const parserVersion = options.parserVersion ?? 'public-catalog.v1'
    const runId = publicCatalogUuid('public-run',config.sourceKey,artifact.sha256,parserVersion,'')
    let run = await store.openRun({id:runId,sourceKey:config.sourceKey,artifactSha256:artifact.sha256,parserVersion,
      acquiredAt:artifact.manifest.acquiredAt,acquisitionKind:'documented-api'})
    if (!run.staged) {
      await stagePublicCatalog(run,replayPublicCatalogApiArtifact(artifact),store,() => artifact.verify(),request.mode === 'changes')
      run = await store.openRun(run)
    }
    await artifact.verify()
    if (options.stageOnly) return { ...await store.report(run.id), acquisition:'verified-artifact', publication:'not-requested',
      ...(request.window === undefined ? {} : { changeWindow:request.window }) }
    const publisher = await createPublicCatalogPublication(pool)
    if (request.mode === 'changes') {
      if (request.window === undefined) throw new PublicCatalogDataError('Change artifact has no fixed window')
      return await processPublicCatalogChanges({run,window:request.window,partitionKey:publicCatalogApiPartition(request),
        ...(options.initialize === undefined ? {} : {initialize:options.initialize})},store,publisher,new PostgresPublicCatalogCheckpoints(pool),options.concurrency ?? 4)
    }
    return await processPublicCatalog(run,store,publisher,options.concurrency ?? 4)
  } finally { await lock.query('SELECT pg_advisory_unlock_all()').catch(() => undefined); lock.release() }
}
