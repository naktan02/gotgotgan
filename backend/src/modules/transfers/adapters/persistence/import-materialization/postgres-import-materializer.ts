import type { Pool, PoolClient } from 'pg'

import { inTransaction } from '../../../../../platform/database/transaction.js'
import {
  ImportMaterializationLeaseLostError,
  type ClaimedImportOperation,
} from '../../../application/import-materialization/lease.js'
import type {
  MappingItem,
  MappingRow,
  MappingStore,
} from '../../../application/import-materialization/materialize-collections.js'
import type { ImportedCollectionMaterialization } from '../../../domain/model.js'
import { approvedItems, type ApprovedItem } from './approved-items.js'
import type { PostgresImportLease } from './postgres-import-lease.js'

export type PersonalImportWriter = (client: PoolClient, input: Readonly<{
  planId: string
  context: ImportedCollectionMaterialization['context']
  source: ImportedCollectionMaterialization['source'] & {
    providerKey: 'naver'
    oneShotMethod?: 'remote-browser' | 'shared-link'
  }
  target: ImportedCollectionMaterialization['target']
  expectedBindingVersion?: string
  items: readonly ApprovedItem[]
}>) => Promise<{ code: string } | { version: string }>

export class PostgresImportMaterializer implements MappingStore {
  constructor(
    private readonly pool: Pool, private readonly lease: PostgresImportLease,
    private readonly writePersonal: PersonalImportWriter,
  ) {}

  async mappings(operation: ClaimedImportOperation) {
    const mappings = await this.pool.query<MappingRow>(
      `SELECT mapping.source_list_id, list.observed_name, list.source_position,
              snapshot.provider_key, snapshot.import_source_id, snapshot.import_source_kind,
              snapshot.connection_id, source.acquisition_method, mapping.target_kind,
              mapping.target_collection_id, mapping.target_name,
              mapping.expected_collection_version, mapping.expected_binding_version,
              mapping.materialization_operation_id, mapping.materialization_state,
              mapping.collection_version
       FROM transfers.import_plan_mappings AS mapping
       JOIN transfers.import_plans AS plan ON plan.id = mapping.plan_id
       JOIN transfers.source_snapshots AS snapshot ON snapshot.id = plan.snapshot_id
       JOIN transfers.import_sources source ON source.id = snapshot.import_source_id
       JOIN transfers.source_snapshot_lists AS list
         ON list.snapshot_id = plan.snapshot_id AND list.source_list_id = mapping.source_list_id
       WHERE mapping.plan_id = $1::uuid AND plan.operation_id = $2
         AND plan.owner_membership_id = $3 AND plan.approval_command_id IS NOT NULL
         AND plan.state = 'applying' AND snapshot.owner_membership_id = plan.owner_membership_id
         AND snapshot.content_digest = plan.snapshot_digest
       ORDER BY list.source_position, list.source_list_id`,
      [operation.resource_id, operation.id, operation.owner_membership_id],
    )
    if (!mappings.rowCount) throw new Error('import-invariant-violated')
    return mappings.rows
  }

  async applyPersonal(operation: ClaimedImportOperation, mapping: MappingRow, version?: string) {
    return inTransaction(this.pool, async (client) => {
      const at = this.lease.now().toISOString()
      if (await this.lease.lock(client, operation)) {
        await this.lease.finishCancellation(client, operation, at)
        return 'cancelled' as const
      }
      const items = await approvedItems(client, operation, mapping)
      const result = await this.writePersonal(client, {
        planId: operation.resource_id,
        context: {
          memberId: operation.owner_membership_id, operationId: mapping.materialization_operation_id,
          occurredAt: operation.created_at.toISOString(),
        },
        source: {
          providerKey: 'naver', importSourceKind: mapping.import_source_kind,
          importSourceId: mapping.import_source_id, connectionId: mapping.connection_id,
          sourceListId: mapping.source_list_id, observedName: mapping.observed_name,
          sourcePosition: mapping.source_position,
          ...(mapping.import_source_kind === 'one-shot' ? { oneShotMethod: mapping.acquisition_method! } : {}),
        },
        target: mapping.target_kind === 'new'
          ? { kind: 'new', collectionId: mapping.target_collection_id, name: mapping.target_name! }
          : { kind: 'existing', collectionId: mapping.target_collection_id,
              expectedVersion: version ?? mapping.expected_collection_version! },
        ...(mapping.expected_binding_version ? { expectedBindingVersion: mapping.expected_binding_version } : {}),
        items,
      })
      if ('code' in result) return result
      const updated = await client.query(
        `UPDATE transfers.operation_items SET status = 'applied', updated_at = $3
         WHERE operation_id = $1 AND item_key = ANY($2::text[]) AND status = 'pending'`,
        [operation.id, items.map(item => item.key), at],
      )
      if (updated.rowCount !== items.length) throw new Error('import-invariant-violated')
      await this.finishMapping(client, operation, mapping, result.version, at)
      return result
    })
  }

  async items(operation: ClaimedImportOperation, mapping: MappingRow) {
    const items = await this.pool.query<MappingItem>(
      `SELECT item.source_item_id, snapshot_item.provider_place_id,
              coalesce(item.resolved_place_id, operation_item.canonical_place_id)
                AS resolved_place_id,
              snapshot_item.source_position
       FROM transfers.import_plan_items AS item
       JOIN transfers.import_plans AS plan ON plan.id = item.plan_id
       JOIN transfers.source_snapshot_items AS snapshot_item
         ON snapshot_item.snapshot_id = plan.snapshot_id
        AND snapshot_item.source_list_id = item.source_list_id
        AND snapshot_item.source_item_id = item.source_item_id
       JOIN transfers.operation_items AS operation_item
         ON operation_item.operation_id = $3::uuid
        AND operation_item.item_key = encode(sha256(convert_to(jsonb_build_array(
          item.source_list_id::text, item.source_item_id::text)::text, 'UTF8')), 'hex')
       WHERE item.plan_id = $1::uuid AND item.source_list_id = $2
         AND item.preview_status IN ('add','already-present')
         AND snapshot_item.provider_place_id IS NOT NULL
       ORDER BY snapshot_item.source_position, item.source_item_id`,
      [operation.resource_id, mapping.source_list_id, operation.id],
    )
    return items.rows
  }

