import { expect, test } from '@playwright/test'

const id = '01992d20-3000-7000-8000-000000000101'
const second = '01992d20-3000-7000-8000-000000000102'
const place = '01992d20-3000-7000-8000-000000000103'
test.beforeEach(async ({ page }) => {
  await page.route('**/api/library/collections?*', route => route.fulfill({ json: {
    schemaVersion: 'library-collection-list.v1',
    items: [id, second].map((collectionId, index) => ({
      collectionId, name: index ? '주말 여행' : '라멘', description: null, visibility: 'private',
      publicationId: null, placeCount: 0, updatedAt: '2026-01-01T00:00:00Z',
    })),
  } }))
  await page.route('**/api/library/personal-places/query', route => route.fulfill({ json: {
    schemaVersion: 'personal-place-page.v1', scope: 'list', collectionRevision: 'revision1',
    items: [{ id: place, name: '연남 식당', note: null, canonicalPlaceId: null, privateRevision: id,
      address: '서울 마포구', category: '일식', menus: ['시오라멘'], menuPrices: [{ label: '시오라멘', priceKrw: 12000 }], providers: ['naver'],
      importedNotes: [{ provider: 'naver', kind: 'note', text: '창가 자리' }],
      location: { latitude: 37.56, longitude: 126.98 } }],
  } }))
})
test('one map persists across selection, search, detail and export', async ({ page }) => {
  await page.goto('/library')
  await expect(page.getByText('2개 목록 · 장소 1곳 보기')).toBeVisible()
  await page.getByRole('button', { name: /라멘 1곳/ }).click()
  await expect(page.getByText('1개 목록 · 장소 1곳 보기')).toBeVisible()
  await page.getByLabel('주말 여행 함께 선택').check()
  await page.getByText('2개 목록 · 장소 1곳 보기').click()
  await page.locator('aside').getByRole('button', { name: /연남 식당/ }).click()
  await expect(page).toHaveURL(new RegExp('/places/' + place))
  await expect(page.getByText('시오라멘')).toBeVisible()
  await expect(page.getByRole('link', { name: '캐치테이블 검색' })).toHaveAttribute('href', /catchtable/)
  await expect(page.getByText('창가 자리')).toHaveCount(0)
  await page.getByRole('button', { name: '메모 1' }).click()
  await page.getByText('네이버 메모').click()
  await expect(page.getByText('창가 자리')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '저장한 목록 2' }).click()
  await expect(page.locator('aside section[aria-label="저장한 목록"] button[aria-pressed=true]')).toHaveCount(2)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByLabel('패널 닫기').click()
  await page.getByLabel('패널 열기').click()
  await page.getByRole('link', { name: '검색', exact: true }).click()
  await expect(page).toHaveURL(/\/search$/)
  await page.getByLabel('내 장소 검색').fill('시오 라멘')
  await expect(page.locator('aside').getByRole('button', { name: /연남 식당/ })).toHaveCount(1)
  await page.getByRole('link', { name: '내보내기' }).click()
  await page.getByRole('link', { name: '네이버 지도' }).click()
  await page.getByLabel('내보낼 즐겨찾기').selectOption(id)
  await expect(page.getByRole('link', { name: /연남 식당/ })).toHaveAttribute('href', /^https:\/\/map.naver.com/)
  await page.getByRole('button', { name: '패밀리 서비스' }).click()
  await expect(page.getByText('예시 서비스 하나')).toBeVisible()
})

test('keeps account writes separate from opening a shortlist', async ({ page }) => {
  await page.route('**/api/library/google-exports', route => {
    expect(route.request().postDataJSON()).toEqual({
      schemaVersion: 'google-export.v1', collectionId: id, expectedVersion: 'revision1',
    })
    return route.fulfill({ json: {
      schemaVersion: 'google-export-result.v1', collectionVersion: 'revision1', total: 1,
      shortlists: [{ count: 1, url: 'https://www.google.com/maps/@?api=1&map_action=shortlist&place_ids=test' }],
      needsReview: [], files: [],
    } })
  })
  await page.goto('/exports/google')
  await page.getByLabel('내보낼 즐겨찾기').selectOption(id)
  await page.getByRole('button', { name: 'Google 지도에서 열 목록 준비' }).click()
  await expect(page.getByRole('link', { name: /묶음 1/ })).toHaveAttribute('href', /map_action=shortlist/)
  await expect(page.getByLabel('직접 저장 확인')).not.toBeChecked()
})

test('sends a menu command using the list revision and no actor', async ({ page }) => {
  await page.route('**/api/library/personal-places/commands', route => {
    const command = route.request().postDataJSON()
    expect(command).toMatchObject({ kind: 'confirm-menu', label: '지로라멘', priceKrw: 13500, placeId: place,
      collectionId: id, expectedCollectionRevision: 'revision1' })
    expect(command).not.toHaveProperty('memberId')
    return route.fulfill({ status: 201, json: {
      schemaVersion: 'personal-place-command-result.v1', outcome: 'accepted',
      receipt: { status: 'applied', commandId: command.commandId },
      added: [], removed: [], review: [], collectionRevision: 'revision2',
    } })
  })
  await page.goto('/places/' + place)
  await page.getByRole('button', { name: '추가', exact: true }).click()
  await page.getByLabel('이름', { exact: true }).fill('지로라멘')
  await page.getByLabel('가격 (원)').fill('13500')
  await page.getByRole('button', { name: '저장', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('opens one list directly and keeps the list scope across filter changes', async ({ page }, info) => {
  await page.goto('/library')
  if (info.project.name.startsWith('mobile')) await page.getByLabel('라멘 목록 열기').click()
  else await page.locator('button.single').first().dblclick()
  await expect(page).toHaveURL(/\/browse$/)
  await expect(page.getByRole('heading', { name: '라멘', exact: true })).toBeVisible()
  await page.getByLabel('내 장소 검색').fill('시오')
  await page.getByLabel('필터 열기').click()
  await page.getByRole('button', { name: '서울 마포구' }).click()
  await page.getByRole('button', { name: '일식' }).click()
  await page.getByRole('button', { name: '시오라멘' }).click()
  await page.getByLabel('최고가 (원)').fill('11000')
  await expect(page.getByRole('button', { name: '0곳 보기' })).toBeVisible()
  await page.getByLabel('최고가 (원)').fill('12000')
  await page.getByRole('button', { name: '1곳 보기' }).click()
  await expect(page.locator('.rows button')).toHaveCount(1)
  await page.getByText('검색·필터 초기화').click()
  await page.locator('.scopeTitle').click()
  await expect(page.getByText('1개 목록 선택')).toBeVisible()
})
