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
  | Readonly<{ kind: 'include' | 'remove' | 'restore'; placeIds: readonly string[] }>
)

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
}>

export interface PersonalPlaces {
  change(input: PersonalPlaceChange): Promise<LibraryWriteResult<PersonalPlaceReceipt>>
  list(input: Readonly<{
    memberId: string
    collectionId: string
    reviewIds?: readonly string[]
  }>): Promise<Readonly<{
    version: OpaqueVersion
    items: readonly PersonalPlace[]
  }> | undefined>
  search(input: Readonly<{
    memberId: string
    scope: 'recommendations' | 'history'
    query: string
  }>): Promise<readonly PersonalPlace[]>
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
