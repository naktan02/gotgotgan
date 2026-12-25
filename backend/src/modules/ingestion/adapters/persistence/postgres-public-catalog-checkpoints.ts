import type { Pool } from 'pg'
import { PublicCatalogDataError, isPublicCatalogApiWindowInstant } from '../../domain/public-catalog.js'
import type {
  PublicCatalogCheckpoint, PublicCatalogCheckpointStore, PublicCatalogChangeRun,
} from '../../application/ports/public-catalog-checkpoints.js'

function validateWindow(window: PublicCatalogChangeRun['window'], expectedThrough?: string) {
  if (!isPublicCatalogApiWindowInstant(window.fromInclusive) || !isPublicCatalogApiWindowInstant(window.toExclusive) ||
      Date.parse(window.fromInclusive) >= Date.parse(window.toExclusive) ||
      (expectedThrough !== undefined && !isPublicCatalogApiWindowInstant(expectedThrough))) {
    throw new PublicCatalogDataError('API checkpoint requires whole-second boundaries')
  }
}

type CheckpointRow = { starts_at: Date; through_exclusive: Date; last_run_id: string }
function checkpoint(row: CheckpointRow): PublicCatalogCheckpoint {
  return { startsAt: row.starts_at.toISOString(), throughExclusive: row.through_exclusive.toISOString(), runId: row.last_run_id }
}

export class PostgresPublicCatalogCheckpoints implements PublicCatalogCheckpointStore {
  constructor(private readonly pool: Pool) {}

  async read(sourceKey: string, partitionKey: string): Promise<PublicCatalogCheckpoint | undefined> {
    const result = await this.pool.query<CheckpointRow>(
      'SELECT starts_at,through_exclusive,last_run_id FROM ingestion.public_catalog_checkpoints WHERE source_key=$1 AND partition_key=$2',
      [sourceKey, partitionKey],
    )
    return result.rows[0] === undefined ? undefined : checkpoint(result.rows[0])
  }

  async register({ run, partitionKey, window }: PublicCatalogChangeRun): Promise<void> {
    validateWindow(window)
    await this.pool.query(`INSERT INTO ingestion.public_catalog_api_windows(run_id,partition_key,from_inclusive,to_exclusive)
      SELECT id,$2,$3,$4 FROM ingestion.public_catalog_runs WHERE id=$1 AND source_key=$5 AND acquisition_kind='documented-api'
      ON CONFLICT(run_id) DO NOTHING`, [run.id,partitionKey,window.fromInclusive,window.toExclusive,run.sourceKey])
    const result = await this.pool.query(`SELECT partition_key,from_inclusive,to_exclusive
      FROM ingestion.public_catalog_api_windows WHERE run_id=$1`, [run.id])
    const row = result.rows[0]
    if (!row || row.partition_key !== partitionKey || row.from_inclusive.getTime() !== Date.parse(window.fromInclusive) ||
        row.to_exclusive.getTime() !== Date.parse(window.toExclusive)) throw new Error('API change run was reused with another window')
  }

  async advance({ run, partitionKey, window, expectedThrough }: PublicCatalogChangeRun & Readonly<{ expectedThrough?: string }>) {
    validateWindow(window, expectedThrough)
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      const proof = await client.query(`SELECT receipt.partition_key,receipt.from_inclusive,receipt.to_exclusive,run.completed_at,run.staged_at
        FROM ingestion.public_catalog_api_windows AS receipt JOIN ingestion.public_catalog_runs AS run ON run.id=receipt.run_id
        WHERE receipt.run_id=$1 AND run.source_key=$2 AND run.acquisition_kind='documented-api' FOR UPDATE OF receipt,run`, [run.id,run.sourceKey])
      const row = proof.rows[0]
      if (!row || row.completed_at === null || row.staged_at === null || row.partition_key !== partitionKey ||
          row.from_inclusive.getTime() !== Date.parse(window.fromInclusive) || row.to_exclusive.getTime() !== Date.parse(window.toExclusive)) {
        throw new Error('Checkpoint requires a completed matching API run')
      }
      const pending = await client.query(`SELECT 1 FROM ingestion.public_catalog_rows WHERE run_id=$1 AND outcome='pending' LIMIT 1`, [run.id])
      if (pending.rowCount) throw new Error('Checkpoint cannot pass pending source rows')
      const current = (await client.query<CheckpointRow>(`SELECT starts_at,through_exclusive,last_run_id
        FROM ingestion.public_catalog_checkpoints WHERE source_key=$1 AND partition_key=$2 FOR UPDATE`, [run.sourceKey,partitionKey])).rows[0]
      let outcome: 'advanced' | 'already-covered' = 'advanced'
      let value: PublicCatalogCheckpoint
      if (current === undefined) {
        if (expectedThrough !== undefined) throw new Error('Checkpoint changed during processing')
        const inserted = await client.query<CheckpointRow>(`INSERT INTO ingestion.public_catalog_checkpoints
          (source_key,partition_key,starts_at,through_exclusive,last_run_id) VALUES($1,$2,$3,$4,$5)
          ON CONFLICT(source_key,partition_key) DO NOTHING RETURNING starts_at,through_exclusive,last_run_id`,
        [run.sourceKey,partitionKey,window.fromInclusive,window.toExclusive,run.id])
        if (!inserted.rows[0]) throw new Error('Checkpoint initialized concurrently; replay after inspecting progress')
        value = checkpoint(inserted.rows[0])
      } else {
        if (expectedThrough === undefined || current.through_exclusive.getTime() !== Date.parse(expectedThrough) ||
            Date.parse(window.fromInclusive) < current.starts_at.getTime() || Date.parse(window.fromInclusive) > current.through_exclusive.getTime()) {
          throw new Error('Checkpoint changed or change window has a gap')
        }
        if (Date.parse(window.toExclusive) <= current.through_exclusive.getTime()) {
          outcome = 'already-covered'
          value = checkpoint(current)
        } else {
          const updated = await client.query<CheckpointRow>(`UPDATE ingestion.public_catalog_checkpoints
            SET through_exclusive=$3,last_run_id=$4,updated_at=now() WHERE source_key=$1 AND partition_key=$2
            AND through_exclusive=$5 RETURNING starts_at,through_exclusive,last_run_id`,
          [run.sourceKey,partitionKey,window.toExclusive,run.id,expectedThrough])
          if (!updated.rows[0]) throw new Error('Checkpoint compare-and-set failed')
          value = checkpoint(updated.rows[0])
        }
      }
      await client.query('UPDATE ingestion.public_catalog_api_windows SET completed_at=COALESCE(completed_at,now()) WHERE run_id=$1', [run.id])
      await client.query('COMMIT')
      return { outcome, checkpoint: value }
    } catch (error) { await client.query('ROLLBACK').catch(() => undefined); throw error }
    finally { client.release() }
  }
}
