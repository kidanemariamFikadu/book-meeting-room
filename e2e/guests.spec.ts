/**
 * Inviting people to a meeting, including guests from outside.
 *
 * The field this replaced was a multi-select of existing users. It could only
 * ever send a user id, so somebody without a Book Meeting Room account — a client, a
 * candidate, a supplier — was simply unaddable. The server had accepted an
 * email address all along; nothing could send one.
 *
 * Specification: docs/06-email-notifications.md section 1c, BR-N2, BR-N4.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'
import { futureWeekday, goToDate } from './helpers.js'

test.beforeEach(() => {
  reseed()
})

const DAY = futureWeekday()

/** Opens the booking dialog with the guest section showing. */
async function openGuests(page: import('@playwright/test').Page, title: string) {
  await signIn(page, ACCOUNTS.alice)
  await goToDate(page, DAY)
  const row = page.getByRole('grid').first()
  const box = await row.boundingBox()
  await row.click({ position: { x: box!.width * 0.4, y: box!.height / 2 } })

  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Title').fill(title)
  await dialog.getByRole('button', { name: /attendees, description/i }).click()
  return dialog
}

test.describe('guests', () => {
  test('the field is labelled, which a placeholder is not', async ({ page }) => {
    const dialog = await openGuests(page, 'Labelled')
    // Named by its <label>, not by its placeholder: the two sound the same to
    // a sighted user and completely different to a screen reader.
    await expect(dialog.getByRole('combobox', { name: 'Guests' })).toBeVisible()
  })

  test('a colleague is suggested by name and added', async ({ page }) => {
    const dialog = await openGuests(page, 'With a colleague')
    const box = dialog.getByRole('combobox', { name: 'Guests' })

    await box.fill('bob')
    await expect(dialog.getByRole('option', { name: /Bob/ })).toBeVisible()
    await box.press('Enter')

    await expect(dialog.getByText('bob@acme.test')).toBeVisible()
  })

  /** The whole point: somebody with no account at all. */
  test('an outside guest is added by email and marked as a guest', async ({ page }) => {
    const dialog = await openGuests(page, 'With an outsider')
    const box = dialog.getByRole('combobox', { name: 'Guests' })

    await box.fill('sam@partner.example')
    await expect(dialog.getByRole('option', { name: /Invite .* as a guest/ })).toBeVisible()
    await box.press('Enter')

    await expect(dialog.getByText('sam@partner.example')).toBeVisible()
    // Said in words, not by colour alone (NFR-5).
    await expect(dialog.getByText('Guest', { exact: true })).toBeVisible()
  })

  /** An incomplete address must not be offered: it would invite a typo. */
  test('a half-typed address is not offered as a guest', async ({ page }) => {
    const dialog = await openGuests(page, 'Half typed')
    await dialog.getByRole('combobox', { name: 'Guests' }).fill('sam@partner')

    await expect(dialog.getByRole('option', { name: /as a guest/ })).toHaveCount(0)
  })

  test('a guest can be removed again', async ({ page }) => {
    const dialog = await openGuests(page, 'Removable')
    const box = dialog.getByRole('combobox', { name: 'Guests' })
    await box.fill('sam@partner.example')
    await box.press('Enter')
    await expect(dialog.getByText('sam@partner.example')).toBeVisible()

    await dialog.getByRole('button', { name: 'Remove sam@partner.example' }).click()
    await expect(dialog.getByText('sam@partner.example')).toHaveCount(0)
  })

  test('the same person cannot be added twice', async ({ page }) => {
    const dialog = await openGuests(page, 'No duplicates')
    const box = dialog.getByRole('combobox', { name: 'Guests' })

    await box.fill('sam@partner.example')
    await box.press('Enter')
    await box.fill('sam@partner.example')

    await expect(dialog.getByRole('option', { name: /as a guest/ })).toHaveCount(0)
  })

  /** The booking actually carries them, and each is emailed separately. */
  test('guests survive the booking and are each emailed', async ({ page }) => {
    const dialog = await openGuests(page, 'Partner review')
    const box = dialog.getByRole('combobox', { name: 'Guests' })

    await box.fill('bob')
    await box.press('Enter')
    await box.fill('sam@partner.example')
    await box.press('Enter')

    await dialog.getByRole('button', { name: /^Confirm booking$/ }).click()
    await expect(page.getByRole('heading', { name: 'Partner review' })).toBeVisible()

    // One message per recipient, never a shared BCC (BR-N2).
    await signIn(page, ACCOUNTS.owner)
    await page.goto('/admin/emails')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByText('sam@partner.example')).toBeVisible()
    await expect(page.getByText('bob@acme.test')).toBeVisible()
  })
})
