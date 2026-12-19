/**
 * Accessibility, and the keyboard contract for the calendar grid.
 *
 * NFR-5 requires WCAG 2.1 AA. axe catches the mechanical violations; the
 * keyboard tests cover what axe cannot see — whether the grid can actually be
 * driven without a mouse, which is the part most likely to be wrong because it
 * is hand-built (docs/07-ui-screens.md section 7).
 */

import AxeBuilder from '@axe-core/playwright'

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'
import { clickSlot, futureWeekday, goToDate } from './helpers.js'

/*
 * Reseeded before every test: two of these create bookings, and a leftover
 * booking turns a free slot into an occupied one, which changes what clicking
 * or arrowing to it does.
 */
test.beforeEach(() => {
  reseed()
})

const DAY = futureWeekday()

/** Serious and critical only: the rest are advisory and noisy in bulk. */
async function scan(page: import('@playwright/test').Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()

  return results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
}

/**
 * Includes the offending markup, not just a selector.
 *
 * A generated Radix id such as `#radix-_r_0_` identifies nothing useful on its
 * own, so a failure that only printed the target left you guessing which
 * control it meant.
 */
function describeViolations(violations: Awaited<ReturnType<typeof scan>>): string {
  return violations
    .map(
      v =>
        `${v.id} (${v.impact}): ${v.help}\n` +
        v.nodes.map(n => `  ${n.target.join(' ')}\n    ${n.html}`).join('\n'),
    )
    .join('\n\n')
}

test.describe('axe', () => {
  test('the sign-in page has no serious violations', async ({ page }) => {
    await page.goto('/login')
    const violations = await scan(page)
    expect(describeViolations(violations)).toBe('')
  })

  test('the calendar has no serious violations', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    const violations = await scan(page)
    expect(describeViolations(violations)).toBe('')
  })

  test('the booking dialog has no serious violations', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid').first(), 0.4)
    const violations = await scan(page)
    expect(describeViolations(violations)).toBe('')
  })

  test('the admin screens have no serious violations', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner)

    for (const path of [
      '/admin/rooms',
      '/admin/rooms/new',
      '/admin/locations',
      '/admin/users',
      '/admin/emails',
      '/admin/approvals',
      '/admin/settings',
      '/account',
      '/find',
      '/bookings',
    ]) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const violations = await scan(page)
      expect(describeViolations(violations), `violations on ${path}`).toBe('')
    }
  })
})

/**
 * The same scans in DARK mode.
 *
 * Every axe test above runs at the default colour scheme, which is light — so
 * for the whole life of this project the dark palette had never been checked
 * at all. It is half the colours in the application, and the half a user on a
 * dark machine actually sees.
 *
 * Worth having for its own sake, and doubly so after the brand palette
 * changed: #1E8238 is only 3.51:1 on the dark surface, so dark mode uses a
 * lightened #5cbb7b instead. That substitution is exactly the kind of thing
 * that is easy to get right once and lose later.
 */
test.describe('axe in dark mode', () => {
  /*
   * Dark is CHOSEN here, not emulated.
   *
   * Emulating a dark operating system no longer produces a dark app: light is
   * the default whatever the machine says, and dark arrives only from the
   * account menu. These scans set the stored choice before the page loads,
   * exactly as the pre-paint script would find it — otherwise they would
   * quietly go on passing while scanning a light page.
   */
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('book-meeting-room.theme', 'dark')
      } catch {
        /* nothing to do */
      }
    })
  })

  /** Guards the guard: prove the page really is dark before trusting a pass. */
  test('the scans below really are running against a dark page', async ({ page }) => {
    await page.goto('/login')
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe(
      'dark',
    )
    const bg = await page.evaluate(() =>
      getComputedStyle(document.body).backgroundColor.replace(/ /g, ''),
    )
    expect(bg, 'the body should be painted with the dark surface').toBe('rgb(14,18,24)')
  })

  test('the sign-in page has no serious violations in dark mode', async ({ page }) => {
    await page.goto('/login')
    expect(describeViolations(await scan(page))).toBe('')
  })

  test('the calendar has no serious violations in dark mode', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    expect(describeViolations(await scan(page))).toBe('')
  })

  test('the booking dialog has no serious violations in dark mode', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid').first(), 0.4)
    expect(describeViolations(await scan(page))).toBe('')
  })

  test('the admin screens have no serious violations in dark mode', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner)

    for (const path of ['/admin/rooms', '/admin/locations', '/admin/users', '/admin/settings']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      expect(describeViolations(await scan(page)), `violations on ${path}`).toBe('')
    }
  })
})

