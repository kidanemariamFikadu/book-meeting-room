/**
 * My bookings and the approval queue, as lists of real data.
 *
 * Specification: docs/17-ui-upgrade-plan.md, Phase 5.
 */

import AxeBuilder from '@axe-core/playwright'

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'
import { bookSlot, clickSlot, futureWeekday, goToDate } from './helpers.js'

test.beforeEach(() => {
  reseed()
})

const DAY = futureWeekday()

async function serious(page: import('@playwright/test').Page) {
  const r = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  return r.violations
    .filter(v => v.impact === 'serious' || v.impact === 'critical')
    .map(v => `${v.id}: ${v.nodes.map(n => n.html).join(' | ')}`)
}

test.describe('my bookings', () => {
  test('lists a booking under its day, with its time and status', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await bookSlot(page, 'Listed under its day', { date: DAY })

    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'My bookings' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'My bookings' })).toBeVisible()

    const row = page.getByRole('link', { name: /Listed under its day/ })
    await expect(row).toBeVisible()
    // The row carries a time, and the status in words.
    await expect(row).toContainText(/\d\d:\d\d/)
    await expect(row).toContainText('Confirmed')

    // Under a heading for its day (a weekday name or Tomorrow, never an ISO date).
    const heading = page.getByRole('heading', { level: 2 }).first()
    await expect(heading).toBeVisible()
    await expect(heading).not.toHaveText(/^\d{4}-\d\d-\d\d$/)
  })

  test('the tabs switch between upcoming, past and repeating, by keyboard too', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await page.goto('/bookings')

    const upcoming = page.getByRole('tab', { name: /^Upcoming/ })
    const past = page.getByRole('tab', { name: 'Past' })
    await expect(upcoming).toHaveAttribute('aria-selected', 'true')

    await upcoming.focus()
    await page.keyboard.press('ArrowRight')
    await expect(past).toHaveAttribute('aria-selected', 'true')
    await expect(upcoming).toHaveAttribute('aria-selected', 'false')
    await expect(page.getByRole('tabpanel')).toBeVisible()
  })

  test('the list can be switched between mine and invited', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await page.goto('/bookings')
    const mine = page.getByRole('button', { name: 'Organized by me' })
    const invited = page.getByRole('button', { name: 'I am invited' })
    await expect(mine).toHaveAttribute('aria-pressed', 'true')
    await invited.click()
    await expect(invited).toHaveAttribute('aria-pressed', 'true')
  })

  test('a row offers the actions this person may take', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await bookSlot(page, 'Has actions', { date: DAY })
    await page.goto('/bookings')

    const row = page.getByRole('link', { name: /Has actions/ }).locator('xpath=..')
    await expect(row.getByRole('button', { name: 'Cancel' })).toBeVisible()
    // Moving someone's meeting is an admin act; an employee is not offered it.
    await expect(row.getByRole('button', { name: 'Move' })).toHaveCount(0)

    await row.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
  })

  test('a repeating meeting is marked as repeating', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid', { name: /^Focus 1,/ }), 0.3)
    const dialog = page.getByRole('dialog', { name: 'New booking' })
    await dialog.getByLabel('Title').fill('Weekly sync')
    await dialog.getByText('Repeat this meeting').click()
    await dialog.getByRole('radio', { name: /After/ }).check()
    await dialog.getByLabel('Number of occurrences').fill('3')
    await dialog.getByRole('button', { name: /Check the dates/i }).click()

    // The preview names the real count; confirm it.
    const preview = page.getByRole('dialog').filter({ hasText: /dates are|meetings are available/ })
    await preview.getByRole('button', { name: /Book 3 meetings/i }).click()
    await page.waitForURL(/\/series\//)

    await page.goto('/bookings')
    await expect(page.getByRole('link', { name: /Weekly sync/ }).first()).toContainText('Repeating meeting')

    await page.getByRole('tab', { name: /^Repeating/ }).click()
    await expect(page.getByRole('link', { name: 'Edit series' }).first()).toBeVisible()
  })
})

test.describe('the lists pass axe, in both themes', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`my bookings and approvals (${theme})`, async ({ browser }) => {
      const init = (t: string) => () => localStorage.setItem('book-meeting-room.theme', t)

      const employee = await browser.newContext()
      await employee.addInitScript(init(theme))
      const alice = await employee.newPage()
      await signIn(alice, ACCOUNTS.alice)
      await bookSlot(alice, 'Needs a decision', { date: DAY, roomIndex: 0, fraction: 0.45 })

      await alice.goto('/bookings')
      await expect(alice.getByRole('link', { name: /Needs a decision/ })).toBeVisible()
      expect(await serious(alice), 'my bookings').toEqual([])

      const adminCtx = await browser.newContext()
      await adminCtx.addInitScript(init(theme))
      const admin = await adminCtx.newPage()
      await signIn(admin, ACCOUNTS.admin)
      await admin.goto('/admin/approvals')
      await expect(admin.getByRole('heading', { level: 1 })).toBeVisible()
      expect(await serious(admin), 'approvals').toEqual([])

      await employee.close()
      await adminCtx.close()
    })
  }
})
