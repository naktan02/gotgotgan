import { maximumImportItems, type PersonalImportV1, type PersonalImportResultV1 } from '@place/contracts/transfers'

import type { SourceSnapshotCaptureV3 } from '../domain/model.js'
import { googleReference } from './google-maps.js'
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

// Member-supplied provenance describes the parser, never account authority.
function provenance(input: PersonalImportV1): PersonalBatch['provenance'] {
  if (input.providerKey === 'naver') return { acquisitionKind: 'browser-network', parserVersion: 'naver-member.v1' }
  return input.source === 'maps-browser'
    ? { acquisitionKind: 'browser-network', parserVersion: 'google-maps-member.v1' }
    : { acquisitionKind: 'account-export', parserVersion: 'google-takeout.v1' }
}

function memberLists(input: PersonalImportV1): List[] {
  return input.lists.map(({ listId, name, bookmarks }, sourcePosition) => {
    const seen = new Map<string, number>()
    const items = bookmarks.map((item, position) => {
      const { comment } = item
      const notes = { ...(item.note ? { note: item.note } : {}), ...(comment ? { comment } : {}) }
      const common = {
        observedName: item.name, observedAddress: item.address ?? null, observedLocation: item.location ?? null,
        sourcePosition: position, match: { status: 'unresolved', reason: 'missing-identity' } as const,
        ...(item.note || comment ? { privateNotes: notes } : {}),
      }
      if ('bookmarkId' in item) {
        return { ...common, observedCategory: item.category ?? null, sourceItemId: item.bookmarkId,
          providerPlaceId: item.providerPlaceId ?? 'pin:' + transferFingerprint([listId, item.bookmarkId]) }
      }
      const ref = googleReference(item)
      if (!ref) throw new InvalidPersonalImport()
      const ordinal = seen.get(ref) ?? 0
      seen.set(ref, ordinal + 1)
      return { ...common, observedCategory: null, sourceItemId: transferFingerprint([ref, ordinal]), providerPlaceId: ref }
    })
    return { sourceListId: listId, observedName: name, sourcePosition, items }
  })
}

export function personalBatch(input: PersonalImportV1): PersonalBatch {
  const lists = memberLists(input)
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
    provenance: provenance(input),
  }
}
