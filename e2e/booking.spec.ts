/**
 * The journeys a person actually performs (E-01 to E-10).
 *
 * Specification: docs/10-testing.md section 5.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'
import { bookSlot, clickSlot, futureWeekday, goToDate } from './helpers.js'

/*
 * Reseeded before EVERY test, not once per file.
 *
 * These tests click positions on a shared calendar, so a booking made by an
 * earlier test turns a free slot into an occupied one — and clicking an
 * occupied slot correctly opens that booking instead of starting a new
 * one. Per-test seeding keeps each one independent.
 */
test.beforeEach(() => {
  reseed()
})

const DAY = futureWeekday()

test.describe('E-01 sign in and book a room', () => {
  test('an employee signs in and lands on the calendar', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)

    // The calendar is the landing page: the question most visits ask is
    // "is a room free?", and it should be answered before any click.
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('grid').first()).toBeVisible()
    await expect(page.getByText('Boardroom').first()).toBeVisible()
  })

  test('clicking an empty slot opens the form with the room pre-filled', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    await clickSlot(page, page.getByRole('grid').first(), 0.35)

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'New booking' })).toBeVisible()
    // The room came from the slot that was clicked, not from a default.
    await expect(dialog.getByLabel('Room')).not.toHaveValue('')
    // And the slot is reported free before anything is submitted.
    await expect(dialog.getByText(/is free at/i)).toBeVisible()
  })

  /**
   * The availability line must not promise what the server will refuse.
   *
   * It used to read "looks free" for any range the server had not yet
   * rejected, including the padded hour the grid draws before a room opens.
   */
  test('the availability line reports a time outside opening hours', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid').first(), 0.35)

    const dialog = page.getByRole('dialog')
    // 05:00 is before every seeded room opens.
    await dialog.getByLabel('When').fill('05:00')

    await expect(dialog.getByText(/is not open for the whole of/i)).toBeVisible()
    await expect(dialog.getByText(/is free at/i)).toHaveCount(0)
  })

  test('a booking is created and appears on the calendar', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await bookSlot(page, 'Playwright booking', { fraction: 0.4 })

    await expect(page.getByRole('heading', { name: 'Playwright booking' })).toBeVisible()
    await expect(page.getByText('Confirmed').first()).toBeVisible()

    await goToDate(page, DAY)
    /*
     * Found by its accessible name, not by its visible text.
     *
     * This books a single 15-minute slot, and a 15-minute block is about
     * twenty pixels wide — there is no width in which to print a title, and
     * no grid scale at which there would be. The block is still a labelled
     * button carrying the room, the time and the title, which is what a
     * screen reader announces and what the test should hold the app to.
     */
    await expect(
      page.getByRole('button', { name: /Playwright booking/ }).first(),
    ).toBeVisible()
  })

  /** A meeting long enough to print its title does print it. */
  test('a longer booking shows its title on the grid', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    // Drag across several slots rather than clicking one, for a block with
    // room for words in it.
    const row = page.getByRole('grid').first()
    const box = await row.boundingBox()
    await page.mouse.move(box!.x + box!.width * 0.4, box!.y + box!.height / 2)
    await page.mouse.down()
    await page.mouse.move(box!.x + box!.width * 0.52, box!.y + box!.height / 2, { steps: 8 })
    await page.mouse.up()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('Title').fill('Long enough to read')
    await dialog.getByRole('button', { name: /^Confirm booking$/ }).click()

    await goToDate(page, DAY)
    await expect(page.getByText('Long enough to read').first()).toBeVisible()
  })
})

