import { savesPersonalPlaces } from '../../../application/import-materialization/destination.js'
import {
  deterministicOperationId,
  readOpaqueRevision,
} from '../../../application/identity.js'
import type {
  ImportPlanCommandRequestV2,
  ImportPlanCommandRequestV3,
  ImportPlanCommandRequestV4,
  ImportPlanV2,
  ImportPlanV3,
  ImportPlanV4,
  SnapshotList,
  TransferCommandResult,
} from '../../../domain/model.js'
import { ImportPlanProjection } from './import-plan-projection.js'
import { ProviderTransferContext } from './provider-transfer-context.js'
import { ProviderSourceSnapshots } from './source-snapshots.js'
import { SourceSnapshotProjection } from './source-snapshot-projection.js'

type ImportPlan = ImportPlanV2 | ImportPlanV3 | ImportPlanV4
type ImportPlanCommand = ImportPlanCommandRequestV2 | ImportPlanCommandRequestV3 |
  ImportPlanCommandRequestV4
type ImportPlanContractMajor = 2 | 3 | 4

export class ImportPlanDrafts {
  constructor(
    private readonly context: ProviderTransferContext,
    private readonly snapshots: ProviderSourceSnapshots,
    private readonly sourceSnapshots: SourceSnapshotProjection,
    private readonly projection: ImportPlanProjection,
  ) {}

  createV2(
    memberId: string,
    command: Extract<ImportPlanCommandRequestV2, { kind: 'create' }>,
  ): Promise<TransferCommandResult<ImportPlanV2>> {
    return this.create(memberId, command, 2) as Promise<TransferCommandResult<ImportPlanV2>>
  }

  createV3(
    memberId: string,
    command: Extract<ImportPlanCommandRequestV3, { kind: 'create' }>,
  ): Promise<TransferCommandResult<ImportPlanV3>> {
    return this.create(memberId, command, 3) as Promise<TransferCommandResult<ImportPlanV3>>
  }

  createV4(
    memberId: string,
    command: Extract<ImportPlanCommandRequestV4, { kind: 'create' }>,
  ): Promise<TransferCommandResult<ImportPlanV4>> {
    return this.create(memberId, command, 4) as Promise<TransferCommandResult<ImportPlanV4>>
  }

