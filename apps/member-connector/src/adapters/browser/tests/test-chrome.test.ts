import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { chromium, type Browser } from 'playwright'
import { useTestChrome } from '../test-chrome.js'

vi.mock('node:fs/promises', () => ({
  stat: async () => ({ isFile: () => true, size: 44 }),
  readFile: async () => '4321\n/devtools/browser/test',
}))
afterEach(() => { vi.restoreAllMocks() })

function fixture(extra = false) {
  const url = 'https://www.google.com/maps'
  const controller = new AbortController()
  const context = new EventEmitter()
  const frame = {}
  const page = Object.assign(new EventEmitter(), {
    url: () => url, isClosed: () => false, context: () => context, mainFrame: () => frame,
  })
  const close = vi.fn(async () => {})
  const browser = { contexts: () => [Object.assign(context, { pages: () => extra ? [page, page] : [page] })], close }
  const connect = vi.spyOn(chromium, 'connectOverCDP').mockResolvedValue(browser as unknown as Browser)
  const use = (operation: () => Promise<number>) =>
    useTestChrome(resolve('DevToolsActivePort'), controller.signal, value => value === url, operation)
  return { controller, context, connect, close, use, frame, page }
}

it('reads one opted-in Maps tab and disconnects exactly once before returning', async () => {
  const { connect, close, use } = fixture()
  expect(await use(async () => 3)).toBe(3)
  expect(connect).toHaveBeenCalledWith('ws://127.0.0.1:4321/devtools/browser/test',
    expect.objectContaining({ noDefaults: true }))
  expect(close).toHaveBeenCalledTimes(1)
})

it('refuses another open tab before reading any list', async () => {
  const { close, use } = fixture(true)
  const read = vi.fn(async () => 3)
  await expect(use(read)).rejects.toThrow()
  expect(read).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledTimes(1)
})

it.each(['cancel', 'expired', 'new-tab'])('discards captured data on %s', async mode => {
  const { use, close, controller, context, page, frame } = fixture()
  await expect(use(async () => {
    if (mode === 'cancel') controller.abort()
    if (mode === 'new-tab') context.emit('page', {})
    if (mode === 'expired') page.emit('framenavigated', Object.assign(frame, { url: () => 'https://accounts.google.com/' }))
    return 1
  })).rejects.toThrow()
  expect(close).toHaveBeenCalledTimes(1)
})
