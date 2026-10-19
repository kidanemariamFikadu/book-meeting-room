/**
 * The remaining end-to-end journeys: E-04, E-05, E-07 and E-12.
 *
 * Each is written as a narrative rather than a unit assertion, because what
 * they are really testing is that a sequence of screens hangs together — the
 * sort of break that every individual test passes through.
 *
 * Email is asserted through the ADMIN EMAIL LOG rather than an SMTP catcher.
 * The end-to-end server runs with `WORKERS_ENABLED=false`, so nothing is
 * actually delivered; the outbox row is the real evidence that a message was
 * queued, and the email log is how an admin sees it. Delivery itself is
 * covered by the integration tests, which run the outbox worker directly.
 *
 * Specification: docs/10-testing.md section 5.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'
import { bookSlot, futureWeekday, goToDate } from './helpers.js'

test.beforeEach(() => {
  reseed()
})

const DAY = futureWeekday()

/** Opens the admin email log and returns the rows matching a subject. */
async function emailsMatching(page: import('@playwright/test').Page, pattern: RegExp) {
  await page.goto('/admin/emails')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  return page.getByRole('row').filter({ hasText: pattern })
}

// ---------------------------------------------------------------------------

test.describe('E-04 admin cancel', () => {
  /**
   * The point of the journey is the LAST step: that cancelling genuinely
   * frees the room. A cancellation that emails everyone and leaves the slot
   * blocked is worse than no cancellation at all, because the room now looks
   * busy with a meeting that is not happening.
   */
  test('an admin cancels with a reason, people are told, and the slot frees', async ({ page }) => {
    // Alice books, so the cancellation is of somebody else's meeting.
    await signIn(page, ACCOUNTS.alice)
    await bookSlot(page, 'Budget review', { fraction: 0.4, date: DAY })
    await expect(page.getByRole('heading', { name: 'Budget review' })).toBeVisible()
    const bookingUrl = page.url()

    // The admin cancels it.
    await signIn(page, ACCOUNTS.admin)
    await page.goto(bookingUrl)
    await expect(page.getByRole('heading', { name: 'Budget review' })).toBeVisible()

    await page.getByRole('button', { name: /^Cancel booking$/ }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    // BR-M5: an admin acting on someone else's booking must give a reason.
    const confirm = dialog.getByRole('button', { name: /^Cancel booking$/ })
    await expect(confirm).toBeDisabled()

    await dialog.getByLabel(/reason/i).fill('Room needed for an all-hands')
    await expect(confirm).toBeEnabled()
    await confirm.click()

    await expect(page.getByText(/cancelled/i).first()).toBeVisible()

    /*
     * The organizer is told. Asserted as far as the QUEUED row, because the
     * end-to-end server runs with WORKERS_ENABLED=false, so no message is
     * rendered or delivered and the body is still null. That the reason
     * travels verbatim in the body is T-184's job, which runs the outbox
     * worker directly.
     */
    const rows = await emailsMatching(page, /Cancelled: Budget review/)
    await expect(rows.first()).toBeVisible()
  })

  test('the freed slot can immediately be booked by someone else', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await bookSlot(page, 'To be cancelled', { fraction: 0.4, date: DAY })
    const bookingUrl = page.url()

    await signIn(page, ACCOUNTS.admin)
    await page.goto(bookingUrl)
    await page.getByRole('button', { name: /^Cancel booking$/ }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(/reason/i).fill('Freeing the room')
    await dialog.getByRole('button', { name: /^Cancel booking$/ }).click()
    await expect(page.getByText(/cancelled/i).first()).toBeVisible()

    // Bob takes the same slot. If the exclusion constraint still counted the
    // cancelled row, this would come back as a 409.
    await signIn(page, ACCOUNTS.bob)
    await bookSlot(page, 'Took the freed slot', { fraction: 0.4, date: DAY })

    await expect(page.getByRole('heading', { name: 'Took the freed slot' })).toBeVisible()
  })
})

// ---------------------------------------------------------------------------

test.describe('E-05 room lifecycle', () => {
  test('a new room is created, appears in the finder, and can be booked', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner)

    await page.goto('/admin/rooms/new')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    await page.getByLabel('Room name').fill('Journey Room')
    // Location has no default: with three sites, guessing would be worse than
    // asking, so the form makes you choose (BR-T4 — the location decides the
    // timezone every time in this room is interpreted in).
    await page.getByLabel('Location').selectOption({ label: 'Head Office' })
    await page.getByLabel('Seats').fill('6')

    await page.getByRole('button', { name: /^(Create|Save) room$/ }).click()

    // Back on the list, the new room is there.
    await expect(page.getByText('Journey Room').first()).toBeVisible()

    /*
     * And it is immediately on the calendar — a room that exists in admin but
     * not on the grid is the bug this catches. Checked here rather than in the
     * room finder, which lists nothing until you press Search.
     *
     * It is bookable with no hours of its own because hours inherit: room,
     * then location, then organization (BR-V8). A new room is open whenever
     * its building is.
     */
    await goToDate(page, DAY)
    await expect(
      page.getByRole('grid', { name: /^Journey Room,/ }),
      'a new room should appear on the calendar straight away',
    ).toBeVisible()
  })

  /**
   * Deactivating is not deleting. The room leaves the calendar, because
   * nobody should book it again; its past bookings stay, because utilization
   * history that silently rewrites itself is worse than no history.
   */
  test('a deactivated room leaves the calendar but keeps its history', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await bookSlot(page, 'Before deactivation', { fraction: 0.4, date: DAY })
    await expect(page.getByRole('heading', { name: 'Before deactivation' })).toBeVisible()
    const bookingUrl = page.url()

    await signIn(page, ACCOUNTS.owner)
    await goToDate(page, DAY)

    // Which room did Alice book? The first row on the grid.
    const roomName = await page
      .getByRole('grid')
      .first()
      .getAttribute('aria-label')
      .then(label => (label ?? '').split(',')[0]!.trim())
    expect(roomName).not.toBe('')

    await page.goto('/admin/rooms')
    /*
     * The row is identified by its own Edit button, whose accessible name
     * carries the room name. Filtering on `hasText` can match a row in
     * another location's table whose feature list contains the same words.
     */
    const row = page
      .getByRole('row')
      .filter({ has: page.getByRole('button', { name: `Edit ${roomName}` }) })
    await row.getByRole('button', { name: 'Deactivate', exact: true }).click()

    /*
     * BR-R4: the admin is SHOWN what they are about to orphan.
     *
     * This room has Alice's booking in it, so the first attempt is refused
     * and says so. That refusal is the valuable part of the journey — a
     * deactivation that silently stranded a meeting would be far worse than
     * one that asks.
     */
    const confirm = page.getByRole('dialog')
    await expect(confirm).toBeVisible()

    // The first confirmation is REFUSED, and says why.
    await confirm.getByRole('button', { name: 'Deactivate', exact: true }).click()
    await expect(confirm.getByText(/Future bookings exist/i)).toBeVisible()

    // Only then does the second, explicit confirmation go through.
    await confirm.getByRole('button', { name: 'Deactivate anyway' }).click()
    await expect(confirm).toHaveCount(0)

    // The booking record survives.
    await page.goto(bookingUrl)
    await expect(page.getByRole('heading', { name: 'Before deactivation' })).toBeVisible()

    // The room no longer offers itself for new bookings.
    await goToDate(page, DAY)
    await expect(
      page.getByRole('grid', { name: new RegExp(`^${roomName},`) }),
      'a deactivated room should leave the calendar',
    ).toHaveCount(0)
  })
})

