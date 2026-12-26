import { readFile, stat } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import { chromium, type Page } from 'playwright'

const unavailable = 'A dedicated test Chrome session is required'

export function localBrowserEndpoint(fileContent: string) {
  const match = /^([1-9]\d{0,4})\r?\n(\/devtools\/browser(?:\/[a-zA-Z0-9-]{1,128})?)\r?\n?$/.exec(fileContent)
  if (!match || Number(match[1]) > 65535) throw new Error(unavailable)
  return 'ws://127.0.0.1:' + match[1] + match[2]
}

// Chrome's permission covers the entire instance. Never discover a profile or start a browser here.
export async function useTestChrome<T>(portFile: string, signal: AbortSignal, accepts: (url: string) => boolean,
  operation: (page: Page) => Promise<T>) {
  signal.throwIfAborted()
  if (!isAbsolute(portFile) || basename(portFile) !== 'DevToolsActivePort') throw new Error(unavailable)
  const info = await stat(portFile)
  if (!info.isFile() || info.size > 512) throw new Error(unavailable)
  const endpoint = localBrowserEndpoint(await readFile(portFile, { encoding: 'utf8', signal }))
  const browser = await chromium.connectOverCDP(endpoint, { noDefaults: true, timeout: 30_000 })
  let closing: Promise<void> | undefined
  const disconnect = () => { closing ??= browser.close(); void closing.catch(() => undefined) }
  signal.addEventListener('abort', disconnect, { once: true })
  try {
    signal.throwIfAborted()
    const contexts = browser.contexts()
    const pages = contexts.flatMap(context => context.pages())
    const [page] = pages
    if (contexts.length !== 1 || pages.length !== 1 || !page || !accepts(page.url())) throw new Error(unavailable)
    const context = page.context()
    let changed = false
    const reject = () => { changed = true; disconnect() }
    context.once('page', reject)
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame() && !accepts(frame.url())) reject()
    })
    const result = await operation(page)
    signal.throwIfAborted()
    if (changed || page.isClosed() || !accepts(page.url())) throw new Error(unavailable)
    return result
  } finally {
    signal.removeEventListener('abort', disconnect)
    // A CDP connection is borrowed. Disconnect the client and leave Chrome to the member.
    disconnect()
    await closing
  }
}
