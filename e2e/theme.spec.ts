/**
 * Choosing light or dark.
 *
 * **Light is the default, whatever the operating system says.** Dark arrives
 * only from a choice made in the account menu — picking Dark, or picking
 * "Match system" on a dark machine.
 *
 * That is why every test here runs with the browser emulating a DARK machine:
 * it is the case the behaviour is about. A dark OS must not make the app
 * dark, and the override must still work when it is asked for.
 *
 * Specification: docs/07-ui-screens.md section 2.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'

test.beforeEach(() => {
  reseed()
})

// A dark machine throughout. The app should ignore it unless asked.
test.use({ colorScheme: 'dark' })

const themeAttr = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.documentElement.getAttribute('data-theme'))

/** What the page is actually painted, rather than what it claims. */
const bodyBackground = (page: import('@playwright/test').Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor.replace(/\s/g, ''))

const LIGHT_BG = 'rgb(246,247,249)'
const DARK_BG = 'rgb(14,18,24)'

async function openAppearance(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: /account menu/i }).click()
  await expect(page.getByRole('menuitemradio', { name: 'Light' })).toBeVisible()
}

test.describe('appearance', () => {
  /** The reported bug: a dark laptop gave a dark app with no say in it. */
  test('a dark machine does NOT make the app dark', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)

    expect(await bodyBackground(page), 'the app should be light on a dark machine').toBe(LIGHT_BG)
  })

  test('the sign-in page is light on a dark machine too', async ({ page }) => {
    await page.goto('/login')

    expect(await bodyBackground(page)).toBe(LIGHT_BG)
  })

  test('the menu shows Light as the active choice', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await openAppearance(page)

    await expect(page.getByRole('menuitemradio', { name: 'Light' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
  })

  test('choosing Dark makes it dark', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await openAppearance(page)

    await page.getByRole('menuitemradio', { name: 'Dark' }).click()

    expect(await themeAttr(page)).toBe('dark')
    expect(await bodyBackground(page)).toBe(DARK_BG)
    // The browser is told too, so the date picker and time inputs follow.
    expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe('dark')
  })

  /**
   * "Match system" is an opt-IN to following the machine, not the default.
   * On this dark machine, choosing it should produce a dark app.
   */
  test('"Match system" opts in to following the machine', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await openAppearance(page)

    await page.getByRole('menuitemradio', { name: 'Match system' }).click()

    // Resolved, not stored verbatim: the attribute is always a concrete
    // palette so the stylesheet needs only one dark block.
    expect(await themeAttr(page)).toBe('dark')
    expect(await bodyBackground(page), 'the machine is dark, so this should be dark').toBe(DARK_BG)
  })

  /** The menu stays open so the three can be compared by eye. */
  test('the menu does not close when a theme is picked', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await openAppearance(page)

    await page.getByRole('menuitemradio', { name: 'Dark' }).click()
    await expect(page.getByRole('menuitemradio', { name: 'Light' })).toBeVisible()

    await page.getByRole('menuitemradio', { name: 'Light' }).click()
    expect(await bodyBackground(page)).toBe(LIGHT_BG)
  })

  /**
   * The point of the script in <head>: the choice must be in place BEFORE the
   * first paint, or every load flashes the default on the way in.
   */
  test('a chosen theme survives a reload', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await openAppearance(page)
    await page.getByRole('menuitemradio', { name: 'Dark' }).click()
    await page.keyboard.press('Escape')

    await page.reload()
    await expect(page.getByRole('grid').first()).toBeVisible()

    expect(await themeAttr(page)).toBe('dark')
    expect(await bodyBackground(page)).toBe(DARK_BG)
  })

  test('going back to Light sticks, even on a dark machine', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await openAppearance(page)
    await page.getByRole('menuitemradio', { name: 'Dark' }).click()
    await page.getByRole('menuitemradio', { name: 'Light' }).click()
    await page.keyboard.press('Escape')

    await page.reload()
    await expect(page.getByRole('grid').first()).toBeVisible()

    expect(await bodyBackground(page)).toBe(LIGHT_BG)
  })
})
