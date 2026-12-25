import type { LibraryWriteResult, OpaqueVersion, WriteContext } from '../../domain/collection-first.js'

export type PersonalPlaceInput = Readonly<{
  name: string
  note?: string
  source?: Readonly<{ provider: 'naver' | 'google' | 'kakao'; placeId: string }>
}>

export type PersonalPlaceChange = Readonly<{
  context: WriteContext
  collectionId: string
  expectedVersion: OpaqueVersion
}> & (
  | Readonly<{ kind: 'save'; items: readonly PersonalPlaceInput[] }>
  | PersonalPlaceSelection
  | PersonalMenuChange
)
export type PersonalPlaceSelection = Readonly<{ kind: 'include' | 'remove' | 'restore'; placeIds: readonly string[] }>
export type PersonalMenuChange = Readonly<{ kind: 'confirm-menu' | 'remove-menu'; placeId: string; label: string }>

export type PersonalPlaceReceipt = Readonly<{
  added: readonly string[]
  removed: readonly string[]
  review: readonly string[]
  version: OpaqueVersion
}>

export type PersonalPlace = Readonly<{
  id: string
  name: string | null
  canonicalPlaceId: string | null
  note: string | null
  importedNotes?: readonly { provider: 'google' | 'naver'; kind: 'note' | 'comment'; text: string }[]
  matchedMenu?: Readonly<{ label: string; confirmedAt: string }>
}>

export type PersonalPage = Readonly<{
  items: readonly PersonalPlace[]
  nextCursor?: string
}>

type PageRequest = Readonly<{
  memberId: string
  limit?: number
  cursor?: string
}>

export interface PersonalPlaces {
  change(input: PersonalPlaceChange): Promise<LibraryWriteResult<PersonalPlaceReceipt>>
  list(input: PageRequest & Readonly<{
    collectionId: string
    importPlanId?: string
    reviewIds?: 'all' | readonly string[]
  }>): Promise<(PersonalPage & Readonly<{ version: OpaqueVersion }>) | undefined>
  search(input: PageRequest & (
    Readonly<{ scope: 'recommendations' | 'history'; query: string }> |
    Readonly<{ scope: 'menu'; query: string; inCollectionId?: string }>
  )): Promise<PersonalPage>
}

// Identical names alone are insufficient evidence of identity.
export function uniqueItems(items: readonly PersonalPlaceInput[]) {
  const seen = new Set<string>()
  return items.filter(({ source }) => {
    if (!source) return true
    const key = JSON.stringify([source.provider, source.placeId])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
