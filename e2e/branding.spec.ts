/**
 * The product name, and whose installation it is.
 *
 * Two different things, and the tab title carries both: it reads
 * "<Organization> - Book Meeting" once somebody is signed in. The
 * organization half comes from the session, never from the bundle, because
 * the name is chosen during first-run setup and so cannot be known when the
 * client is built. Hardcoding one installation's name is the failure these
 * tests exist to catch.
 *
 * Specification: docs/07-ui-screens.md section 3.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'

test.beforeEach(() => {
  reseed()
})

test('before sign-in the title is the product name alone', async ({ page }) => {
  await page.goto('/login')

  /*
   * No organization yet, and no way to learn one — nobody has authenticated.
   * The title must therefore be the product name on its own rather than a
   * guess, an empty separator, or the literal word "undefined".
   */
  await expect(page).toHaveTitle('Book Meeting')
  await expect(page.getByText('Book Meeting')).toBeVisible()
})

test('once signed in the title names the organization', async ({ page }) => {
  await signIn(page, ACCOUNTS.alice)

  // 'Acme Corp' is the seeded organization, so this asserts the name was
  // READ rather than compiled in.
  await expect(page).toHaveTitle('Acme Corp - Book Meeting')
})

test('the old product name is gone from what a user sees', async ({ page }) => {
  await signIn(page, ACCOUNTS.alice)

  await expect(page).not.toHaveTitle(/RoomBook/)
  await expect(page.getByText('RoomBook', { exact: false })).toHaveCount(0)
})