  private async create(
    memberId: string,
    command: Extract<ImportPlanCommand, { kind: 'create' }>,
    contractMajor: ImportPlanContractMajor,
  ): Promise<TransferCommandResult<ImportPlan>> {
    const kind = contractMajor === 2 ? 'import-plan-create'
      : `import-plan-v${contractMajor}-create`
    const fingerprint = this.context.fingerprint({ memberId, command })
    const at = this.context.now().toISOString()
    const snapshot = contractMajor === 4
      ? await this.sourceSnapshots.getV3(memberId, command.snapshotId)
      : await this.snapshots.get(memberId, command.snapshotId)
    if (snapshot === undefined) {
      return this.reject(
        command.commandId, memberId, kind, fingerprint, 'not-found', at, contractMajor,
      )
    }
    if (snapshot.snapshotVersion !== command.expectedSnapshotVersion) {
      return this.reject(
        command.commandId, memberId, kind, fingerprint, 'snapshot-changed', at, contractMajor,
      )
    }
    const personal = savesPersonalPlaces(snapshot.providerKey)
    const evidenceItems = contractMajor >= 3 && !personal
      ? await this.snapshots.materializationEvidenceItems(memberId, command.snapshotId)
      : new Map<string, never>()
    if (new Set(command.mappings.map((mapping) => mapping.sourceListId)).size !==
      command.mappings.length) {
      return this.reject(
        command.commandId, memberId, kind, fingerprint, 'invalid-selection', at, contractMajor,
      )
    }
    const targetKinds = new Map<string, 'new' | 'existing'>()
    for (const { target } of command.mappings) {
      const previous = targetKinds.get(target.collectionId)
      if (previous && (previous === 'new' || target.kind === 'new')) {
        return this.reject(
          command.commandId, memberId, kind, fingerprint, 'invalid-selection', at, contractMajor,
        )
      }
      targetKinds.set(target.collectionId, target.kind)
    }
    const sourceLists = new Map(snapshot.lists.map(list => [list.sourceListId, list]))
    const oneShotMethod = personal && 'source' in snapshot && snapshot.source.kind === 'one-shot'
      ? snapshot.source.acquisitionMethod : undefined
    const importSource = {
      ...(oneShotMethod ? { oneShotMethod } : {}),
      memberId, providerKey: snapshot.providerKey,
      importSourceId: 'source' in snapshot ? snapshot.source.importSourceId : snapshot.connectionId,
    }
    const collections = this.context.collections
    const personalTargets = personal
      ? await collections.readPersonalImportTargets?.({ ...importSource, mappings: command.mappings })
      : undefined
    if (personal && !personalTargets) throw new Error('Personal import targets unavailable')
    const prepared: Array<{
      sourceList: SnapshotList
      target: typeof command.mappings[number]['target']
      existingPlaceIds: ReadonlySet<string>
      expectedBindingVersion: string | null
    }> = []
    for (const mapping of command.mappings) {
      const sourceList = sourceLists.get(mapping.sourceListId)
      if (sourceList === undefined) {
        return this.reject(
          command.commandId, memberId, kind, fingerprint, 'invalid-selection', at, contractMajor,
        )
      }
      let existingPlaceIds: ReadonlySet<string> = new Set()
      const binding = personalTargets
        ? personalTargets.get(mapping.sourceListId)?.binding
        : await collections.readImportBinding({ ...importSource, sourceListId: mapping.sourceListId })
      // Reopening a known list proposes the existing destination in the draft.
      // An explicit, conflicting existing destination must never be redirected.
      const reuse = personal && binding && mapping.target.kind === 'new'
      if (binding && !reuse && binding.collectionId !== mapping.target.collectionId) {
        return this.reject(
          command.commandId, memberId, kind, fingerprint, 'invalid-selection', at, contractMajor,
        )
      }
      const exported = personal ? undefined : await collections.read({
        memberId, collectionId: mapping.target.collectionId,
      })
      const observed = personalTargets ? personalTargets.get(mapping.sourceListId)?.observed : exported
      if (reuse && !observed) {
        return this.reject(command.commandId, memberId, kind, fingerprint, 'not-found', at, contractMajor)
      }
      if (mapping.target.kind === 'existing') {
        if (observed === undefined) {
          return this.reject(
            command.commandId, memberId, kind, fingerprint, 'not-found', at, contractMajor,
          )
        }
        if (observed.collectionVersion !== mapping.target.expectedCollectionRevision) {
          return this.reject(
            command.commandId, memberId, kind, fingerprint, 'collection-changed', at,
            contractMajor,
          )
        }
        if (exported) existingPlaceIds = new Set(exported.items.map(item => item.placeId))
      } else if (observed !== undefined && !reuse) {
        return this.reject(
          command.commandId, memberId, kind, fingerprint, 'invalid-selection', at, contractMajor,
        )
      }
      prepared.push({
        sourceList,
        target: reuse && observed ? {
          kind: 'existing', collectionId: observed.collectionId, expectedCollectionRevision: observed.collectionVersion,
        } : mapping.target,
        existingPlaceIds,
        expectedBindingVersion: binding?.bindingVersion ?? null,
      })
    }
    const client = await this.context.pool.connect()
    try {
      await client.query('BEGIN')
      await this.context.lockCommand(client, command.commandId)
      const prior = await this.context.prior<ImportPlan>(
        client,
        { commandId: command.commandId, memberId, kind, fingerprint },
        async (reference, receiptClient) => reference.kind === 'import-plan'
          ? this.project(receiptClient, memberId, reference.id, contractMajor)
          : undefined,
      )
      if (prior !== undefined && prior !== 'pending') {
        await client.query('COMMIT')
        return prior
      }
      await client.query(
        `INSERT INTO transfers.import_plans (
           id, owner_membership_id, snapshot_id, snapshot_digest, state, revision,
           blocked_reason, approval_command_id, contract_major, created_at, updated_at
         ) VALUES ($1::uuid,$2::uuid,$3::uuid,$4,'draft',1,NULL,NULL,$5,$6::timestamptz,$6::timestamptz)`,
        [command.planId, memberId, command.snapshotId,
          readOpaqueRevision('source-snapshot', snapshot.snapshotVersion, snapshot.snapshotId),
          contractMajor, at],
      )
      await client.query(
        `INSERT INTO transfers.import_plan_source_lists (plan_id, snapshot_id, source_list_id)
         SELECT $1::uuid, $2::uuid, source_list_id FROM unnest($3::text[]) AS lists(source_list_id)`,
        [command.planId, command.snapshotId, prepared.map(entry => entry.sourceList.sourceListId)],
      )
      const mappingRows = prepared.map(({ sourceList, target, expectedBindingVersion }) => ({
        source_list_id: sourceList.sourceListId, target_kind: target.kind, collection_id: target.collectionId,
        target_name: target.kind === 'new' ? target.name : null,
        collection_version: target.kind === 'existing' ? target.expectedCollectionRevision : null,
        binding_version: expectedBindingVersion,
        operation_id: deterministicOperationId('import-plan', command.planId, sourceList.sourceListId),
      }))
      await client.query(
        `INSERT INTO transfers.import_plan_mappings (
             plan_id, source_list_id, target_kind, target_collection_id, target_name,
             expected_collection_version, expected_binding_version,
             materialization_state, materialization_operation_id,
             collection_version, rejection_code
         )
         SELECT $1::uuid, source_list_id, target_kind, collection_id, target_name,
                collection_version, binding_version, 'pending', operation_id, NULL, NULL
         FROM jsonb_to_recordset($2::jsonb) AS mapping(
           source_list_id text, target_kind text, collection_id uuid, target_name text,
           collection_version text, binding_version text, operation_id uuid
         )`,
        [command.planId, JSON.stringify(mappingRows)],
      )
      const decisions = prepared.flatMap(entry => entry.sourceList.items.map(item => {
          const evidence = personal && item.observedName.trim()
            ? { sourceObservationId: null, placeCandidateId: null, snapshotId: snapshot.snapshotId }
            : evidenceItems.get(JSON.stringify([
                entry.sourceList.sourceListId, item.sourceItemId,
              ]))
          const resolved = item.match.status === 'matched' && item.providerPlaceId !== null
            ? item.match.placeId
            : null
          const policyCreate = contractMajor >= 3 && resolved === null &&
            item.providerPlaceId !== null &&
            item.match.status === 'unresolved' && item.match.reason === 'missing-identity' &&
            evidence !== undefined
          const status = resolved === null
            ? policyCreate ? 'add' : 'unresolved'
            : entry.existingPlaceIds.has(resolved) ? 'already-present' : 'add'
          return {
            list_id: entry.sourceList.sourceListId, id: item.sourceItemId, resolved, status,
            decision: policyCreate ? 'policy-create' : resolved === null ? 'none' : 'snapshot-match',
            observation: policyCreate ? evidence.sourceObservationId : null,
            candidate: policyCreate ? evidence.placeCandidateId : null,
            snapshot: policyCreate ? evidence.snapshotId : null,
          }
      }))
      await client.query(
        `INSERT INTO transfers.import_plan_items (
             plan_id, source_list_id, source_item_id, resolved_place_id, preview_status, decision_kind,
             evidence_source_observation_id, evidence_place_candidate_id, evidence_snapshot_id
           )
           SELECT $1::uuid, list_id, id, resolved, status, decision, observation, candidate, snapshot
           FROM jsonb_to_recordset($2::jsonb) AS decision_item(
             list_id text, id text, resolved uuid, status text, decision text, observation uuid,
             candidate uuid, snapshot uuid
           )`,
        [command.planId, JSON.stringify(decisions)],
      )
      const value = await this.project(client, memberId, command.planId, contractMajor)
      if (value === undefined) throw new Error('import plan projection unavailable')
      const result = await this.context.recordAccepted(client, {
        commandId: command.commandId, memberId, kind, fingerprint, value, at,
        reference: {
          kind: 'import-plan', id: value.planId, acceptedRevision: value.planRevision,
        },
      })
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally { client.release() }
  }

  decideV2(
    memberId: string,
    command: Extract<ImportPlanCommandRequestV2, { kind: 'decide-item' }>,
  ): Promise<TransferCommandResult<ImportPlanV2>> {
    return this.decide(memberId, command, 2) as Promise<TransferCommandResult<ImportPlanV2>>
  }

  decideV3(
    memberId: string,
    command: Extract<ImportPlanCommandRequestV3, { kind: 'decide-item' }>,
  ): Promise<TransferCommandResult<ImportPlanV3>> {
    return this.decide(memberId, command, 3) as Promise<TransferCommandResult<ImportPlanV3>>
  }

  decideV4(
    memberId: string,
    command: Extract<ImportPlanCommandRequestV4, { kind: 'decide-item' }>,
  ): Promise<TransferCommandResult<ImportPlanV4>> {
    return this.decide(memberId, command, 4) as Promise<TransferCommandResult<ImportPlanV4>>
  }

  private async decide(
    memberId: string,
    command: Extract<ImportPlanCommand, { kind: 'decide-item' }>,
    contractMajor: ImportPlanContractMajor,
  ): Promise<TransferCommandResult<ImportPlan>> {
    const kind = contractMajor === 2
      ? 'import-plan-decide-item'
      : `import-plan-v${contractMajor}-decide-item`
    const fingerprint = this.context.fingerprint({ memberId, command })
    const at = this.context.now().toISOString()
    const client = await this.context.pool.connect()
    try {
      await client.query('BEGIN')
      await this.context.lockCommand(client, command.commandId)
      const prior = await this.context.prior<ImportPlan>(
        client,
        { commandId: command.commandId, memberId, kind, fingerprint },
        async (reference, receiptClient) => reference.kind === 'import-plan'
          ? this.project(receiptClient, memberId, reference.id, contractMajor)
          : undefined,
      )
      if (prior !== undefined && prior !== 'pending') {
        await client.query('COMMIT')
        return prior
      }
      const plan = (await client.query<{ revision: string; state: string }>(
        `SELECT revision::text, state FROM transfers.import_plans
         WHERE id = $1::uuid AND owner_membership_id = $2::uuid
           AND contract_major = $3 FOR UPDATE`,
        [command.planId, memberId, contractMajor],
      )).rows[0]
      if (plan === undefined) return this.rejectInTransaction(
        client, command.commandId, memberId, kind, fingerprint, 'not-found', at,
      )
      if (plan.state !== 'draft' ||
        readOpaqueRevision('import-plan', command.expectedPlanRevision,
          command.planId) !== plan.revision) {
        return this.rejectInTransaction(
          client, command.commandId, memberId, kind, fingerprint, 'revision-conflict', at,
        )
      }
      const item = (await client.query<{
        provider_place_id: string | null
        target_kind: 'new' | 'existing'
        target_collection_id: string
        expected_collection_version: string | null
      }>(
        `SELECT snapshot_item.provider_place_id, mapping.target_kind,
                mapping.target_collection_id, mapping.expected_collection_version
         FROM transfers.import_plan_items AS planned
         JOIN transfers.import_plans AS plan ON plan.id = planned.plan_id
         JOIN transfers.import_plan_mappings AS mapping
           ON mapping.plan_id = planned.plan_id AND mapping.source_list_id = planned.source_list_id
         JOIN transfers.source_snapshot_items AS snapshot_item
           ON snapshot_item.snapshot_id = plan.snapshot_id
          AND snapshot_item.source_list_id = planned.source_list_id
          AND snapshot_item.source_item_id = planned.source_item_id
         WHERE planned.plan_id = $1::uuid AND planned.source_list_id = $2
           AND planned.source_item_id = $3 AND plan.contract_major = $4`,
        [command.planId, command.sourceListId, command.sourceItemId, contractMajor],
      )).rows[0]
      if (item === undefined) return this.rejectInTransaction(
        client, command.commandId, memberId, kind, fingerprint, 'not-found', at,
      )
      let resolvedPlaceId: string | null = null
      let status: 'add' | 'already-present' | 'skipped'
      if (command.decision.kind === 'skip') {
        status = 'skipped'
      } else {
        if (item.provider_place_id === null) return this.rejectInTransaction(
          client, command.commandId, memberId, kind, fingerprint, 'invalid-selection', at,
        )
        const place = await client.query(
          'SELECT 1 FROM places.canonical_places WHERE id = $1::uuid',
          [command.decision.placeId],
        )
        if (place.rows[0] === undefined) return this.rejectInTransaction(
          client, command.commandId, memberId, kind, fingerprint, 'not-found', at,
        )
        resolvedPlaceId = command.decision.placeId
        status = 'add'
        if (item.target_kind === 'existing') {
          const observed = await this.context.collections.read({
            memberId,
            collectionId: item.target_collection_id,
          })
          if (observed === undefined ||
            observed.collectionVersion !== item.expected_collection_version) {
            return this.rejectInTransaction(
              client, command.commandId, memberId, kind, fingerprint, 'collection-changed', at,
            )
          }
          if (observed.items.some((candidate) => candidate.placeId === resolvedPlaceId)) {
            status = 'already-present'
          }
        }
      }
      await client.query(
        `UPDATE transfers.import_plan_items
         SET resolved_place_id = $4::uuid, preview_status = $5, decision_kind = $6,
             evidence_source_observation_id = NULL, evidence_place_candidate_id = NULL,
             evidence_snapshot_id = NULL
         WHERE plan_id = $1::uuid AND source_list_id = $2 AND source_item_id = $3`,
        [command.planId, command.sourceListId, command.sourceItemId,
          resolvedPlaceId, status, command.decision.kind],
      )
      await client.query(
        `UPDATE transfers.import_plans
         SET revision = revision + 1,
             updated_at = greatest(updated_at + interval '1 millisecond', $3::timestamptz)
         WHERE id = $1::uuid AND owner_membership_id = $2::uuid
           AND contract_major = $4`,
        [command.planId, memberId, at, contractMajor],
      )
      const value = await this.project(client, memberId, command.planId, contractMajor)
      if (value === undefined) throw new Error('import plan projection unavailable')
      const result = await this.context.recordAccepted(client, {
        commandId: command.commandId, memberId, kind, fingerprint, value, at,
        reference: {
          kind: 'import-plan', id: value.planId, acceptedRevision: value.planRevision,
        },
      })
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally { client.release() }
  }

  private reject(
    commandId: string,
    memberId: string,
    kind: string,
    fingerprint: string,
    code: Parameters<ProviderTransferContext['rejectStandalone']>[0]['code'],
    at: string,
    contractMajor: ImportPlanContractMajor,
  ) {
    return this.context.rejectStandalone<ImportPlan>({
      commandId, memberId, kind, fingerprint, code, at,
      resolveReference: async (reference, client) => reference.kind === 'import-plan'
        ? this.project(client, memberId, reference.id, contractMajor)
        : undefined,
    })
  }

  private rejectInTransaction(
    client: import('pg').PoolClient,
    commandId: string,
    memberId: string,
    kind: string,
    fingerprint: string,
    code: Parameters<ProviderTransferContext['rejectInTransaction']>[1]['code'],
    at: string,
  ) {
    return this.context.rejectInTransaction<ImportPlan>(client, {
      commandId, memberId, kind, fingerprint, code, at,
    })
  }

  private project(
    client: Pick<import('pg').PoolClient, 'query'>,
    memberId: string,
    planId: string,
    contractMajor: ImportPlanContractMajor,
  ): Promise<ImportPlan | undefined> {
    if (contractMajor === 2) return this.projection.getWithClientV2(client, memberId, planId)
    if (contractMajor === 3) return this.projection.getWithClientV3(client, memberId, planId)
    return this.projection.getWithClientV4(client, memberId, planId)
  }
}
