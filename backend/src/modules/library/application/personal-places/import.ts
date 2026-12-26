import type { ImportedCollectionMaterialization } from '../../domain/collection-first.js'

export type PersonalImport = Readonly<{
  planId: string
  context: ImportedCollectionMaterialization['context']
  source: ImportedCollectionMaterialization['source'] & {
    providerKey: 'naver' | 'google'
    oneShotMethod?: 'remote-browser' | 'shared-link' | 'member-capture'
  }
  target: { kind: 'new'; collectionId: string; name: string } |
    { kind: 'existing'; collectionId: string; expectedVersion: string }
  expectedBindingVersion?: string
  items: readonly {
    sourceItemId: string; providerPlaceId: string; name: string
    address?: string | null; category?: string | null
    location?: { latitude: number; longitude: number } | null
    privateNotes?: Record<string, string> | null
    choices?: Partial<Record<'name' | 'note' | 'comment', {
      before: string | null; choice: 'ignore' | 'overwrite'
    }>> | null
  }[]
}>
