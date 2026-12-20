/**
 * Shared steps for the end-to-end journeys.
 */

import { expect, type Locator, type Page } from '@playwright/test'

/**
 * The next Tuesday at least a week out.
 *
 * Tests must not book on today's grid: a slot earlier than now is correctly
 * refused as being in the past, and the morning hours of today may already be
 * occupied. A future weekday is always within bookable hours in the seed.
 */
export function futureWeekday(): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + (((2 - d.getUTCDay() + 7) % 7) || 7) + 7)
  return d.toISOString().slice(0, 10)
}

/** Moves the calendar to a date, using the real date control. */
export async function goToDate(page: Page, date: string): Promise<void> {
  await page.goto(`/calendar?date=${date}`)
  await expect(page.getByRole('grid').first()).toBeVisible()
}

/**
 * Clicks a free slot in a room row.
 *
 * `fraction` is a position along the day, so different tests can take
 * different slots without colliding.
 */
export async function clickSlot(page: Page, roomRow: Locator, fraction: number): Promise<void> {
  const box = await roomRow.boundingBox()
  expect(box, 'the room column should be visible').not.toBeNull()

  /*
   * Clicked by a position RELATIVE to the element, not by absolute mouse
   * coordinates.
   *
   * The grid is wider than the viewport and scrolls horizontally, so absolute
   * coordinates past the right edge were silently clamped — every "fraction"
   * landed on the first slot, which is the padded hour before the room opens.
   * Element-relative positions make Playwright scroll first.
   */
  // Time runs DOWN a room's column, so the fraction is a height, and the click is mid-column.
  await roomRow.click({
    position: { x: box!.width / 2, y: box!.height * fraction },
  })
  await expect(page.getByRole('dialog')).toBeVisible()
}

/** Fills in the booking dialog and submits it. */
export async function bookSlot(
  page: Page,
  title: string,
  opts: { fraction?: number; roomIndex?: number; date?: string } = {},
): Promise<void> {
  const date = opts.date ?? futureWeekday()
  await goToDate(page, date)

  const row = page.getByRole('grid').nth(opts.roomIndex ?? 0)
  await clickSlot(page, row, opts.fraction ?? 0.4)

  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Title').fill(title)
  await dialog.getByRole('button', { name: /^Confirm booking$/ }).click()

  /*
   * Waits for the booking's own page before returning.
   *
   * Clicking "Confirm booking" navigates, and without this the helper returned
   * while the calendar was still on screen. Callers that then captured
   * `page.url()` got the calendar's URL, and the failure surfaced much later
   * as a missing button on a page they thought was the booking.
   */
  await page.waitForURL(/\/bookings\/[0-9a-f-]{36}/)
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
}

/** Type a start time. The time fields sit behind "Change room or time" until needed. */
export async function setWhen(dialog: Locator, value: string) {
  const when = dialog.getByLabel('When')
  if (!(await when.isVisible())) {
    await dialog.getByRole('button', { name: 'Change room or time' }).click()
  }
  await when.fill(value)
}
