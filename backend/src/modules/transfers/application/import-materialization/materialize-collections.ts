import { savesPersonalPlaces } from './destination.js'
import type { ImportedCollectionMaterialization, ImportedCollectionMaterializerPort } from '../../domain/model.js'
import {
  ImportMaterializationLeaseLostError,
  type ClaimedImportOperation,
  type ImportLease,
} from './lease.js'
import type { SourcePlaceResolution } from './source-place-resolution.js'

export type MappingRow = Readonly<{
  source_list_id: string
  observed_name: string
  source_position: number
  provider_key: string
  acquisition_method: 'remote-browser' | 'shared-link' | null
  import_source_id: string
  import_source_kind: 'verified-connection' | 'one-shot'
  connection_id: string | null
  target_kind: 'new' | 'existing'
  target_collection_id: string
  target_name: string | null
  expected_collection_version: string | null
  expected_binding_version: string | null
  materialization_operation_id: string
  materialization_state: 'pending' | 'applied'
  collection_version: string | null
}>

export type MappingItem = Readonly<{
  source_item_id: string
  provider_place_id: string
  resolved_place_id: string | null
  source_position: number
}>

export type PersonalImportTarget = Omit<ImportedCollectionMaterialization, 'source' | 'items'> & {
  planId: string
  source: ImportedCollectionMaterialization['source'] & {
    providerKey: 'naver'
    oneShotMethod?: 'remote-browser' | 'shared-link'
  }
}

export interface MappingStore {
  mappings(operation: ClaimedImportOperation): Promise<readonly MappingRow[]>
  applyPersonal(operation: ClaimedImportOperation, mapping: MappingRow, target: PersonalImportTarget): Promise<
    { version: string } | { code: string } | 'cancelled'
  >
  items(operation: ClaimedImportOperation, mapping: MappingRow): Promise<readonly MappingItem[]>
  markApplied(operation: ClaimedImportOperation, mapping: MappingRow, version: string): Promise<boolean>
  complete(operation: ClaimedImportOperation): Promise<'completed' | 'cancelled'>
  block(operation: ClaimedImportOperation, mapping: MappingRow, code: string): Promise<'blocked' | 'cancelled'>
}

export class MaterializeCollections {
  constructor(
    private readonly store: MappingStore,
    private readonly materializer: ImportedCollectionMaterializerPort,
    private readonly sourcePlaces: SourcePlaceResolution,
    private readonly lease: ImportLease,
  ) {}

  async run(operation: ClaimedImportOperation) {
    const mappings = await this.store.mappings(operation)
    const versions = new Map<string, string>()
    for (const mapping of mappings) {
      const leaseState = await this.lease.state(operation)
      if (leaseState === 'lost') throw new ImportMaterializationLeaseLostError()
      if (leaseState === 'cancel-requested') return await this.lease.acknowledgeCancel(operation)
      if (mapping.materialization_state === 'applied') {
        if (mapping.collection_version === null) throw new Error('import-invariant-violated')
        versions.set(mapping.target_collection_id, mapping.collection_version)
        continue
      }
      const target: ImportedCollectionMaterialization['target'] =
        mapping.target_kind === 'new'
          ? { kind: 'new', collectionId: mapping.target_collection_id, name: mapping.target_name! }
          : { kind: 'existing', collectionId: mapping.target_collection_id,
              expectedVersion: versions.get(mapping.target_collection_id) ??
                mapping.expected_collection_version! }
      const command = {
        context: {
          operationId: mapping.materialization_operation_id,
          memberId: operation.owner_membership_id,
          occurredAt: operation.created_at.toISOString(),
        },
        source: {
          providerKey: mapping.provider_key,
          importSourceId: mapping.import_source_id,
          importSourceKind: mapping.import_source_kind,
          connectionId: mapping.connection_id,
          sourceListId: mapping.source_list_id,
          sourcePosition: mapping.source_position,
          observedName: mapping.observed_name,
        },
        target,
        ...(mapping.expected_binding_version === null ? {}
          : { expectedBindingVersion: mapping.expected_binding_version }),
      }
      if (savesPersonalPlaces(mapping.provider_key)) {
        const oneShot = mapping.import_source_kind === 'one-shot'
        if (oneShot && !['remote-browser', 'shared-link'].includes(mapping.acquisition_method ?? '')) {
          throw new Error('import-invariant-violated')
        }
        const saved = await this.store.applyPersonal(operation, mapping, {
          ...command, planId: operation.resource_id,
          source: {
            ...command.source, providerKey: mapping.provider_key,
            ...(oneShot ? { oneShotMethod: mapping.acquisition_method! } : {}),
          },
        })
        if (saved === 'cancelled') return saved
        if ('code' in saved) return this.store.block(operation, mapping, saved.code)
        versions.set(mapping.target_collection_id, saved.version)
        continue
      }
      if (await this.sourcePlaces.resolveMapping(
        operation, mapping.source_list_id,
      ) === 'cancelled') return 'cancelled' as const
      const items = await this.store.items(operation, mapping)
      if (items.some((item) => item.resolved_place_id === null)) {
        throw new Error('import-invariant-violated')
      }
      const materialization: ImportedCollectionMaterialization = {
        ...command,
        items: items.map((item) => ({
          sourceItemId: item.source_item_id,
          providerPlaceId: item.provider_place_id,
          placeId: item.resolved_place_id!,
          sourcePosition: item.source_position,
        })),
      }
      const result = await this.lease.withHeartbeat(
        operation,
        () => this.materializer.materialize(materialization),
      )
      if (result.status === 'rejected') {
        return await this.store.block(operation, mapping, result.rejection.code)
      }
      versions.set(mapping.target_collection_id, result.value.version)
      if (await this.store.markApplied(operation, mapping, result.value.version)) {
        return 'cancelled' as const
      }
    }
    return this.store.complete(operation)
  }
}
