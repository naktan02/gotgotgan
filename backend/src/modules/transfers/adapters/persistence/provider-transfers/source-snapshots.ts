import { inTransaction } from '../../../../../platform/database/transaction.js'
import { snapshotVersion } from '../../../application/identity.js'
import { InvalidTransferCursorError } from '../../../domain/model.js'
import type {
  SourceSnapshotCapture,
  SourceSnapshotDetailV2,
  SourceSnapshotListV2,
} from '../../../domain/model.js'
import {
  ProviderTransferContext,
  type ProviderKey,
} from './provider-transfer-context.js'
import { checkSnapshotSize, insertSnapshotRows } from './snapshot-rows.js'
import { readSnapshotLists } from './source-snapshot-projection.js'

function encodeCursor(input: Readonly<{ capturedAt: string; snapshotId: string }>): string {
  return Buffer.from(JSON.stringify(input), 'utf8').toString('base64url')
}

function decodeCursor(value: string | undefined) {
  if (value === undefined) return undefined
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as
      Record<string, unknown>
    if (typeof parsed.capturedAt !== 'string' || typeof parsed.snapshotId !== 'string') {
      return undefined
    }
    return { capturedAt: parsed.capturedAt, snapshotId: parsed.snapshotId }
  } catch {
    return undefined
  }
}

export class ProviderSourceSnapshots {
  constructor(private readonly context: ProviderTransferContext) {}

  async materializationEvidenceItems(memberId: string, snapshotId: string) {
    const rows = await this.context.pool.query<{
      source_list_id: string
      source_item_id: string
      source_observation_id: string | null
      place_candidate_id: string | null
    }>(
      `SELECT item.source_list_id, item.source_item_id,
              detail.source_observation_id, detail.place_candidate_id
       FROM transfers.source_snapshots AS snapshot
       JOIN transfers.source_snapshot_items AS item ON item.snapshot_id = snapshot.id
       LEFT JOIN ingestion.provider_place_detail_statuses AS status
         ON status.provider_key = snapshot.provider_key
        AND status.provider_place_id = item.provider_place_id
        AND status.status = 'available'
       LEFT JOIN ingestion.provider_place_detail_observations AS detail
         ON detail.provider_key = status.provider_key
        AND detail.provider_place_id = status.provider_place_id
        AND detail.source_observation_id = status.last_detail_observation_id
       WHERE snapshot.id = $1::uuid AND snapshot.owner_membership_id = $2::uuid
         AND item.provider_place_id IS NOT NULL AND btrim(item.observed_name) <> ''
         AND (detail.source_observation_id IS NOT NULL
           OR (snapshot.acquisition_kind IS NOT NULL AND snapshot.parser_version IS NOT NULL))`,
      [snapshotId, memberId],
    )
    return new Map(rows.rows.map((row) => [
      JSON.stringify([row.source_list_id, row.source_item_id]),
      {
        sourceObservationId: row.source_observation_id,
        placeCandidateId: row.place_candidate_id,
        snapshotId: row.source_observation_id === null ? snapshotId : null,
      },
    ]))
  }