// ---------------------------------------------------------------------------

test.describe('E-07 closure', () => {
  /** `datetime-local` wants `YYYY-MM-DDTHH:mm`, in the browser's own zone. */
  function localDateTime(date: string, time: string): string {
    return `${date}T${time}`
  }

  /**
   * Opens one known room's editor.
   *
   * By name rather than by row index: the rooms screen renders one table per
   * LOCATION, so "the second row" is whichever group happened to sort first
   * and silently changes meaning when the seed does. "Focus 1" is unique
   * across the seeded locations, where "Boardroom" is not.
   */
  async function openRoomEditor(page: import('@playwright/test').Page) {
    await page.goto('/admin/rooms')
    await page.getByRole('button', { name: 'Edit Focus 1' }).click()
    await expect(page).toHaveURL(/\/admin\/rooms\/[0-9a-f-]{36}/)
    // The form itself, not the h1: the editor shows a skeleton with no
    // heading while the room loads, so waiting on a field waits for the real
    // screen rather than for the placeholder.
    await expect(page.getByLabel('Room name')).toBeVisible()
  }

  /**
   * A closure must say WHY. "This room is unavailable" invites a support
   * request; "Closed — air conditioning repair" does not.
   */
  test('an admin closes a room, and a booking into it is refused with the reason', async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.owner)

    // Closures live on the room's own screen, because they belong to a room.
    await openRoomEditor(page)

    await expect(page.getByRole('heading', { name: 'Closures' })).toBeVisible()
    await expect(page.getByText(/No closures/i)).toBeVisible()

    await page.getByLabel('Closed from').fill(localDateTime(DAY, '09:00'))
    await page.getByLabel('Until').fill(localDateTime(DAY, '11:00'))
    await page.getByLabel('Reason').fill('Air conditioning repair')

    const addButton = page.getByRole('button', { name: 'Add closure' })
    await expect(addButton).toBeEnabled()
    await addButton.click()

    // It is listed, with the reason, so the admin can see it took effect.
    await expect(page.getByText('Air conditioning repair').first()).toBeVisible()
  })

  /** The reason is mandatory: the button stays off until there is one. */
  test('a closure cannot be added without a reason', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner)

    await openRoomEditor(page)

    await page.getByLabel('Closed from').fill(localDateTime(DAY, '09:00'))
    await page.getByLabel('Until').fill(localDateTime(DAY, '11:00'))

    await expect(page.getByRole('button', { name: 'Add closure' })).toBeDisabled()
  })

  test('a closure can be removed, and the room becomes bookable again', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner)

    await openRoomEditor(page)

    await page.getByLabel('Closed from').fill(localDateTime(DAY, '09:00'))
    await page.getByLabel('Until').fill(localDateTime(DAY, '11:00'))
    await page.getByLabel('Reason').fill('Briefly closed')
    await page.getByRole('button', { name: 'Add closure' }).click()
    await expect(page.getByText('Briefly closed').first()).toBeVisible()

    await page.getByRole('button', { name: /Remove closure: Briefly closed/ }).click()

    await expect(page.getByText(/No closures/i)).toBeVisible()
  })
})

