import type { OneShotMethod, OneShotBasis } from '../../../domain/model.js'
import { inTransaction } from '../../../../../platform/database/transaction.js'
import type {
  SourceSnapshotCaptureV3,
} from '../../../domain/model.js'
import type { PoolClient } from 'pg'
import { checkSnapshotSize, insertSnapshotRows } from './snapshot-rows.js'
import {
  ProviderTransferContext,
  type ProviderKey,
} from './provider-transfer-context.js'
import { SourceSnapshotProjection } from './source-snapshot-projection.js'

type OneShotSourceRow = Readonly<{
  acquisition_method: OneShotMethod
  authorization_basis: OneShotBasis
}>

/** Shared transaction implementation used by ordinary and lease-fenced one-shot writers. */
export async function recordOneShotSourceSnapshot(
  client: Pick<PoolClient, 'query'>,
  context: Pick<ProviderTransferContext, 'fingerprint' | 'now'>,
  input: SourceSnapshotCaptureV3,
): Promise<'applied' | 'replayed'> {
  checkSnapshotSize(input)
  const digest = context.fingerprint({
    source: input.source,
    providerKey: input.providerKey,
    sourceRevision: input.sourceRevision,
    provenance: input.provenance,
    observedAt: input.observedAt,
    capturedAt: input.capturedAt,
    lists: input.lists,
  })
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('gotgotgan.snapshot.v3:' || $1, 0))",
    [input.snapshotId],
  )
  const prior = (await client.query<{ content_digest: string }>(
    `SELECT content_digest FROM transfers.source_snapshots
     WHERE id = $1::uuid AND owner_membership_id = $2::uuid
       AND import_source_kind = 'one-shot'`,
    [input.snapshotId, input.ownerMemberId],
  )).rows[0]
  if (prior !== undefined) {
    if (prior.content_digest !== digest) throw new Error('source snapshot identity reused')
    return 'replayed'
  }
  const source = (await client.query<OneShotSourceRow>(
    `SELECT acquisition_method, authorization_basis
     FROM transfers.import_sources
     WHERE id = $1::uuid AND owner_membership_id = $2::uuid
       AND provider_key = $3 AND source_kind = 'one-shot'`,
    [input.source.importSourceId, input.ownerMemberId, input.providerKey],
  )).rows[0]
  if (source === undefined || source.acquisition_method !== input.source.acquisitionMethod ||
    source.authorization_basis !== input.source.authorizationBasis) {
    throw new Error('one-shot import source is unavailable')
  }
  await client.query(
    `INSERT INTO transfers.source_snapshots (
       id, owner_membership_id, connection_id, provider_key,
       import_source_id, import_source_kind, source_revision,
       acquisition_kind, parser_version, content_digest, observed_at, captured_at
     ) VALUES ($1::uuid,$2::uuid,NULL,$3,$4::uuid,'one-shot',$5,$6,$7,$8,
       $9::timestamptz,$10::timestamptz)`,
    [input.snapshotId, input.ownerMemberId, input.providerKey,
      input.source.importSourceId, input.sourceRevision,
      input.provenance.acquisitionKind, input.provenance.parserVersion,
      digest, input.observedAt, input.capturedAt],
  )
  await insertSnapshotRows(client, input, context.now)
  return 'applied'
}

/** Persists account-unverified snapshots without entering the Connector grant boundary. */
export class OneShotSourceSnapshots {
  private readonly projection: SourceSnapshotProjection

  constructor(private readonly context: ProviderTransferContext) {
    this.projection = new SourceSnapshotProjection(context)
  }

  async record(input: SourceSnapshotCaptureV3) {
    const status = await inTransaction(this.context.pool, client =>
      recordOneShotSourceSnapshot(client, this.context, input))
    const snapshot = await this.projection.getV3(input.ownerMemberId, input.snapshotId)
    if (!snapshot) throw new Error('source snapshot did not persist')
    return { status, snapshot }
  }
}