  async record(input: SourceSnapshotCapture) {
    checkSnapshotSize(input)
    const digest = this.context.fingerprint({
      connectionId: input.connectionId,
      providerKey: input.providerKey,
      sourceRevision: input.sourceRevision,
      provenance: input.provenance,
      observedAt: input.observedAt,
      capturedAt: input.capturedAt,
      lists: input.lists,
    })
    const status = await inTransaction(this.context.pool, async client => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('gotgotgan.snapshot.v2:' || $1, 0))",
        [input.snapshotId],
      )
      const prior = (await client.query<{ content_digest: string }>(
        `SELECT content_digest FROM transfers.source_snapshots
         WHERE id = $1::uuid AND owner_membership_id = $2::uuid`,
        [input.snapshotId, input.ownerMemberId],
      )).rows[0]
      if (prior !== undefined) {
        if (prior.content_digest !== digest) throw new Error('source snapshot identity reused')
        return 'replayed' as const
      }
      const connection = (await client.query<{ provider_key: ProviderKey; state: string }>(
        `SELECT provider_key, state FROM transfers.provider_connections
         WHERE id = $1::uuid AND owner_membership_id = $2::uuid FOR SHARE`,
        [input.connectionId, input.ownerMemberId],
      )).rows[0]
      if (connection === undefined || connection.provider_key !== input.providerKey ||
        connection.state !== 'ready') {
        throw new Error('source snapshot connection is not ready')
      }
      await client.query(
        `INSERT INTO transfers.source_snapshots (
           id, owner_membership_id, connection_id, provider_key,
           import_source_id, import_source_kind, source_revision,
           acquisition_kind, parser_version, content_digest, observed_at, captured_at
         ) VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$3::uuid,'verified-connection',
           $5,$6,$7,$8,$9::timestamptz,$10::timestamptz)`,
        [input.snapshotId, input.ownerMemberId, input.connectionId, input.providerKey,
          input.sourceRevision, input.provenance.acquisitionKind, input.provenance.parserVersion,
          digest, input.observedAt, input.capturedAt],
      )
      await insertSnapshotRows(client, input, this.context.now)
      return 'applied' as const
    })
    const snapshot = await this.get(input.ownerMemberId, input.snapshotId)
    if (!snapshot) throw new Error('source snapshot did not persist')
    return { status, snapshot }
  }

  async list(input: Readonly<{
    memberId: string
    connectionId?: string
    cursor?: string
    limit: number
  }>): Promise<SourceSnapshotListV2> {
    const after = decodeCursor(input.cursor)
    if (input.cursor !== undefined && after === undefined) throw new InvalidTransferCursorError()
    const result = await this.context.pool.query<{
      id: string
      content_digest: string
      connection_id: string
      provider_key: ProviderKey
      source_revision: string
      observed_at: Date
      captured_at: Date
      list_count: number
      item_count: number
      unresolved_count: number
    }>(
      `SELECT snapshot.id, snapshot.content_digest, snapshot.connection_id, snapshot.provider_key,
              snapshot.source_revision,
              snapshot.observed_at, snapshot.captured_at,
              count(DISTINCT list.source_list_id)::int AS list_count,
              count(item.source_item_id)::int AS item_count,
              count(*) FILTER (
                WHERE item.source_item_id IS NOT NULL AND item.canonical_place_id IS NULL
              )::int AS unresolved_count
       FROM transfers.source_snapshots AS snapshot
       LEFT JOIN transfers.source_snapshot_lists AS list ON list.snapshot_id = snapshot.id
       LEFT JOIN transfers.source_snapshot_items AS item
         ON item.snapshot_id = list.snapshot_id AND item.source_list_id = list.source_list_id
       WHERE snapshot.owner_membership_id = $1::uuid
         AND snapshot.import_source_kind = 'verified-connection'
         AND ($2::uuid IS NULL OR snapshot.connection_id = $2::uuid)
         AND ($3::timestamptz IS NULL OR snapshot.captured_at < $3::timestamptz
           OR (snapshot.captured_at = $3::timestamptz AND snapshot.id < $4::uuid))
       GROUP BY snapshot.id
       ORDER BY snapshot.captured_at DESC, snapshot.id DESC
       LIMIT $5`,
      [input.memberId, input.connectionId ?? null, after?.capturedAt ?? null,
        after?.snapshotId ?? null, input.limit + 1],
    )
    const hasMore = result.rows.length > input.limit
    const rows = result.rows.slice(0, input.limit)
    return {
      schemaVersion: 'source-snapshot-list.v2',
      items: rows.map((row) => ({
        snapshotId: row.id,
        snapshotVersion: snapshotVersion(row.id, row.content_digest),
        connectionId: row.connection_id,
        providerKey: row.provider_key,
        sourceRevision: row.source_revision,
        listCount: row.list_count,
        itemCount: row.item_count,
        unresolvedItemCount: row.unresolved_count,
        observedAt: row.observed_at.toISOString(),
        capturedAt: row.captured_at.toISOString(),
      })),
      ...(hasMore ? {
        nextCursor: encodeCursor({
          capturedAt: rows.at(-1)!.captured_at.toISOString(),
          snapshotId: rows.at(-1)!.id,
        }),
      } : {}),
    }
  }

  async get(memberId: string, snapshotId: string): Promise<SourceSnapshotDetailV2 | undefined> {
    const header = (await this.context.pool.query<{
      id: string
      content_digest: string
      connection_id: string
      provider_key: ProviderKey
      source_revision: string
      observed_at: Date
      captured_at: Date
    }>(
      `SELECT id, content_digest, connection_id, provider_key, source_revision,
              observed_at, captured_at
       FROM transfers.source_snapshots
       WHERE id = $1::uuid AND owner_membership_id = $2::uuid
         AND import_source_kind = 'verified-connection'`,
      [snapshotId, memberId],
    )).rows[0]
    if (header === undefined) return undefined
    const projectedLists = await readSnapshotLists(this.context.pool, snapshotId)
    return {
      schemaVersion: 'source-snapshot-detail.v2',
      snapshotId: header.id,
      snapshotVersion: snapshotVersion(header.id, header.content_digest),
      connectionId: header.connection_id,
      providerKey: header.provider_key,
      sourceRevision: header.source_revision,
      listCount: projectedLists.length,
      itemCount: projectedLists.reduce((sum, list) => sum + list.itemCount, 0),
      unresolvedItemCount: projectedLists.reduce(
        (sum, list) => sum + list.unresolvedItemCount,
        0,
      ),
      observedAt: header.observed_at.toISOString(),
      capturedAt: header.captured_at.toISOString(),
      lists: projectedLists,
    }
  }
}
