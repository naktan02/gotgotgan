import type { Pool } from 'pg'
import type { PublicCatalogRecord } from '../../domain/public-catalog.js'
import type { PublicCatalogRun, PublicCatalogStagedRow, PublicCatalogStore, PublicCatalogPublicationResult, PublicCatalogPendingRow } from '../../application/ports/public-catalog-store.js'

export class PostgresPublicCatalogStore implements PublicCatalogStore {
  constructor(private readonly pool: Pool) {}

  async openRun(input: Omit<PublicCatalogRun, 'staged'>): Promise<PublicCatalogRun> {
    await this.pool.query(`INSERT INTO ingestion.public_catalog_runs
      (id,source_key,artifact_sha256,parser_version,source_basis_date,acquired_at,acquisition_kind)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING`,
    [input.id,input.sourceKey,input.artifactSha256,input.parserVersion,input.sourceBasisDate ?? null,input.acquiredAt,input.acquisitionKind ?? null])
    const result = await this.pool.query(`SELECT source_key,artifact_sha256,parser_version,source_basis_date::text,acquired_at,staged_at,acquisition_kind
      FROM ingestion.public_catalog_runs WHERE id=$1`,[input.id])
    const row = result.rows[0]
    if (!row || row.source_key !== input.sourceKey || row.artifact_sha256 !== input.artifactSha256 || row.parser_version !== input.parserVersion ||
      (row.source_basis_date ?? undefined) !== input.sourceBasisDate ||
      (row.acquisition_kind !== null && row.acquisition_kind !== (input.acquisitionKind ?? null))) throw new Error('Public run ID reused')
    return { ...input, acquisitionKind: row.acquisition_kind ?? undefined, acquiredAt: row.acquired_at.toISOString(), staged: row.staged_at !== null }
  }

