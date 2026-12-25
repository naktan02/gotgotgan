import { expect, it } from 'vitest'

import { takeoutList } from '../takeout.js'

it('recognizes Korean and English headers and keeps quotes while retaining notes and omitting descriptions', () => {
  const url = 'https://www.google.com/maps/place/ramen'
  const result = takeoutList('면.csv', '설명\r\n\r\nTitle,Note,URL,Tags,Comment\r\n"라멘, ""소금""","a\nsecret",'+url+',,\r\n')
  expect(result).toEqual({ listId: '면', name: '면', bookmarks: [{ name: '라멘, "소금"', mapsUrl: url, note: 'a\nsecret' }] })
  expect(takeoutList('면.csv', '\uFEFF제목,메모,댓글,URL\n라멘,secret,후기,' + url).bookmarks[0])
    .toMatchObject({ name: '라멘', note: 'secret', comment: '후기' })
  expect(() => takeoutList('면.csv', 'Title,URL\n라멘,"' + url)).toThrow()
  expect(() => takeoutList('면.csv', 'Title,URL\n라멘,' + url + '\n깨진 행')).toThrow()
})

it('reads GeoJSON without treating zero coordinates as precise', () => {
  const feature = (coordinates: number[]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates },
    properties: { 'Google Maps URL': 'http://maps.google.com/?cid=192', Location: { 'Business Name': '별표', Address: '서울' }, Note: 'secret' } })
  const { bookmarks } = takeoutList('별표.json', JSON.stringify({ type: 'FeatureCollection',
    features: [feature([127, 37]), feature([0, 0])] }))
  expect(bookmarks[0]).toMatchObject({ name: '별표', address: '서울', location: { longitude: 127, latitude: 37 } })
  expect(bookmarks[1]?.location).toBeUndefined()
  expect(bookmarks[0]?.note).toBe('secret')
})
