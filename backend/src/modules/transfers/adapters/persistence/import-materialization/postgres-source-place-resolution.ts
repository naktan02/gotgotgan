import type { Pool, PoolClient } from 'pg'

import { inTransaction } from '../../../../../platform/database/transaction.js'
import type { ClaimedImportOperation } from '../../../application/import-materialization/lease.js'
import type {
  PolicyCreateRow,
  SourcePlaceStore,
} from '../../../application/import-materialization/source-place-resolution.js'
import type { PostgresImportLease } from './postgres-import-lease.js'

export class PostgresSourcePlaceResolution implements SourcePlaceStore {
  constructor(private readonly pool: Pool, private readonly lease: PostgresImportLease) {}

  async policyCreateRows(
    operation: ClaimedImportOperation,
    sourceListId: string,
  ): Promise<readonly PolicyCreateRow[]> {
    const result = await this.pool.query<PolicyCreateRow>(
      `SELECT operation_item.item_key,
              operation_item.canonical_place_id AS checkpoint_place_id,
              snapshot.provider_key,
              item.source_list_id, item.source_item_id, snapshot_item.provider_place_id,
              snapshot_item.match_reason,
              detail.source_observation_id, detail.place_candidate_id,
              detail.normalized_at AS detail_normalized_at,
              item.evidence_snapshot_id, snapshot.acquisition_kind, snapshot.parser_version,
              snapshot.content_digest, snapshot.observed_at, snapshot.captured_at,
              snapshot_item.observed_name, snapshot_item.observed_address,
              snapshot_item.observed_category, snapshot_item.provider_listed_facts,
              ST_Y(snapshot_item.observed_location) AS latitude,
              ST_X(snapshot_item.observed_location) AS longitude
       FROM transfers.import_plan_items AS item
       JOIN transfers.import_plans AS plan ON plan.id = item.plan_id
       JOIN transfers.source_snapshots AS snapshot ON snapshot.id = plan.snapshot_id
       JOIN transfers.source_snapshot_items AS snapshot_item
         ON snapshot_item.snapshot_id = plan.snapshot_id
        AND snapshot_item.source_list_id = item.source_list_id
        AND snapshot_item.source_item_id = item.source_item_id
       LEFT JOIN transfers.operation_items AS operation_item
         ON operation_item.operation_id = $3::uuid
        AND operation_item.item_key = encode(sha256(convert_to(jsonb_build_array(
          item.source_list_id::text, item.source_item_id::text)::text, 'UTF8')), 'hex')
       LEFT JOIN ingestion.provider_place_detail_observations AS detail
         ON detail.provider_key = snapshot.provider_key
        AND detail.provider_place_id = snapshot_item.provider_place_id
        AND detail.source_observation_id = item.evidence_source_observation_id
        AND detail.place_candidate_id = item.evidence_place_candidate_id
       WHERE item.plan_id = $1::uuid AND item.source_list_id = $2
         AND item.decision_kind = 'policy-create'
       ORDER BY snapshot_item.source_position, item.source_item_id`,
      [operation.resource_id, sourceListId, operation.id],
    )
    return result.rows
  }

  async checkpoint(
    operation: ClaimedImportOperation,
    itemKey: string,
    placeId: string,
  ): Promise<'ready' | 'cancelled'> {
    const at = this.lease.now().toISOString()
    return inTransaction<'ready' | 'cancelled'>(this.pool, async (client) => {
      const cancelled = await this.lease.lock(client, operation)
      const updated = await client.query(
        `UPDATE transfers.operation_items SET canonical_place_id = $3::uuid,
           updated_at = $4::timestamptz
         WHERE operation_id = $1::uuid AND item_key = $2
           AND status = 'pending' AND canonical_place_id IS NULL`,
        [operation.id, itemKey, placeId, at],
      )
      if (updated.rowCount !== 1) await this.assertCheckpoint(client, operation.id, itemKey, placeId)
      if (cancelled) await this.lease.finishCancellation(client, operation, at)
      return cancelled ? 'cancelled' : 'ready'
    })
  }

  private async assertCheckpoint(
    client: Pick<PoolClient, 'query'>,
    operationId: string,
    itemKey: string,
    placeId: string,
  ) {
    const row = (await client.query<{ canonical_place_id: string | null; status: string }>(
      `SELECT canonical_place_id, status FROM transfers.operation_items
       WHERE operation_id = $1::uuid AND item_key = $2`,
      [operationId, itemKey],
    )).rows[0]
    if (row?.canonical_place_id !== placeId || row.status !== 'pending') {
      throw new Error('import-invariant-violated')
    }
  }
}