  async stage(runId: string, rows: readonly PublicCatalogStagedRow[]): Promise<void> {
    if (rows.length > 1_000) throw new Error('Public staging batch too large')
    const values = rows.map(({ rowNumber, result }) => ({ row_number:rowNumber,
      external_id: result.outcome === 'accepted' ? result.record.externalId : null,
      fingerprint: result.outcome === 'accepted' ? result.record.fingerprint : result.fingerprint,
      record: result.outcome === 'accepted' ? result.record : null,
      outcome: result.outcome === 'accepted' ? 'pending' : 'rejected',
      reason: result.outcome === 'rejected' ? result.reason : null }))
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      const run = await client.query('SELECT staged_at FROM ingestion.public_catalog_runs WHERE id=$1 FOR UPDATE', [runId])
      if (run.rowCount !== 1 || run.rows[0].staged_at !== null) throw new Error('Public run is unavailable for staging')
      const conflict = await client.query(`SELECT 1 FROM ingestion.public_catalog_rows stored
        JOIN jsonb_to_recordset($2::jsonb) incoming(row_number bigint,fingerprint text)
          ON stored.row_number=incoming.row_number
        WHERE stored.run_id=$1 AND stored.fingerprint<>incoming.fingerprint LIMIT 1`, [runId,JSON.stringify(values)])
      if (conflict.rowCount) throw new Error('Public staged row changed during replay')
      await client.query(`INSERT INTO ingestion.public_catalog_rows(run_id,row_number,external_id,fingerprint,record,outcome,reason)
        SELECT $1,row_number,external_id,fingerprint,record,outcome,reason FROM jsonb_to_recordset($2::jsonb)
        AS rows(row_number bigint,external_id text,fingerprint text,record jsonb,outcome text,reason text)
        ON CONFLICT(run_id,row_number) DO NOTHING`,[runId,JSON.stringify(values)])
      await client.query('COMMIT')
    } catch (error) { await client.query('ROLLBACK'); throw error }
    finally { client.release() }
  }

  async finishStaging(runId: string, expectedRows: number): Promise<void> {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      const run = await client.query('SELECT staged_at FROM ingestion.public_catalog_runs WHERE id=$1 FOR UPDATE', [runId])
      const count = await client.query('SELECT count(*)::text AS rows FROM ingestion.public_catalog_rows WHERE run_id=$1', [runId])
      if (run.rowCount !== 1 || count.rows[0].rows !== String(expectedRows)) throw new Error('Public snapshot row count mismatch')
      if (run.rows[0].staged_at === null) {
        // Standard-source agency metadata can corroborate identical facts; other conflicts stay held.
        await client.query(`WITH duplicate_ids AS (
          SELECT external_id FROM ingestion.public_catalog_rows WHERE run_id=$1 AND record IS NOT NULL
          GROUP BY external_id HAVING count(*)>1
        ), normalized AS (
          SELECT external_id,fingerprint,row_number,
            CASE WHEN record->'attributes'->>'sourceFamily'='standard' THEN
              (record-'fingerprint'-'sourceModifiedAt'-'sourceBasisDate') ||
                jsonb_build_object('attributes',(record->'attributes')-'providerCode'-'providerName')
            ELSE record END AS core,
            COALESCE((record->>'sourceModifiedAt')::timestamptz,
              ((record->>'sourceBasisDate') || 'T00:00:00+09:00')::timestamptz) AS evidence_at
          FROM ingestion.public_catalog_rows WHERE run_id=$1 AND record IS NOT NULL
            AND external_id IN (SELECT external_id FROM duplicate_ids)
        ), ranked AS (
          SELECT *,first_value(row_number) OVER
            (PARTITION BY external_id ORDER BY evidence_at DESC NULLS LAST,row_number) AS first_row FROM normalized
        ), identities AS MATERIALIZED (
          SELECT external_id,count(DISTINCT fingerprint) AS variants,count(DISTINCT core) AS core_variants,min(first_row) AS first_row
          FROM ranked GROUP BY external_id
        ) UPDATE ingestion.public_catalog_rows AS row SET outcome='held',
          reason=CASE WHEN identity.core_variants>1 THEN 'conflicting-source-id'
            WHEN identity.variants>1 THEN 'corroborating-source-row' ELSE 'duplicate-source-row' END
          FROM identities AS identity WHERE row.run_id=$1 AND row.external_id=identity.external_id
            AND row.outcome='pending' AND (identity.core_variants>1 OR row.row_number<>identity.first_row)`, [runId])
        await client.query('UPDATE ingestion.public_catalog_runs SET staged_at=now() WHERE id=$1', [runId])
      }
      await client.query('COMMIT')
    } catch (error) { await client.query('ROLLBACK'); throw error }
    finally { client.release() }
  }
  async pending(runId: string, limit: number): Promise<readonly PublicCatalogPendingRow[]> {
    const result = await this.pool.query(`SELECT row_number,record FROM ingestion.public_catalog_rows
      WHERE run_id=$1 AND outcome='pending' ORDER BY row_number LIMIT $2`,[runId,limit])
    return result.rows.map(row=>({rowNumber:Number(row.row_number),record:row.record}))
  }
  async recordOutcome(runId: string, rowNumber: number, result: PublicCatalogPublicationResult): Promise<void> {
    await this.pool.query(`UPDATE ingestion.public_catalog_rows SET outcome=$3,reason=$4,place_id=$5
      WHERE run_id=$1 AND row_number=$2 AND outcome='pending'`,[runId,rowNumber,result.outcome,result.reason ?? null,result.placeId ?? null])
  }
  async previous(sourceKey: string, externalId: string): Promise<Readonly<{record:PublicCatalogRecord;placeId:string;sourceBasisDate?:string}> | undefined> {
    const result = await this.pool.query(`SELECT row.record,row.place_id,run.source_basis_date::text FROM ingestion.public_catalog_rows row
      JOIN ingestion.public_catalog_runs run ON run.id=row.run_id
      WHERE run.source_key=$1 AND row.external_id=$2 AND row.outcome IN ('published','unchanged')
      AND row.record IS NOT NULL AND row.place_id IS NOT NULL ORDER BY run.acquired_at DESC,row.row_number DESC LIMIT 1`,[sourceKey,externalId])
    const row = result.rows[0]
    return row ? {record:row.record,placeId:row.place_id,...(row.source_basis_date === null ? {} : {sourceBasisDate:row.source_basis_date})} : undefined
  }
  async hasPublishedSourceBefore(run: PublicCatalogRun): Promise<boolean> {
    const result = await this.pool.query(`SELECT EXISTS (
      SELECT 1 FROM ingestion.public_catalog_runs AS previous
      JOIN ingestion.public_catalog_rows AS row ON row.run_id=previous.id
      WHERE previous.source_key=$1 AND previous.id<>$2 AND row.outcome IN ('published','unchanged')
        AND row.place_id IS NOT NULL
    ) AS published`, [run.sourceKey,run.id])
    return result.rows[0].published
  }
  async finish(runId: string): Promise<void> {
    const result = await this.pool.query(`UPDATE ingestion.public_catalog_runs SET completed_at=COALESCE(completed_at,now())
      WHERE id=$1 AND staged_at IS NOT NULL AND NOT EXISTS
      (SELECT 1 FROM ingestion.public_catalog_rows WHERE run_id=$1 AND outcome='pending') RETURNING id`,[runId])
    if (result.rowCount !== 1) throw new Error('Public run has unfinished rows')
  }
  async report(runId: string): Promise<Readonly<Record<string, unknown>>> {
    const result = await this.pool.query(`SELECT outcome,count(*)::int AS rows,
      count(*) FILTER(WHERE record IS NOT NULL AND record->'location' IS NULL)::int AS missing_coordinates
      FROM ingestion.public_catalog_rows WHERE run_id=$1 GROUP BY outcome ORDER BY outcome`,[runId])
    const reasons = await this.pool.query(`SELECT reason,count(*)::int AS rows FROM ingestion.public_catalog_rows
      WHERE run_id=$1 AND reason IS NOT NULL GROUP BY reason ORDER BY count(*) DESC LIMIT 50`,[runId])
    const size = await this.pool.query(`SELECT pg_database_size(current_database())::text AS database_bytes`)
    return {runId,outcomes:result.rows,reasons:reasons.rows,databaseBytes:size.rows[0]?.database_bytes}
  }
}