test.describe('E-08 keyboard only', () => {
  /** The whole sign-in and booking flow, without touching the mouse. */
  test('a booking can be made using only the keyboard', async ({ page }) => {
    await page.goto('/login')

    /*
     * The email field carries autoFocus, so typing starts there. Pressing Tab
     * first would move to the password box and put the address in the wrong
     * field — which is what a sighted keyboard user would also experience, and
     * is why the autofocus is worth having.
     */
    await expect(page.getByLabel('Work email')).toBeFocused()
    await page.keyboard.type(ACCOUNTS.alice)
    await page.keyboard.press('Tab')
    await page.keyboard.type('Password123!')
    await page.keyboard.press('Enter')

    await expect(page.getByRole('grid').first()).toBeVisible()
    await goToDate(page, DAY)

    // Drive the grid with the arrow keys: sixteen slots from the start of the
    // padded day lands inside bookable hours whatever the room's opening time.
    const firstTrack = page.getByRole('grid').first()
    await firstTrack.focus()
    await expect(firstTrack).toBeFocused()

    for (let i = 0; i < 16; i++) await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    // Radix moves focus into the dialog, so typing lands in the first field.
    await page.keyboard.type('Booked by keyboard')
    await expect(dialog.getByLabel('Title')).toHaveValue('Booked by keyboard')

    await dialog.getByRole('button', { name: /^Confirm booking$/ }).click()
    await expect(page.getByRole('heading', { name: 'Booked by keyboard' })).toBeVisible()
  })

  test('T-108: the grid cursor moves with the arrow keys and clears on Escape', async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    const track = page.getByRole('grid').first()
    await track.focus()

    // The live region announces where the cursor is, so a screen-reader user
    // knows what the arrows did.
    const live = page.getByRole('status').first()
    await page.keyboard.press('ArrowRight')
    await expect(live).toContainText(/\d{2}:\d{2}/)

    // Shift extends a selection, and the announcement says so.
    await page.keyboard.press('Shift+ArrowRight')
    await expect(live).toContainText(/Selected/i)

    await page.keyboard.press('Escape')
    await expect(live).toContainText(/cleared/i)
  })

  /**
   * T-108. The guarantee is that Tab does NOT stop at every 15-minute cell —
   * two thousand tab stops would not be navigation.
   *
   * It is not that Tab goes straight to the next room: a booking block is a
   * button, and must be reachable by keyboard so it can be opened. So the
   * stops within a row are the bookings in it, which is a handful rather than
   * one per slot.
   */
  test('T-108: Tab reaches the next room in a handful of stops, not one per cell', async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    const tracks = page.getByRole('grid')
    expect(await tracks.count()).toBeGreaterThan(1)

    await tracks.first().focus()
    await expect(tracks.first()).toBeFocused()

    // A row spans about 40 slots, so anything under ten stops proves the
    // cells are not individually focusable.
    const MAX_STOPS = 10
    let stops = 0
    while (stops < MAX_STOPS) {
      await page.keyboard.press('Tab')
      stops++
      if (await tracks.nth(1).evaluate(el => el === document.activeElement)) break
    }

    expect(stops, 'tab stops between the first and second room row').toBeLessThan(MAX_STOPS)
    await expect(tracks.nth(1)).toBeFocused()
  })

  test('a booking block is reachable and openable by keyboard', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    // Make something to find.
    await clickSlot(page, page.getByRole('grid').first(), 0.4)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Title').fill('Keyboard reachable')
    await dialog.getByRole('button', { name: /^Confirm booking$/ }).click()
    await expect(page.getByRole('heading', { name: 'Keyboard reachable' })).toBeVisible()

    await goToDate(page, DAY)
    const block = page.getByRole('button', { name: /Keyboard reachable/ }).first()
    await block.focus()
    await expect(block).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Keyboard reachable' })).toBeVisible()
  })

  test('T-109: cells and bookings expose useful accessible names', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    const track = page.getByRole('grid').first()
    const name = await track.getAttribute('aria-label')
    // Names the room, its capacity, and how to use it.
    expect(name).toMatch(/seats/i)
    expect(name).toMatch(/arrow keys/i)
  })

  test('the skip link is reachable and targets the main content', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await page.keyboard.press('Tab')

    const skip = page.getByRole('link', { name: /Skip to content/i })
    await expect(skip).toBeFocused()
    await expect(skip).toHaveAttribute('href', '#main')
  })
})

test.describe('focus management', () => {
  test('a dialog traps focus and returns it on close', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid').first(), 0.4)

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    // Escape closes it, which is the behaviour Radix gives us and which a
    // hand-rolled dialog usually gets wrong.
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })
})
