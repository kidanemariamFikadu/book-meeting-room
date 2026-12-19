/**
 * Desktop navigation: the sidebar, and what the phone tab bar must NOT do here.
 *
 * The phone half lives in mobile.spec.ts, which runs under the phone project.
 *
 * Specification: docs/17-ui-upgrade-plan.md, Phase 2.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'
import { futureWeekday, goToDate } from './helpers.js'

test.beforeEach(() => {
  reseed()
})

const DAY = futureWeekday()

test.describe('desktop navigation', () => {
  test('the phone tab bar is not shown beside the sidebar', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)

    // Both landmarks exist in the markup; only one may be on screen.
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Quick links' })).toBeHidden()
  })

  test('the sidebar marks the current page', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'My bookings' }).click()

    await expect(
      page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'My bookings' }),
    ).toHaveAttribute('aria-current', 'page')
  })

  /**
   * The Approvals entry counts what is waiting, and says nothing when nothing is.
   * Two sessions, because the count is the admin's and the request is Alice's.
   */
  test('the Approvals entry shows how many requests are waiting', async ({ browser }) => {
    const adminContext = await browser.newContext()
    const adminPage = await adminContext.newPage()
    await signIn(adminPage, ACCOUNTS.admin)

    const approvals = adminPage
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: /^Approvals/ })
    await expect(approvals).toBeVisible()
    // Nothing waiting: the name is just the label, with no count and no pill.
    await expect(approvals).toHaveAccessibleName('Approvals')

    const employeeContext = await browser.newContext()
    const employeePage = await employeeContext.newPage()
    await signIn(employeePage, ACCOUNTS.alice)
    await goToDate(employeePage, DAY)

    const row = employeePage.getByRole('grid', { name: /^Boardroom,/ }).first()
    const box = await row.boundingBox()
    await row.click({ position: { x: box!.width * 0.45, y: box!.height / 2 } })
    const dialog = employeePage.getByRole('dialog')
    await dialog.getByLabel('Title').fill('Counted in the badge')
    await dialog.getByRole('button', { name: /^(Confirm booking|Request booking)/ }).click()
    await expect(employeePage.getByRole('heading', { name: 'Counted in the badge' })).toBeVisible()

    // A fresh load of the admin's page: the count is fetched, not guessed.
    await adminPage.reload()
    await expect(approvals).toHaveAccessibleName(/Approvals\s+1 pending/)

    await adminContext.close()
    await employeeContext.close()
  })

  test('an employee has no Approvals entry to count', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await expect(
      page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Approvals/ }),
    ).toHaveCount(0)
  })
})
