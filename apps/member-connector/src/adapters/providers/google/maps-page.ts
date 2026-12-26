import type { Page, Response } from 'playwright'
import { isStarred, type SavedMapsPage } from './maps-capture.js'
import { invalid, isListResponse, type MapsCard } from './maps-list.js'

export function isMapsPage(value: string) {
  const url = URL.parse(value)
  return !!url && url.origin === 'https://www.google.com' && !url.username && !url.password &&
    (url.pathname === '/maps' || url.pathname.startsWith('/maps/'))
}

// Korean Saved panel. An empty label is only a candidate for zero; the detail must corroborate it.
const cardLabel = /\s+(비공개|공유됨|팔로우)(?:\s*·\s*([0-9,]+)개 장소)?$/u
export function readCard(label: string): MapsCard {
  const text = label.trim()
  const match = cardLabel.exec(text)
  if (!match || (match[2] && !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(match[2]))) invalid()
  const name = text.slice(0, match.index).trim()
  if (!name || /[\r\n]/u.test(name)) invalid()
  return { name, count: Number(match[2]?.replaceAll(',', '') ?? 0) }
}

async function responseBody(response: Response) {
  if (response.status() !== 200 || response.request().method() !== 'GET' ||
    Number(await response.headerValue('content-length')) > 16 * 1024 * 1024) invalid()
  const body = await response.body()
  return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
}

export function savedMapsPage(page: Page, expected: number): SavedMapsPage {
  const buttons = page.getByRole('button', { name: cardLabel })
  const back = page.getByRole('button', { name: /^(뒤로|뒤로 가기)$/u })
  const timeout = 15_000
  function checkLocation() { if (!isMapsPage(page.url())) invalid() }
  async function inventory() {
    checkLocation()
    await buttons.nth(expected - 1).waitFor({ state: 'visible', timeout })
    if (await buttons.count() !== expected) invalid()
    const labels = await buttons.evaluateAll(nodes => nodes.map(node =>
      node.getAttribute('aria-label') || (node as HTMLElement).innerText))
    return labels.map(readCard)
  }
  return {
    cards: inventory,
    async open(card) {
      const cards = await inventory()
      const index = cards.findIndex(row => row.name === card.name && row.count === card.count)
      if (index < 0) invalid()
      const target = buttons.nth(index)
      if (isStarred(card.name) && !card.count) {
        await target.click({ timeout })
        await page.getByText('목록이 비어 있음', { exact: true }).waitFor({ state: 'visible', timeout })
        checkLocation()
        return 'empty-starred'
      }
      // Observe only the user-visible list read. Never replay a request or export a session.
      const [response] = await Promise.all([
        page.waitForResponse(r => r.frame() === page.mainFrame() && isListResponse(r.url()), { timeout }),
        target.click({ timeout }),
      ])
      checkLocation()
      return responseBody(response)
    },
    async back() {
      checkLocation()
      await back.click({ timeout })
      await buttons.first().waitFor({ state: 'visible', timeout })
    },
  }
}
