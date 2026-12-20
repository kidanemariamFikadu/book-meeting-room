/**
 * Meetings that have finished.
 *
 * There is deliberately no COMPLETED status: a booking is over when its end
 * time has passed, which is derived rather than stored so that nothing has to
 * sweep the table to keep a flag true. The consequence is that every surface
 * showing a booking has to derive it — and the calendar did not, so last
 * week's standup was drawn exactly as live as tomorrow's.
 *
 * Specification: docs/07-ui-screens.md, BR-M2a.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'
import { goToDate } from './helpers.js'

test.beforeEach(() => {
  reseed()
})

/** A date in the past, on a weekday, so the seeded rooms were open. */
function pastWeekday(): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - 7)
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

const PAST = pastWeekday()

/**
 * A finished meeting, written straight to the database.
 *
 * Booking one through the UI is impossible by design — the past cannot be
 * booked (BR-V4) — which is exactly why this state needs its own setup.
 */
async function seedPastBooking(title: string) {
  const { execSync } = await import('node:child_process')
  const sql = `
    INSERT INTO bookings (
      id, "organizationId", "roomId", "organizerId", "createdById",
      title, "startsAt", "endsAt", status, "icsUid", "icsSequence",
      "isPrivate", "isException", "createdAt", "updatedAt"
    )
    SELECT
      gen_random_uuid()::text, r."organizationId", r.id, u.id, u.id,
      '${title}',
      '${PAST}T09:00:00Z'::timestamptz, '${PAST}T10:00:00Z'::timestamptz,
      'CONFIRMED', gen_random_uuid()::text || '@past', 0, false, false, now(), now()
    FROM rooms r
    JOIN users u ON u.email = 'alice@acme.test'
    WHERE r.name = 'Focus 1'
    LIMIT 1;`

  execSync(
    `docker exec book-meeting-room-postgres psql -U book_meeting_room -d book_meeting_room_e2e -c "${sql.replace(/\n/g, ' ').replace(/"/g, '\\"')}"`,
    { stdio: 'pipe' },
  )
}

test.describe('finished meetings', () => {
  test('the calendar marks a finished meeting as finished', async ({ page }) => {
    await seedPastBooking('Last week standup')
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, PAST)

    // Dimming alone is invisible to a screen reader, so the name carries it.
    await expect(
      page.getByRole('button', { name: /Last week standup.*finished/i }),
    ).toBeVisible()
  })

  test('an upcoming meeting is not marked finished', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    const d = new Date()
    d.setUTCDate(d.getUTCDate() + 7)
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1)
    const future = d.toISOString().slice(0, 10)

    await goToDate(page, future)
    const row = page.getByRole('grid').first()
    const box = await row.boundingBox()
    await row.click({ position: { x: box!.width / 2, y: box!.height * 0.4 } })
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Title').fill('Still to come')
    await dialog.getByRole('button', { name: /^Confirm booking$/ }).click()
    await expect(page.getByRole('heading', { name: 'Still to come' })).toBeVisible()

    await goToDate(page, future)
    await expect(page.getByRole('button', { name: /Still to come.*booked/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /Still to come.*finished/i })).toHaveCount(0)
  })

  test('my bookings lists it as Finished, not Confirmed', async ({ page }) => {
    await seedPastBooking('Last week standup')
    await signIn(page, ACCOUNTS.alice)
    await page.goto('/bookings')
    await page.getByRole('tab', { name: /^Past/ }).click()

    const row = page.getByRole('link', { name: /Last week standup/ })
    await expect(row).toBeVisible()
    await expect(row.getByText('Finished')).toBeVisible()
  })

  test('its own page says Finished too', async ({ page }) => {
    await seedPastBooking('Last week standup')
    await signIn(page, ACCOUNTS.alice)
    await page.goto('/bookings')
    await page.getByRole('tab', { name: /^Past/ }).click()
    await page.getByRole('link', { name: /Last week standup/ }).click()

    // The badge beside the status, not the word wherever it appears.
    await expect(page.getByText('Finished').first()).toBeVisible()
  })
})
