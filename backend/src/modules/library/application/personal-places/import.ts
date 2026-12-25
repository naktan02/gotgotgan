import type { ImportedCollectionMaterialization } from '../../domain/collection-first.js'

export type PersonalImport = Readonly<{
  planId: string
  context: ImportedCollectionMaterialization['context']
  source: ImportedCollectionMaterialization['source'] & {
    providerKey: 'naver'
    oneShotMethod?: 'remote-browser' | 'shared-link' | 'member-capture'
  }
  target: { kind: 'new'; collectionId: string; name: string } |
    { kind: 'existing'; collectionId: string; expectedVersion: string }
  expectedBindingVersion?: string
  items: readonly { sourceItemId: string; providerPlaceId: string; name: string }[]
}>
