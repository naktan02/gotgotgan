import { maximumImportItems, type PersonalImportV1, type PersonalImportResultV1 } from '@place/contracts/transfers'

import type { SourceSnapshotCaptureV3 } from '../domain/model.js'
import { transferFingerprint } from './identity.js'

type List = SourceSnapshotCaptureV3['lists'][number]
export type PersonalBatch = Readonly<{
  commandId: string
  providerKey: PersonalImportV1['providerKey']
  provenance: SourceSnapshotCaptureV3['provenance']
  groups: List[][]
}>
export type SavePersonalBatch = (memberId: string, batch: PersonalBatch) => Promise<PersonalImportResultV1 | 'conflict'>

export class InvalidPersonalImport extends Error {}

function naverLists(input: PersonalImportV1): List[] {
  return input.lists.map(({ listId, name, bookmarks }, sourcePosition) => ({
    sourceListId: listId, observedName: name, sourcePosition,
    items: bookmarks.map((item, position) => ({
      sourceItemId: item.bookmarkId,
      providerPlaceId: item.providerPlaceId ?? 'pin:' + transferFingerprint([listId, item.bookmarkId]),
      observedName: item.name, observedAddress: item.address ?? null, observedCategory: item.category ?? null,
      observedLocation: item.location ?? null, sourcePosition: position,
      match: { status: 'unresolved', reason: 'missing-identity' },
    })),
  }))
}

export function personalBatch(input: PersonalImportV1): PersonalBatch {
  const lists = naverLists(input)
  const seen = new Set<string>()
  const groups: List[][] = []
  let size = 0
  let count = 0
  for (const list of lists) {
    if (seen.has(list.sourceListId) || new Set(list.items.map(i => i.sourceItemId)).size !== list.items.length) {
      throw new InvalidPersonalImport()
    }
    seen.add(list.sourceListId)
    count += list.items.length
    if (count > 50000) throw new InvalidPersonalImport()
    // A list is indivisible. Only cut between lists to preserve binding and review semantics.
    if (!groups.length || groups.at(-1)!.length >= 50 || size + list.items.length > maximumImportItems) {
      groups.push([])
      size = 0
    }
    groups.at(-1)!.push(list)
    size += list.items.length
  }
  return {
    providerKey: input.providerKey, commandId: input.commandId, groups,
    provenance: { acquisitionKind: 'browser-network', parserVersion: 'naver-member.v1' },
  }
}
