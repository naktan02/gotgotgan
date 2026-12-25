import { expect, it } from 'vitest'

import { takeoutList } from '../takeout.js'

it('recognizes Korean and English headers and keeps quotes while retaining notes and omitting descriptions', () => {
  const url = 'https://www.google.com/maps/place/ramen'
  const result = takeoutList('면.csv', '설명\r\n\r\nTitle,Note,URL,Tags,Comment\r\n"라멘, ""소금""","a\nsecret",'+url+',,\r\n')
  expect(result).toEqual({ list: { listId: '면', name: '면', bookmarks: [{ name: '라멘, "소금"', mapsUrl: url, note: 'a\nsecret' }] }, skippedNonMapLinks: 0 })
  expect(takeoutList('면.csv', '\uFEFF제목,메모,댓글,URL\n라멘,secret,후기,' + url).list.bookmarks[0])
    .toMatchObject({ name: '라멘', note: 'secret', comment: '후기' })
  expect(() => takeoutList('면.csv', 'Title,URL\n라멘,"' + url)).toThrow()
  expect(() => takeoutList('면.csv', 'Title,URL\n라멘,' + url + '\n깨진 행')).toThrow()
})

it('keeps every Maps item after an empty Takeout record and counts ordinary web links separately', () => {
  const first = 'https://www.google.com/maps/place/First/data=!4m2!3m1!1s0x123:0x456'
  const last = 'https://maps.google.com/?cid=789'
  const input = [
    '제목,메모,URL,태그,댓글',
    '"","","","",""',
    `첫 장소,메모,${first},,댓글`,
    '읽을 글,,https://example.org/post,,',
    `마지막 장소,,${last},,`,
  ].join('\r\n')
  const result = takeoutList('예시.csv', input)
  expect(result.skippedNonMapLinks).toBe(1)
  expect(result.list.bookmarks).toEqual([
    { name: '첫 장소', mapsUrl: first, note: '메모', comment: '댓글' },
    { name: '마지막 장소', mapsUrl: last },
  ])
  expect(() => takeoutList('예시.csv', input + '\r\n장소,메모,,태그,댓글')).toThrow()
  expect(() => takeoutList('예시.csv', input + '\r\n장소,메모,주소 아님,태그,댓글')).toThrow()
})

it('reads GeoJSON without treating zero coordinates as precise', () => {
  const feature = (coordinates: number[]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates },
    properties: { 'Google Maps URL': 'http://maps.google.com/?cid=192', Location: { 'Business Name': '별표', Address: '서울' }, Note: 'secret' } })
  const { list: { bookmarks } } = takeoutList('별표.json', JSON.stringify({ type: 'FeatureCollection',
    features: [feature([127, 37]), feature([0, 0])] }))
  expect(bookmarks[0]).toMatchObject({ name: '별표', address: '서울', location: { longitude: 127, latitude: 37 } })
  expect(bookmarks[1]?.location).toBeUndefined()
  expect(bookmarks[0]?.note).toBe('secret')
})
