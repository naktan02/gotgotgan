import { describe, expect, it } from 'vitest'

import { googleExport, googleReference } from '../application/google-maps.js'

describe('Google Maps transfer', () => {
  const rows = (count: number, width = 8) => Array.from({ length: count }, (_, i) =>
    ({ id: String(i), name: ' =1+1', reference: 'ChIJ' + String(i).padStart(width, '0') }))

  it('limits list size and encoded URL length and splits My Maps files', () => {
    expect(googleExport(rows(21), false).shortlists.map(s => s.count)).toEqual([20, 1])
    const links = googleExport(rows(21, 500), false).shortlists
    expect(links.every(s => s.url.length <= 2048)).toBe(true)
    expect(links.reduce((n, s) => s.count + n, 0)).toBe(21)
    expect(googleExport(rows(2001), false).files.map(f => f.rows)).toEqual([2000, 1])
  })

  it('requires consent for aliases, prevents formulas and separates unresolved rows', () => {
    const input = [{ id: '1', name: ' =1+1', reference: null }]
    expect(googleExport(input, true).files[0]?.csv).toContain("\"' =1+1\"")
    const hidden = googleExport(input, false)
    expect(JSON.stringify(hidden)).not.toContain('1+1')
    expect(hidden.needsReview).toEqual(['1'])
    expect(hidden.shortlists).toHaveLength(0)
  })

  it('exports coordinates for pins even when aliases are hidden', () => {
    const input = [
      { id: 'pin', name: '비공개 핀', reference: 'geo:-3.5,1e-7' },
      { id: 'invalid', name: '잘못된 위치', reference: 'geo:91,127' },
      { id: 'place', name: '이름', reference: 'ChIJabc' },
    ]
    const result = googleExport(input, false)
    expect(result.files[0]?.csv.trimEnd().split('\r\n')).toEqual([
      '\uFEFFRow,Name,Google Maps URL,Latitude,Longitude',
      '1,"","https://www.google.com/maps/search/?api=1&query=-3.5%2C1e-7",-3.5,1e-7',
      '2,"","",,',
      '3,"","https://www.google.com/maps/@?api=1&map_action=shortlist&place_ids=ChIJabc",,',
    ])
    expect(result.needsReview).toEqual(['pin', 'invalid'])
  })

  it('keeps place IDs, CID, map links and pins distinct, without fetching input URLs', () => {
    const ref = (mapsUrl: string) => googleReference({ name: '별표', mapsUrl })
    expect(ref('https://www.google.com/maps/search/?query_place_id=ChIJabc')).toBe('ChIJabc')
    expect(ref('https://maps.google.com/?cid=123')).toBe('cid:123')
    expect(ref('https://maps.app.goo.gl/abcd?tracking=foo')).toBe('url:https://maps.app.goo.gl/abcd')
    expect(ref('https://bad.invalid@maps.google.com/?cid=12')).toBeUndefined()
    expect(ref('https://www.google.com/url?url=http://evil.invalid')).toBeUndefined()
    expect(googleReference({ name: '핀', location: { longitude: 127, latitude: 37 } })).toBe('geo:37,127')
  })
})
