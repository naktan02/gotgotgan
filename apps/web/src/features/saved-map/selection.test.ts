import { describe, expect, it } from 'vitest'
import { matches, mergePlaces } from './selection'
import type { Group } from './client'

describe('saved map projection', () => {
  it('retains memberships, hidden notes, source filters and Korean menu search', () => {
    const group: Group = { collectionId: 'a', name: '여행', revision: '1', color: '#123456', visibility: 'private',
      items: [{ id: 'one', name: '식당', canonicalPlaceId: null, note: null, menus: ['시오 라멘'],
        providers: ['naver'], importedNotes: [{ provider: 'naver', kind: 'comment', text: '예약' }] }] }
    const places = mergePlaces([group, { ...group, collectionId: 'b' }])
    expect(places).toHaveLength(1)
    expect(places[0]!.groups).toHaveLength(2)
    expect(matches(places[0]!, '시오라멘', '라멘', 'naver')).toBe(true)
    expect(matches(places[0]!, '예약', '', 'google')).toBe(false)
    expect(matches(places[0]!, '예약', '', 'naver')).toBe(true)
  })
})