test.describe('E-02 conflict recovery', () => {
  /**
   * BR-C4: a conflict is never a dead end.
   *
   * The realistic path to a clash is editing the time, since the grid shows
   * occupied slots and clicking one opens that booking rather than starting a
   * new one. Typing an overlapping time is exactly what a user does when they
   * want a specific hour.
   */
  test('a clash is reported inline with alternatives, keeping what was typed', async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.alice)

    // Claim 10:00-11:00 in the first room.
    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid').first(), 0.3)
    let dialog = page.getByRole('dialog')
    await dialog.getByLabel('Title').fill('First claim')
    // Moving the start drags the end with it, preserving the duration.
    await dialog.getByLabel('When').fill('10:00')
    await dialog.getByRole('button', { name: /^Confirm booking$/ }).click()
    await expect(page.getByRole('heading', { name: 'First claim' })).toBeVisible()

    // Open a different, free slot in the SAME room and type an overlapping time.
    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid').first(), 0.8)
    dialog = page.getByRole('dialog')
    await dialog.getByLabel('Title').fill('Second claim')
    // The same start as the first claim, so the slots genuinely overlap.
    await dialog.getByLabel('When').fill('10:00')
    await dialog.getByRole('button', { name: /^Confirm booking$/ }).click()

    await expect(dialog.getByText(/already booked/i)).toBeVisible()
    await expect(dialog.getByText(/Try instead/i)).toBeVisible()
    // The form keeps its contents, so nothing is retyped.
    await expect(dialog.getByLabel('Title')).toHaveValue('Second claim')
  })

  test('taking a suggested alternative room books it', async ({ page }) => {
    await signIn(page, ACCOUNTS.bob)

    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid').first(), 0.3)
    let dialog = page.getByRole('dialog')
    await dialog.getByLabel('Title').fill('Blocks the slot')
    await dialog.getByLabel('When').fill('14:00')
    await dialog.getByRole('button', { name: /^Confirm booking$/ }).click()
    await expect(page.getByRole('heading', { name: 'Blocks the slot' })).toBeVisible()

    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid').first(), 0.8)
    dialog = page.getByRole('dialog')
    await dialog.getByLabel('Title').fill('Takes an alternative')
    await dialog.getByLabel('When').fill('14:00')
    await dialog.getByRole('button', { name: /^Confirm booking$/ }).click()
    await expect(dialog.getByText(/Try instead/i)).toBeVisible()

    // Every suggestion is directly bookable: one click, no retyping.
    await dialog.getByText(/Other rooms at/i).waitFor()
    const otherRoom = dialog
      .getByRole('button', { name: /\(\d+\)$/ })
      .first()
    await otherRoom.click()
    await dialog.getByRole('button', { name: /^Confirm booking$/ }).click()

    await expect(page.getByRole('heading', { name: 'Takes an alternative' })).toBeVisible()
  })
})

test.describe('E-03 admin move', () => {
  /** BR-M5: the reason is mandatory, and the button says so by staying off. */
  test('an admin cannot move until a reason is written', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await bookSlot(page, 'Needs moving', { fraction: 0.7 })
    await expect(page.getByRole('heading', { name: 'Needs moving' })).toBeVisible()
    const bookingUrl = page.url()

    await page.getByRole('button', { name: /Account menu/i }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    // Sign-out redirects on its own; let it finish before doing anything else.
    await page.waitForURL(/\/login/)

    await signIn(page, ACCOUNTS.admin)
    await page.goto(bookingUrl)

    await page.getByRole('button', { name: 'Move', exact: true }).click()

    const moveDialog = page.getByRole('dialog')
    // Before and after, side by side, so the consequence is obvious.
    await expect(moveDialog.getByText('Currently')).toBeVisible()
    await expect(moveDialog.getByText('Move to')).toBeVisible()

    const confirm = moveDialog.getByRole('button', { name: 'Move booking' })
    await expect(confirm).toBeDisabled()
    // And the dialog says WHY it is disabled, rather than leaving a dead button.
    await expect(moveDialog.getByText(/has to change something/i)).toBeVisible()

    // A move needs a reason AND an actual change.
    await moveDialog.getByLabel('New room').selectOption({ index: 1 })
    await expect(confirm).toBeDisabled()

    await moveDialog.getByLabel(/Reason for the move/i).fill('Boardroom needed for the board')
    await expect(confirm).toBeEnabled()

    await confirm.click()
    await expect(page.getByText(/Booking moved/i)).toBeVisible()
  })
})

