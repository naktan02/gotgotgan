import type { LibraryWriteResult, OpaqueVersion, WriteContext } from '../../domain/collection-first.js'

export type PlaceDetails = Readonly<{
  address?: string
  category?: string
  location?: { latitude: number; longitude: number }
}>
export type SearchFilters = Readonly<{
  text?: string | undefined; region?: string | undefined; category?: string | undefined
  menu?: string | undefined; tagIds?: readonly string[] | undefined; visited?: boolean | undefined
  minVisits?: number | undefined; minRating?: number | undefined
  near?: { latitude: number; longitude: number; meters: number } | undefined
}>
export type FindRequest = Readonly<{
  scope: 'find'; filters: SearchFilters; collectionIds?: readonly string[] | undefined
  matchLists?: 'any' | 'all' | undefined; order?: 'newest' | 'oldest' | undefined
}>
export type PersonalPlaceInput = PlaceDetails & Readonly<{
  name: string
  note?: string
  source?: Readonly<{ provider: 'naver' | 'google' | 'kakao'; placeId: string }>
}>

export type ComposeLists = Readonly<{
  kind: 'compose'
  context: WriteContext
  collectionId: string
  name: string
  mode: 'copy' | 'move'
  sources: readonly { collectionId: string; expectedCollectionRevision: string }[]
  filters?: SearchFilters | undefined
  placeIds?: readonly string[] | undefined
}>

export type PersonalPlaceChange = Readonly<{
  context: WriteContext
  collectionId: string
  expectedVersion: OpaqueVersion
}> & (
  | Readonly<{ kind: 'save'; items: readonly PersonalPlaceInput[] }>
  | PersonalPlaceSelection
  | PersonalMenuChange
  | Readonly<{ kind: 'share-labels'; publicationId: string; labels: readonly { placeId: string; label: string }[] }>
  | Readonly<{ kind: 'classify'; placeId: string; expectedPlaceRevision: string; tagIds: readonly string[]; rating: number | null }>
  | Readonly<{
      kind: 'edit'; placeId: string; expectedPlaceRevision: string; name: string; note: string | null
      address: string | null; category: string | null; location: NonNullable<PlaceDetails['location']> | null
    }>
)
export type PersonalPlaceSelection = Readonly<{ kind: 'include' | 'remove' | 'restore'; placeIds: readonly string[] }>
export type PersonalMenuChange = Readonly<{ kind: 'confirm-menu' | 'remove-menu'; placeId: string; label: string; priceKrw?: number }>

export type PersonalPlaceReceipt = Readonly<{
  added: readonly string[]
  removed: readonly string[]
  review: readonly string[]
  version: OpaqueVersion
}>

export type PersonalPlace = PlaceDetails & Readonly<{
  id: string
  name: string | null
  canonicalPlaceId: string | null
  note: string | null
  providers?: readonly string[]
  menus?: readonly string[]
  menuPrices?: readonly { label: string; priceKrw: number }[]
  importedNotes?: readonly { provider: 'google' | 'naver'; kind: 'note' | 'comment'; text: string }[]
  privateRevision?: string
  privateRating?: number | null
  privateTagIds?: readonly string[]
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
  shared(input: PageRequest & { publicationId: string }): Promise<{
    items: readonly Pick<PersonalPlace, 'id' | 'name' | 'canonicalPlaceId'>[]
    publicationVersion: OpaqueVersion
    nextCursor?: string
  } | undefined>
  change(input: PersonalPlaceChange | ComposeLists): Promise<LibraryWriteResult<PersonalPlaceReceipt>>
  list(input: PageRequest & Readonly<{
    collectionId: string
    importPlanId?: string
    reviewIds?: 'all' | readonly string[]
  }>): Promise<(PersonalPage & Readonly<{ version: OpaqueVersion }>) | undefined>
  search(input: PageRequest & (FindRequest |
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
