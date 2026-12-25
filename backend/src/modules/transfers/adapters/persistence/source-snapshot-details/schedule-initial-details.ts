import type { PoolClient } from 'pg'

import { savesPersonalPlaces } from '../../../application/import-materialization/destination.js'

export async function scheduleInitialProviderPlaceDetails(
  client: Pick<PoolClient, 'query'>,
  input: Readonly<{
    snapshotId: string
    providerKey: 'naver' | 'google' | 'kakao'
    requestedAt: string
  }>,
): Promise<void> {
  if (savesPersonalPlaces(input.providerKey)) return
  await client.query(
    `SELECT ingestion.schedule_initial_provider_place_details(
       $2,
       coalesce(array_agg(DISTINCT item.provider_place_id), ARRAY[]::text[]),
       $3::timestamptz
     )
     FROM transfers.source_snapshot_items AS item
     WHERE item.snapshot_id = $1::uuid
       AND item.provider_place_id IS NOT NULL`,
    [input.snapshotId, input.providerKey, input.requestedAt],
  )
}
