import { createHash, randomUUID } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { parseArgs } from 'node:util'
import { Pool } from 'pg'
import { createCatalogAttributionBackfill } from '../catalog/catalog-attribution-backfill.js'

type Progress = { schemaVersion: 'catalog-attribution-backfill.v1'; databaseScope: string; cursor: string | null
  scanned: number; updated: number; unchangedOrSkipped: number; complete: boolean }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
let pool: Pool | undefined
let interrupted = false

async function save(path: string, progress: Progress) {
  const temporary = `${path}.${randomUUID()}.tmp`
  await writeFile(temporary, `${JSON.stringify(progress)}\n`, { mode: 0o600, flag: 'wx' })
  await rename(temporary, path)
}

try {
  const { values } = parseArgs({ options: { report: { type: 'string' }, 'from-start': { type: 'boolean' }, help: { type: 'boolean' } } })
  if (values.help) {
    process.stdout.write('Catalog source notice backfill\n  --report <absolute private JSON path> [--from-start]\n  PLACE_DATABASE_URL_FILE must reference the protected runtime credential.\n  Pages of 100 update only empty source notices at the same canonical revision.\n  The private report resumes after the last completed page; --from-start starts a new pass.\n')
  } else {
    const report = values.report
    const credential = process.env.PLACE_DATABASE_URL_FILE
    if (!report || !isAbsolute(report) || !credential || !isAbsolute(credential)) throw new Error('Private paths required')
    const connectionString = (await readFile(credential, 'utf8')).replace(/\r?\n$/, '')
    const url = new URL(connectionString)
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.password || !url.hostname ||
      url.username !== 'place_app' || url.pathname !== '/place' || /[\r\n]/.test(connectionString)) throw new Error('Invalid runtime configuration')
    const databaseScope = createHash('sha256').update(JSON.stringify([url.hostname, url.port, url.pathname, url.username])).digest('hex')
    let progress: Progress = { schemaVersion: 'catalog-attribution-backfill.v1', databaseScope, cursor: null,
      scanned: 0, updated: 0, unchangedOrSkipped: 0, complete: false }
    let stored: string | undefined
    try { stored = await readFile(report, 'utf8') } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (stored !== undefined) {
      const previous = JSON.parse(stored) as Progress
      if (previous.schemaVersion !== progress.schemaVersion || previous.databaseScope !== databaseScope ||
        (previous.cursor !== null && (typeof previous.cursor !== 'string' || !uuid.test(previous.cursor))) ||
        typeof previous.complete !== 'boolean' ||
        ![previous.scanned, previous.updated, previous.unchangedOrSkipped].every(value => Number.isSafeInteger(value) && value >= 0) ||
        previous.scanned !== previous.updated + previous.unchangedOrSkipped) throw new Error('Invalid private backfill report')
      if (!values['from-start']) progress = previous
    }
    if (!progress.complete) {
      await save(report, progress)
      pool = new Pool({ connectionString, max: 2, connectionTimeoutMillis: 5_000 })
      const backfill = createCatalogAttributionBackfill(pool)
      process.once('SIGINT', () => { interrupted = true })
      process.once('SIGTERM', () => { interrupted = true })
      while (!progress.complete && !interrupted) {
        const page = await backfill.runPage(progress.cursor)
        progress = { ...progress, cursor: page.nextCursor, scanned: progress.scanned + page.scanned,
          updated: progress.updated + page.updated, unchangedOrSkipped: progress.unchangedOrSkipped + page.unchangedOrSkipped,
          complete: page.complete }
        await save(report, progress)
        if (progress.scanned % 10_000 === 0 || progress.complete) {
          process.stdout.write(`Catalog source notices: ${progress.scanned} scanned; ${progress.updated} updated; ${progress.unchangedOrSkipped} unchanged or skipped.\n`)
        }
      }
    }
    process.stdout.write(`Catalog source notice pass ${progress.complete ? 'complete' : 'interrupted'}; ${progress.updated} updated.\n`)
    if (interrupted) process.exitCode = 130
  }
} catch {
  process.stderr.write('Catalog source notice backfill failed. Completed page updates were preserved; resume with the same private report.\n')
  process.exitCode = 1
} finally { await pool?.end() }
