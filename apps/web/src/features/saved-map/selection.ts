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

const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')
export function matches(place: Place, query: string, category: string, source: string) {
  if (source && !place.providers?.some(key => key === source)) return false
  const fields = [place.name, place.category, ...place.menus ?? []]
  const kind = normalize(fields.join(' '))
  if (category === '카페' && !/카페|커피|cafe|coffee/.test(kind)) return false
  if (category === '음식점' && !/음식|식당|한식|일식|중식|양식|라멘|국수|요리|restaurant/.test(kind)) return false
  if (category === '라멘' && !/라멘|ramen|ラーメン/.test(kind)) return false
  return !query || [...fields, place.address, place.note, ...place.importedNotes?.map(n => n.text) ?? []]
    .some(text => text && normalize(text).includes(normalize(query)))
}
