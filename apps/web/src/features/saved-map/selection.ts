import type { Group, Saved } from './client'

export type Place = Saved & { groups: Group[] }
export function mergePlaces(groups: Group[]) {
  const byId = new Map<string, Place>()
  for (const group of groups) for (const item of group.items) {
    const existing = byId.get(item.id)
    if (existing) existing.groups.push(group)
    else byId.set(item.id, { ...item, groups: [group] })
  }
  return [...byId.values()]
}

export type Filter = {
  query: string; regions: string[]; genres: string[]; details: string[]
  min: string; max: string; source: string; withNote: boolean; mapped: boolean
}
export const clear: Filter = {
  query: '', regions: [], genres: [], details: [], min: '', max: '', source: '', withNote: false, mapped: false,
}
export const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')
export function facets(place: Place) {
  const parts = place.category?.split(/\s*[>,›/|·]\s*/).filter(Boolean) ?? []
  const region = place.address?.trim().split(/\s+/).slice(0, 2).join(' ')
  return {
    regions: region ? [region] : [],
    genres: parts.slice(0, 1),
    details: [...parts.slice(1), ...place.menus ?? []],
  }
}

export function matches(place: Place, filter: Filter) {
  if (filter.source && !place.providers?.some(key => key === filter.source)) return false
  if (filter.mapped && !place.location) return false
  if (filter.withNote && !place.note && !place.importedNotes?.length) return false
  const values = facets(place)
  for (const key of ['regions', 'genres', 'details'] as const) {
    if (filter[key].length && !values[key].some(value => filter[key].includes(value))) return false
  }
  const result = menuMatch(place, filter)
  return result.labels.length > 0 || (!filter.min && !filter.max && result.wholePlace)
}

export function menuMatch(place: Place, filter: Filter) {
  const q = normalize(filter.query)
  const match = (text?: string | null) => !!text && normalize(text).includes(q)
  const wholePlace = !q || [place.name, place.category, place.address, place.note,
    ...place.importedNotes?.map(n => n.text) ?? []].some(match)
  const chosen = filter.details.filter(label => place.menus?.includes(label))
  const priced = !!(filter.min || filter.max)
  const labels = (place.menus ?? []).filter(label => {
    if (!wholePlace && !match(label)) return false
    if (chosen.length && !chosen.includes(label)) return false
    if (!priced) return !!chosen.length || (!!q && match(label))
    const price = place.menuPrices?.find(item => item.label === label)?.priceKrw
    return price !== undefined && price >= Number(filter.min) && (!filter.max || price <= Number(filter.max))
  })
  return { labels, wholePlace }
}

export function menuText(place: Place, label: string) {
  const price = place.menuPrices?.find(item => item.label === label)?.priceKrw
  return price === undefined ? label : label + ' ' + price.toLocaleString('ko-KR') + '원'
}

export function activeFilters(f: Filter) {
  return [...f.regions, ...f.genres, ...f.details,
    f.source === 'naver' ? '네이버' : f.source === 'google' ? 'Google' : '',
    f.withNote ? '메모 있음' : '', f.mapped ? '지도 표시 가능' : '',
    f.min || f.max ? [f.min, f.max].map(v => v ? Number(v).toLocaleString('ko-KR') + '원' : '').join(' ~ ') : '',
  ].filter(Boolean)
}
