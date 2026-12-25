import { maximumImportItems, maximumImportListItems } from '@place/contracts/transfers'

import type { PoolClient } from 'pg'

import type { SourceSnapshotCapture } from '../../../domain/model.js'
import { scheduleInitialProviderPlaceDetails } from '../source-snapshot-details/schedule-initial-details.js'

type Snapshot = Pick<SourceSnapshotCapture, 'snapshotId' | 'lists' | 'providerKey'>

export function checkSnapshotSize({ lists }: Snapshot) {
  if (lists.length > 50 || lists.some(list => list.items.length > maximumImportListItems) ||
    lists.reduce((count, list) => count + list.items.length, 0) > maximumImportItems) {
    throw new Error('source snapshot exceeds bounded projection limits')
  }
}

export async function insertSnapshotRows(
  client: Pick<PoolClient, 'query'>, { snapshotId, lists, providerKey }: Snapshot, now: () => Date,
) {
  await client.query(
    `INSERT INTO transfers.source_snapshot_lists (snapshot_id, source_list_id, observed_name, source_position)
     SELECT $1, id, name, position FROM jsonb_to_recordset($2::jsonb)
       AS list(id text, name text, position integer)`,
    [snapshotId, JSON.stringify(lists.map(list => ({
      id: list.sourceListId, name: list.observedName, position: list.sourcePosition,
    })))],
  )
  const items = lists.flatMap(list => list.items.map(item => ({
    list_id: list.sourceListId, id: item.sourceItemId, provider_id: item.providerPlaceId,
    name: item.observedName, address: item.observedAddress, category: item.observedCategory,
    lat: item.observedLocation?.latitude, lon: item.observedLocation?.longitude,
    canonical_id: item.match.status === 'matched' ? item.match.placeId : null,
    reason: item.match.status === 'unresolved' ? item.match.reason : null,
    position: item.sourcePosition, facts: item.providerListedFacts, notes: item.privateNotes,
  })))
  await client.query(
    `INSERT INTO transfers.source_snapshot_items (
       snapshot_id, source_list_id, source_item_id, provider_place_id, observed_name, observed_address,
       observed_category, observed_location, canonical_place_id, match_reason, source_position, provider_listed_facts, private_notes
     )
     SELECT $1, list_id, id, provider_id, name, address, category,
            CASE WHEN lat IS NOT NULL THEN ST_SetSRID(ST_MakePoint(lon, lat), 4326) END,
            canonical_id, reason, position, facts, notes
     FROM jsonb_to_recordset($2::jsonb) AS item(
       list_id text, id text, provider_id text, name text, address text, category text,
       lat float8, lon float8, canonical_id uuid, reason text, position integer, facts jsonb, notes jsonb
     )`,
    [snapshotId, JSON.stringify(items)],
  )
  await scheduleInitialProviderPlaceDetails(client, { snapshotId, providerKey, requestedAt: now().toISOString() })
}
