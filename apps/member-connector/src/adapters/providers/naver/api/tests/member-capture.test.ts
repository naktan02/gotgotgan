import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { personalImportV1Schema } from '@place/contracts/transfers'

import { naverCapture } from '../member-capture.js'
import { submitLists } from '../../../../../application/personal-import.js'

describe('local capture handoff', () => {
  it('only includes allowed fields and never approves a failed upload', async () => {
    const input = naverCapture({ summary: { listCount: 1, requestCount: 2, bookmarkCount: 1 },
      lists: [{ listId: 'private', name: '내 장소', bookmarks: [
        { name: 'pin', bookmarkId: 'item', memo: 'secret', url: 'secret', longitude: 127, latitude: 37 },
      ] }] }, randomUUID())
    expect(JSON.stringify(personalImportV1Schema.parse(input))).not.toContain('secret')
    const send = vi.fn(async () => ({}))
    const confirm = vi.fn(async () => true)
    await expect(submitLists(input, send, confirm, vi.fn())).rejects.toThrow()
    expect(send).toHaveBeenCalledTimes(1)
    expect(confirm).not.toHaveBeenCalled()
  })
})
