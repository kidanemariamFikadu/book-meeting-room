/**
 * Choosing light or dark.
 *
 * `tokens.css` always redefined every colour under `[data-theme]`, but until
 * now nothing set that attribute — so the app followed `prefers-color-scheme`
 * and nothing else, and anyone whose machine was in dark mode had no way out.
 *
 * These tests run with the browser emulating a DARK machine, because that is
 * the case the feature exists for: proving the override works means proving
 * it beats the system preference.
 *
 * Specification: docs/07-ui-screens.md section 2.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'

test.beforeEach(() => {
  reseed()
})

test.use({ colorScheme: 'dark' })

/** The attribute the stylesheet keys off; absent means "follow the system". */
const themeAttr = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.documentElement.getAttribute('data-theme'))

async function openAppearance(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: /account menu/i }).click()
  await expect(page.getByRole('menuitemradio', { name: 'Light' })).toBeVisible()
}

test.describe('appearance', () => {
  test('follows the system by default, and says so', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)

    // No attribute: the media query is in charge.
    expect(await themeAttr(page)).toBeNull()

    await openAppearance(page)
    // Which one is active is visible, because "dark" because-I-chose-it and
    // "dark" because-my-laptop-is behave differently at sunset.
    await expect(page.getByRole('menuitemradio', { name: 'Match system' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
  })

  test('choosing light overrides a dark machine', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await openAppearance(page)

    await page.getByRole('menuitemradio', { name: 'Light' }).click()

    expect(await themeAttr(page)).toBe('light')
    // The browser is told too, so native controls — the date picker, the time
    // inputs — do not stay dark on a light page.
    expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe('light')
  })

  /** The menu stays open so the three can be compared by eye. */
  test('the menu does not close when a theme is picked', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await openAppearance(page)

    await page.getByRole('menuitemradio', { name: 'Light' }).click()
    await expect(page.getByRole('menuitemradio', { name: 'Dark' })).toBeVisible()

    await page.getByRole('menuitemradio', { name: 'Dark' }).click()
    expect(await themeAttr(page)).toBe('dark')
  })

  /**
   * The point of the inline-loaded script in <head>: the choice must be in
   * place BEFORE the first paint, or every load flashes the system colours.
   */
  test('the choice survives a reload', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await openAppearance(page)
    await page.getByRole('menuitemradio', { name: 'Light' }).click()
    await page.keyboard.press('Escape')

    await page.reload()
    await expect(page.getByRole('grid').first()).toBeVisible()

    expect(await themeAttr(page)).toBe('light')
  })

  test('returning to "Match system" hands control back to the machine', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await openAppearance(page)
    await page.getByRole('menuitemradio', { name: 'Light' }).click()
    expect(await themeAttr(page)).toBe('light')

    await page.getByRole('menuitemradio', { name: 'Match system' }).click()

    // Removed, not set to a value — that is what lets the media query take
    // over again, so a laptop that darkens at sunset still follows along.
    expect(await themeAttr(page)).toBeNull()
    expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe('')
  })
})
