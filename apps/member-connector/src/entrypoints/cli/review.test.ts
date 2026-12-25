import { expect, it, vi } from 'vitest'

import { reviewChanges } from './review.js'

const changes = [
  { list: '면', place: 'A', field: 'name' as const, before: 'A', after: 'B' },
  { list: '면', place: 'A', field: 'note' as const, before: '혼밥\n가능', after: null },
  { list: '커피', place: 'C', field: 'comment' as const, before: null, after: '추가' },
]

it('accepts explicit per-field, range and bulk choices, with no destructive default', async () => {
  const prompt = vi.fn().mockResolvedValueOnce('').mockResolvedValueOnce('0,4').mockResolvedValueOnce('1,3')
  const output: string[] = []
  expect(await reviewChanges(changes, prompt, line => output.push(line))).toEqual(['overwrite', 'ignore', 'overwrite'])
  expect(prompt).toHaveBeenCalledTimes(3)
  expect(output.join('')).toContain('삭제')
  expect(await reviewChanges(changes, async () => '1-2', () => {})).toEqual(['overwrite', 'overwrite', 'ignore'])
  expect(await reviewChanges(changes, async () => 'all', () => {})).toEqual(Array(3).fill('overwrite'))
  expect(await reviewChanges(changes, async () => 'none', () => {})).toEqual(Array(3).fill('ignore'))
  expect(await reviewChanges(changes, async () => 'q', () => {})).toBeUndefined()
})
