import { deterministicOperationId } from '../identity.js'
import type {
  VerifiedSourcePlaceMaterialization,
  VerifiedSourcePlaceMaterializerPort,
} from './verified-source-place-materializer.js'
import type { ClaimedImportOperation, ImportLease } from './lease.js'

export type PolicyCreateRow = Readonly<{
  item_key: string | null
  checkpoint_place_id: string | null
  provider_key: string
  source_list_id: string
  source_item_id: string
  provider_place_id: string | null
  match_reason: string | null
  source_observation_id: string | null
  place_candidate_id: string | null
  detail_normalized_at: Date | null
  evidence_snapshot_id: string | null
  acquisition_kind: NonNullable<VerifiedSourcePlaceMaterialization['snapshotEvidence']>['acquisitionKind'] | null
  parser_version: string | null
  content_digest: string
  observed_at: Date
  captured_at: Date
  observed_name: string
  observed_address: string | null
  observed_category: string | null
  provider_listed_facts: import('../../domain/provider-listed-facts.js').ProviderListedFactsV1 | null
  latitude: number | null
  longitude: number | null
}>

export interface SourcePlaceStore {
  policyCreateRows(operation: ClaimedImportOperation, sourceListId: string): Promise<readonly PolicyCreateRow[]>
  checkpoint(operation: ClaimedImportOperation, itemKey: string, placeId: string): Promise<'ready' | 'cancelled'>
}

export class SourcePlaceResolution {
  constructor(
    private readonly store: SourcePlaceStore,
    private readonly materializer: VerifiedSourcePlaceMaterializerPort,
    private readonly lease: ImportLease,
  ) {}

  async resolveMapping(
    operation: ClaimedImportOperation,
    sourceListId: string,
  ): Promise<'ready' | 'cancelled'> {
    const rows = await this.store.policyCreateRows(operation, sourceListId)
    for (const row of rows) {
      const snapshotEvidence = row.evidence_snapshot_id === null ? undefined :
        this.snapshotEvidence(row)
      if (row.item_key === null || row.provider_place_id === null ||
        row.match_reason !== 'missing-identity' || (snapshotEvidence === undefined && (
          row.source_observation_id === null || row.place_candidate_id === null ||
          row.detail_normalized_at === null))) {
        throw new Error('import-invariant-violated')
      }
      if (row.checkpoint_place_id !== null) continue
      const itemKey = row.item_key
      const providerPlaceId = row.provider_place_id
      const sourceObservationId = row.source_observation_id ?? deterministicOperationId(
        'transfer-snapshot-observation', row.evidence_snapshot_id!, row.source_list_id, row.source_item_id,
      )
      const placeCandidateId = row.place_candidate_id ?? deterministicOperationId(
        'transfer-snapshot-candidate', row.evidence_snapshot_id!, row.source_list_id, row.source_item_id,
      )
      const evidenceAt = row.detail_normalized_at ?? row.captured_at
      const resolved = await this.lease.withHeartbeat(operation, () => this.materializer.materialize({
        decisionId: deterministicOperationId(
          'transfer-policy-create-decision', operation.id, row.source_list_id, row.source_item_id,
        ),
        proposedPlaceId: deterministicOperationId(
          'transfer-policy-create-place', operation.id, row.source_list_id, row.source_item_id,
        ),
        providerKey: row.provider_key,
        providerPlaceId,
        sourceObservationId,
        placeCandidateId,
        occurredAt: new Date(Math.max(
          operation.created_at.getTime(), evidenceAt.getTime(),
        )).toISOString(),
        ...(snapshotEvidence === undefined ? {} : { snapshotEvidence }),
      }))
      if (await this.store.checkpoint(operation, itemKey, resolved.placeId) === 'cancelled') {
        return 'cancelled'
      }
    }
    return 'ready'
  }

  private snapshotEvidence(row: PolicyCreateRow) {
    if (row.acquisition_kind === null || row.parser_version === null ||
      row.observed_name.trim().length === 0) throw new Error('import-invariant-violated')
    return {
      acquisitionKind: row.acquisition_kind,
      parserVersion: row.parser_version,
      payloadChecksum: row.content_digest,
      observedAt: row.observed_at.toISOString(),
      acquiredAt: row.captured_at.toISOString(),
      name: row.observed_name,
      address: row.observed_address,
      categoryLabel: row.observed_category,
      ...(row.provider_listed_facts === null ? {} : { providerListedFacts: row.provider_listed_facts }),
      location: row.latitude === null || row.longitude === null
        ? null : { latitude: row.latitude, longitude: row.longitude },
    }
  }
}