  async markApplied(operation: ClaimedImportOperation, mapping: MappingRow, version: string) {
    const at = this.lease.now().toISOString()
    return inTransaction(this.pool, async (client) => {
      const cancelled = await this.lease.lock(client, operation)
      await client.query(
        `UPDATE transfers.operation_items AS operation_item
         SET status = 'applied', updated_at = $3::timestamptz
         FROM transfers.import_plan_items AS plan_item
         WHERE operation_item.operation_id = $1::uuid
           AND plan_item.plan_id = $4::uuid AND plan_item.source_list_id = $2
           AND operation_item.item_key = encode(sha256(convert_to(jsonb_build_array(
             plan_item.source_list_id::text, plan_item.source_item_id::text)::text, 'UTF8')), 'hex')`,
        [operation.id, mapping.source_list_id, at, operation.resource_id],
      )
      await this.finishMapping(client, operation, mapping, version, at)
      if (cancelled) await this.lease.finishCancellation(client, operation, at)
      return cancelled
    })
  }

  private async finishMapping(
    client: PoolClient, operation: ClaimedImportOperation, mapping: MappingRow, version: string, at: string,
  ) {
    const marked = await client.query(
      `UPDATE transfers.import_plan_mappings SET materialization_state = 'applied',
         collection_version = $3, rejection_code = NULL
       WHERE plan_id = $1::uuid AND source_list_id = $2 AND materialization_state = 'pending'`,
      [operation.resource_id, mapping.source_list_id, version],
    )
    if (marked.rowCount !== 1) throw new Error('import-invariant-violated')
    await this.refreshProgress(client, operation.id, at)
  }

  async complete(operation: ClaimedImportOperation) {
    const at = this.lease.now().toISOString()
    return inTransaction(this.pool, async (client) => {
      const cancelled = await this.lease.lock(client, operation)
      if (cancelled) {
        await this.lease.finishCancellation(client, operation, at)
        return 'cancelled' as const
      }
      await client.query(
        `UPDATE transfers.import_plans SET state = 'completed', blocked_reason = NULL,
           revision = revision + 1, updated_at = $2::timestamptz WHERE id = $1::uuid`,
        [operation.resource_id, at],
      )
      const result = await client.query(
        `UPDATE transfers.operations SET state = 'completed', stage = 'library-completed',
           processed_count = total_count, applied_count = total_count, failed_count = 0,
           revision = revision + 1, lease_owner = NULL, lease_expires_at = NULL,
           updated_at = $2::timestamptz, completed_at = $2::timestamptz
         WHERE id = $1::uuid AND lease_owner = $3
           AND lease_generation = $4::bigint AND state = 'running'`,
        [operation.id, at, this.lease.workerId, operation.lease_generation],
      )
      if (result.rowCount !== 1) throw new ImportMaterializationLeaseLostError()
      return 'completed' as const
    })
  }

  async block(operation: ClaimedImportOperation, mapping: MappingRow, code: string) {
    const at = this.lease.now().toISOString()
    return inTransaction(this.pool, async (client) => {
      const cancelled = await this.lease.lock(client, operation)
      if (cancelled) {
        await this.lease.finishCancellation(client, operation, at)
        return 'cancelled' as const
      }
      await client.query(
        `UPDATE transfers.import_plan_mappings SET materialization_state = 'rejected',
           rejection_code = $3 WHERE plan_id = $1::uuid AND source_list_id = $2`,
        [operation.resource_id, mapping.source_list_id, code],
      )
      await client.query(
        `UPDATE transfers.import_plans SET state = 'blocked', blocked_reason = 'materialization-rejected',
           revision = revision + 1, updated_at = $2::timestamptz WHERE id = $1::uuid`,
        [operation.resource_id, at],
      )
      const result = await client.query(
        `UPDATE transfers.operations SET state = 'partial-failure', revision = revision + 1,
           lease_owner = NULL, lease_expires_at = NULL, last_error_code = $2,
           last_error_retryable = true, updated_at = $3::timestamptz
         WHERE id = $1::uuid AND lease_owner = $4
           AND lease_generation = $5::bigint AND state = 'running'`,
        [operation.id, code.slice(0, 120), at, this.lease.workerId,
          operation.lease_generation],
      )
      if (result.rowCount !== 1) throw new ImportMaterializationLeaseLostError()
      return 'blocked' as const
    })
  }

  private async refreshProgress(client: Pick<PoolClient, 'query'>, id: string, at: string) {
    await client.query(
      `UPDATE transfers.operations AS operation SET
         processed_count = summary.processed, applied_count = summary.applied,
         failed_count = summary.failed, outcome_unknown_count = summary.unknown,
         revision = revision + 1, updated_at = $2::timestamptz
       FROM (SELECT count(*) FILTER (WHERE status <> 'pending')::int AS processed,
                    count(*) FILTER (WHERE status IN ('applied','already-present'))::int AS applied,
                    count(*) FILTER (WHERE status = 'failed')::int AS failed,
                    count(*) FILTER (WHERE status = 'outcome-unknown')::int AS unknown
             FROM transfers.operation_items WHERE operation_id = $1::uuid) AS summary
       WHERE operation.id = $1::uuid`, [id, at],
    )
  }
}