test.describe('E-06 self-service', () => {
  test('an organizer cancels their own booking and the room frees', async ({ page }) => {
    await signIn(page, ACCOUNTS.bob)
    await bookSlot(page, 'Will be cancelled', { fraction: 0.85 })
    await expect(page.getByRole('heading', { name: 'Will be cancelled' })).toBeVisible()

    await page.getByRole('button', { name: 'Cancel booking' }).click()

    const cancelDialog = page.getByRole('dialog')
    // The consequence is stated, rather than "are you sure?".
    await expect(cancelDialog.getByText(/will be free immediately/i)).toBeVisible()
    await cancelDialog.getByRole('button', { name: 'Cancel booking' }).click()

    await expect(page.getByText(/room is free again/i)).toBeVisible()
  })

  test('my bookings lists what I organized', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await bookSlot(page, 'Mine to find', { fraction: 0.45, roomIndex: 1 })
    await expect(page.getByRole('heading', { name: 'Mine to find' })).toBeVisible()

    await page.getByRole('link', { name: 'My bookings' }).click()
    await expect(page.getByRole('heading', { name: 'My bookings' })).toBeVisible()
    await expect(page.getByText('Mine to find')).toBeVisible()
  })
})

test.describe('E-11 recurring series', () => {
  /** The live summary is what stops someone booking a room 300 times. */
  test('the recurrence editor restates the rule in plain English', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid').nth(2), 0.3)

    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Title').fill('Weekly standup')
    await dialog.getByText('Repeat this meeting').click()

    await expect(dialog.getByText(/Every Tuesday at/i)).toBeVisible()
    // The button changes to reflect that a preview comes next.
    await expect(dialog.getByRole('button', { name: /Check the dates/i })).toBeVisible()
  })

  test('a series is previewed before anything is written, then created', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid').nth(3), 0.3)

    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Title').fill('Series via browser')
    await dialog.getByText('Repeat this meeting').click()

    // End after a small number, so the preview is quick and deterministic.
    await dialog.getByRole('radio', { name: /After/ }).check()
    await dialog.getByLabel('Number of occurrences').fill('4')

    await dialog.getByRole('button', { name: /Check the dates/i }).click()

    // The preview states the real count before writing anything.
    const preview = page.getByRole('dialog').filter({ hasText: /dates are|meetings are available/ })
    await expect(preview).toBeVisible()
    await preview.getByRole('button', { name: /Book 4 meetings/i }).click()

    // Lands on the series page.
    await expect(page.getByText(/Every Tuesday/i).first()).toBeVisible()
    await expect(page.getByText(/4 in total/i)).toBeVisible()
  })
})

test.describe('E-10 permissions', () => {
  test('an employee sees no admin navigation and is redirected from admin URLs', async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.alice)
    await expect(page.getByRole('button', { name: 'Admin' })).toHaveCount(0)

    for (const path of ['/admin/rooms', '/admin/locations', '/admin/users', '/admin/emails']) {
      await page.goto(path)
      // Guarded routes redirect rather than rendering a forbidden screen.
      await expect(page).not.toHaveURL(new RegExp(path.replace(/\//g, '\\/')))
    }
  })

  test('a location-scoped admin sees other sites as view only', async ({ page }) => {
    await signIn(page, ACCOUNTS.londonAdmin)
    await page.goto('/admin/rooms')

    // Level 1: the per-location group headings read "Head Office · 4 rooms",
    // which also match a bare name of "Rooms".
    await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible()
    await expect(page.getByText('view only').first()).toBeVisible()
  })

  test('an owner reaches every admin screen', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner)

    for (const [path, heading] of [
      ['/admin/rooms', 'Rooms'],
      ['/admin/locations', 'Locations'],
      ['/admin/users', 'Users'],
      ['/admin/emails', 'Email log'],
      ['/admin/approvals', 'Pending approvals'],
      ['/admin/settings', 'Organization settings'],
    ] as const) {
      await page.goto(path)
      // Level 1, because group headings within a page can repeat the word:
      // the rooms screen has an "Head Office · 4 rooms" heading per location.
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    }
  })
})
