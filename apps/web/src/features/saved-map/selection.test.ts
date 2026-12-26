import { describe, expect, it } from 'vitest'
import { clear, matches, mergePlaces } from './selection'
import type { Group } from './client'

describe('saved map projection', () => {
  it('retains memberships, hidden notes, source filters and Korean menu search', () => {
    const group: Group = { collectionId: 'a', name: '여행', revision: '1', color: '#123456', visibility: 'private',
      items: [{ id: 'one', name: '식당', canonicalPlaceId: null, note: null, menus: ['시오 라멘'],
        providers: ['naver'], importedNotes: [{ provider: 'naver', kind: 'comment', text: '예약' }] }] }
    const places = mergePlaces([group, { ...group, collectionId: 'b' }])
    expect(places).toHaveLength(1)
    expect(places[0]!.groups).toHaveLength(2)
    expect(matches(places[0]!, { ...clear, query: '시오라멘', details: ['시오 라멘'], source: 'naver' })).toBe(true)
    expect(matches(places[0]!, { ...clear, query: '예약', source: 'google' })).toBe(false)
    expect(matches(places[0]!, { ...clear, query: '예약', source: 'naver' })).toBe(true)
  })
})

it('requires a matching menu and price together and distinguishes unknown from zero', () => {
  const place = { id: '1', groups: [], name: '식당', address: '서울 마포구 서교동', category: '일식 > 라멘',
    canonicalPlaceId: null, note: null, menus: ['시오라멘','교자','물'], menuPrices: [
      { label: '시오라멘', priceKrw: 12000 }, { label: '교자', priceKrw: 4500 }, { label: '물', priceKrw: 0 },
    ] }
  const f = { ...clear, regions: ['서울 마포구'], genres: ['한식','일식'], details: ['라멘'], query: '시오 라멘' }
  expect(matches(place, { ...f, max: '5000' })).toBe(false)
  expect(matches(place, { ...f, min: '12000', max: '12000' })).toBe(true)
  expect(matches(place, { ...clear, max: '0' })).toBe(true)
  expect(matches({ ...place, menuPrices: [] }, { ...clear, max: '0' })).toBe(false)
  expect(matches(place, { ...f, regions: ['경기 수원시'] })).toBe(false)
})
