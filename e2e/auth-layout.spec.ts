/**
 * The split sign-in layout, and the screens that share it.
 *
 * Specification: docs/17-ui-upgrade-plan.md, Phase 6.
 */

import AxeBuilder from '@axe-core/playwright'

import { expect, reseed, test } from './fixtures.js'

test.beforeEach(() => {
  reseed()
})

const SCREENS = ['/login', '/forgot-password', '/accept-invite?token=not-a-real-token'] as const

async function serious(page: import('@playwright/test').Page) {
  const r = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  return r.violations
    .filter(v => v.impact === 'serious' || v.impact === 'critical')
    .map(v => `${v.id}: ${v.nodes.map(n => n.html).join(' | ')}`)
}

test.describe('sign-in layout (desktop)', () => {
  test('a brand panel sits beside the form, and the name appears once', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
    await expect(page.getByText('Find a room, book it, and get on with your day.')).toBeVisible()

    // The product name is on the page exactly once (the brand is one element in both layouts).
    await expect(page.getByText('Book Meeting', { exact: true })).toHaveCount(1)

    const brand = (await page.getByText('Book Meeting', { exact: true }).boundingBox())!
    const form = (await page.getByRole('main').boundingBox())!
    expect(brand.x + brand.width, 'brand is left of the form').toBeLessThanOrEqual(form.x)
  })

  test('the form is inside a main landmark', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('main').getByRole('button', { name: 'Sign in' })).toBeVisible()
  })

  for (const theme of ['light', 'dark'] as const) {
    test(`every sign-in screen passes axe (${theme})`, async ({ page }) => {
      await page.addInitScript(t => localStorage.setItem('book-meeting-room.theme', t), theme)
      for (const path of SCREENS) {
        await page.goto(path)
        await expect(page.getByRole('main')).toBeVisible()
        expect(await serious(page), `${path} in ${theme}`).toEqual([])
      }
    })
  }
})

test.describe('sign-in layout (phone)', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true })

  test('the pitch is dropped, the brand stays above the form, nothing scrolls sideways', async ({
    page,
  }) => {
    await page.goto('/login')
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
    await expect(page.getByText('Find a room, book it, and get on with your day.')).toBeHidden()

    const brand = (await page.getByText('Book Meeting', { exact: true }).boundingBox())!
    const form = (await page.getByRole('main').boundingBox())!
    expect(brand.y + brand.height, 'brand is above the form').toBeLessThanOrEqual(form.y + 1)

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
  })
})