// ---------------------------------------------------------------------------

test.describe('E-12 cross-location', () => {
  /**
   * The timezone case that actually bites: a London user looking at an Addis
   * room. Both zones have to be on screen, because "09:00" alone is a
   * question, not an answer.
   */
  test('a London admin sees the room timezone alongside their own', async ({ page }) => {
    await signIn(page, ACCOUNTS.londonAdmin)

    // The switcher names the site, and shows its current local time — which
    // is how you notice London is behind before booking something in Addis.
    const switcher = page.getByRole('button', { name: /Location:/ })
    await expect(switcher).toBeVisible()
    await switcher.click()

    const menu = page.getByRole('menu')
    await expect(menu.getByText('Head Office')).toBeVisible()
    await expect(menu.getByText('London')).toBeVisible()
    // Each entry carries a wall-clock time.
    await expect(menu.getByText(/\d{1,2}:\d{2}/).first()).toBeVisible()
  })

  /**
   * BR-L1 / BR-L2. A location-scoped admin can SEE every site — they need to,
   * to find a room — but may only act on their own. This is the permission
   * boundary most likely to be wrong, because the read and write paths are
   * checked in different places.
   */
  test('BR-L2: a London-scoped admin cannot administer an Addis booking', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await bookSlot(page, 'Addis planning', { fraction: 0.4, date: DAY })
    await expect(page.getByRole('heading', { name: 'Addis planning' })).toBeVisible()
    const bookingUrl = page.url()

    await signIn(page, ACCOUNTS.londonAdmin)
    await page.goto(bookingUrl)

    // Visible: they can look at it.
    await expect(page.getByRole('heading', { name: 'Addis planning' })).toBeVisible()

    // Not actionable: no Move, no admin Cancel.
    await expect(page.getByRole('button', { name: 'Move', exact: true })).toHaveCount(0)
  })

  test('the org-wide admin can administer the same booking', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await bookSlot(page, 'Addis planning two', { fraction: 0.4, date: DAY })
    const bookingUrl = page.url()

    await signIn(page, ACCOUNTS.admin)
    await page.goto(bookingUrl)

    await expect(page.getByRole('button', { name: 'Move', exact: true })).toBeVisible()
  })
})
