import { expect, test } from '@playwright/test'

test('opens imports on its own route before entering provider review', async ({ page }) => {
  await page.goto('/imports')
  await expect(page.getByRole('heading', { name: '가져오기' })).toBeVisible()
  await page.getByRole('link', { name: '네이버 지도' }).click()
  await expect(page).toHaveURL(/\/settings\?tab=import&provider=naver$/)
  await expect(page.getByRole('tab', { name: '데이터 가져오기' })).toHaveAttribute('aria-selected', 'true')
})
