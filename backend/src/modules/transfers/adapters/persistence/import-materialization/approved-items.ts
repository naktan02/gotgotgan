import type { PoolClient } from 'pg'

import type { ClaimedImportOperation } from '../../../application/import-materialization/lease.js'
import type { MappingRow } from '../../../application/import-materialization/materialize-collections.js'

// Pin the owner, target, snapshot, decision and exact personal fields at approval.
export const approvedItemKey = `encode(sha256(convert_to(jsonb_build_array(
  plan.owner_membership_id, plan.id, plan.snapshot_id, plan.snapshot_digest,
  mapping.target_kind, mapping.target_collection_id, mapping.target_name,
  mapping.expected_collection_version, mapping.expected_binding_version,
  item.source_list_id, item.source_item_id, item.preview_status, item.decision_kind,
  snapshot_item.provider_place_id, snapshot_item.observed_name, snapshot_item.source_position,
  snapshot_item.observed_address, snapshot_item.observed_category, ST_AsEWKB(snapshot_item.observed_location)
)::text || coalesce(snapshot_item.private_notes::text, '') || coalesce(item.personal_choices::text, ''), 'UTF8')), 'hex')`

export type ApprovedItem = Readonly<{
  sourceItemId: string
  providerPlaceId: string
  name: string
  address: string | null
  category: string | null
  location: { latitude: number; longitude: number } | null
  privateNotes: Record<string, string> | null
  choices: Partial<Record<'name' | 'note' | 'comment', {
    before: string | null; choice: 'ignore' | 'overwrite'
  }>> | null
  key: string
}>

export async function approvedItems(client: PoolClient, operation: ClaimedImportOperation, list: MappingRow) {
  const { rows } = await client.query<ApprovedItem>(
    `SELECT item.source_item_id AS "sourceItemId", snapshot_item.provider_place_id AS "providerPlaceId",
            snapshot_item.observed_name AS name, snapshot_item.private_notes AS "privateNotes",
            snapshot_item.observed_address AS address, snapshot_item.observed_category AS category,
            CASE WHEN snapshot_item.observed_location IS NOT NULL THEN jsonb_build_object(
              'latitude', ST_Y(snapshot_item.observed_location), 'longitude', ST_X(snapshot_item.observed_location)
            ) END AS location,
            item.personal_choices AS choices, approved.item_key AS key
     FROM transfers.import_plan_items item
     JOIN transfers.import_plans plan ON plan.id = item.plan_id
     JOIN transfers.import_plan_mappings mapping USING (plan_id, source_list_id)
     JOIN transfers.source_snapshot_items snapshot_item
       ON snapshot_item.snapshot_id = plan.snapshot_id AND snapshot_item.source_list_id = item.source_list_id
       AND snapshot_item.source_item_id = item.source_item_id
     LEFT JOIN transfers.operation_items approved
       ON approved.operation_id = plan.operation_id AND approved.item_key = ${approvedItemKey}
       AND approved.status = 'pending'
     WHERE item.plan_id = $1 AND item.source_list_id = $2 AND plan.operation_id = $3
       AND item.preview_status IN ('add','already-present')
     ORDER BY snapshot_item.source_position, item.source_item_id`,
    [operation.resource_id, list.source_list_id, operation.id],
  )
  if (rows.some(item => !item.key || !item.providerPlaceId)) throw new Error('import-invariant-violated')
  return rows
}
