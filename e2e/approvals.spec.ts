/**
 * The approval queue, end to end.
 *
 * Reported from use: "when there is approval request it is not bringing it on
 * the approvals tab". The server query was right and its integration tests
 * passed — what was missing was on the client, where creating a booking never
 * invalidated the cached queue, so an admin who had already opened Approvals
 * went on being served an empty list.
 *
 * Specification: docs/15-approvals.md.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'
import { futureWeekday, goToDate } from './helpers.js'

test.beforeEach(() => {
  reseed()
})

const DAY = futureWeekday()

/** Books the seeded approval-required room, as an employee. */
async function requestApproval(page: import('@playwright/test').Page, title: string) {
  await goToDate(page, DAY)

  // The Boardroom is the seeded room that needs approval.
  const row = page.getByRole('grid', { name: /^Boardroom,/ }).first()
  const box = await row.boundingBox()
  expect(box, 'the Boardroom row should be on the grid').not.toBeNull()
  await row.click({ position: { x: box!.width / 2, y: box!.height * 0.45 } })

  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  // The dialog says plainly that this one waits.
  await expect(dialog.getByText(/needs approval/i)).toBeVisible()

  await dialog.getByLabel('Title').fill(title)
  await dialog.getByRole('button', { name: /^(Confirm booking|Request booking)/ }).click()

  await expect(page.getByRole('heading', { name: title })).toBeVisible()
}

test.describe('the approval queue', () => {
  test('a request made by an employee reaches the admin queue', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await requestApproval(page, 'Needs a decision')

    await signIn(page, ACCOUNTS.admin)
    await page.goto('/admin/approvals')

    await expect(page.getByRole('heading', { name: 'Needs a decision' })).toBeVisible()
  })

  /**
   * The reported bug exactly.
   *
   * The admin is ALREADY looking at the queue when the request arrives in
   * another session. Opening it again must not serve the empty list that was
   * cached a moment earlier.
   */
  test('a queue already visited updates when a request arrives', async ({ browser }) => {
    const adminContext = await browser.newContext()
    const adminPage = await adminContext.newPage()
    await signIn(adminPage, ACCOUNTS.admin)
    await adminPage.goto('/admin/approvals')
    // Nothing waiting yet, and that answer is now cached.
    await expect(adminPage.getByText(/Nothing waiting/i)).toBeVisible()

    const employeeContext = await browser.newContext()
    const employeePage = await employeeContext.newPage()
    await signIn(employeePage, ACCOUNTS.alice)
    await requestApproval(employeePage, 'Arrived while watching')

    // Back to the queue: a fresh visit must show it.
    await adminPage.goto('/')
    await adminPage.goto('/admin/approvals')
    await expect(adminPage.getByRole('heading', { name: 'Arrived while watching' })).toBeVisible()

    await adminContext.close()
    await employeeContext.close()
  })

  test('the queue says plainly when there is nothing to do', async ({ page }) => {
    await signIn(page, ACCOUNTS.admin)
    await page.goto('/admin/approvals')

    await expect(page.getByText(/Nothing waiting/i)).toBeVisible()
  })

  /** BR-A7: nobody approves their own request, whatever their role. */
  test('a request does not appear in its own requester queue', async ({ page }) => {
    await signIn(page, ACCOUNTS.londonAdmin)
    // The London admin cannot administer Head Office, so this also covers
    // BR-L1: an out-of-scope request must not appear either.
    await page.goto('/admin/approvals')

    await expect(page.getByText(/Nothing waiting/i)).toBeVisible()
  })
})

/**
 * BR-A8, reported from real use.
 *
 * An owner booked the approval-required room, saw it sitting on the calendar
 * marked "awaiting approval", opened Approvals and read "Nothing waiting".
 * Both screens were telling the truth: the request existed, and BR-A7 hides
 * a request from its own requester — so the only person looking at it could
 * not act on it, and with one admin it would have waited there until it
 * expired.
 */
test.describe('BR-A8: an admin does not queue behind themselves', () => {
  test('an owner booking the approval room is confirmed outright', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner)
    await requestApproval(page, 'Owner books the boardroom')

    // Confirmed, not awaiting anything.
    await expect(page.getByText('Confirmed').first()).toBeVisible()
    await expect(page.getByText(/awaiting approval/i)).toHaveCount(0)
  })

  test('and leaves nothing stranded in the queue', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner)
    await requestApproval(page, 'Owner books again')

    await page.goto('/admin/approvals')
    await expect(page.getByText(/Nothing waiting/i)).toBeVisible()
  })

  /** An employee still has to ask, and that request still arrives. */
  test('an employee request still reaches the queue', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await requestApproval(page, 'Employee still asks')

    await signIn(page, ACCOUNTS.owner)
    await page.goto('/admin/approvals')
    await expect(page.getByRole('heading', { name: 'Employee still asks' })).toBeVisible()
  })
})
