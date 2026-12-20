/**
 * The booking form as a side panel (desktop) and a bottom sheet (phone).
 *
 * Specification: docs/17-ui-upgrade-plan.md, Phase 4 and decision D3.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'
import { clickSlot, futureWeekday, goToDate } from './helpers.js'

test.beforeEach(() => {
  reseed()
})

const DAY = futureWeekday()

test.describe('booking panel (desktop)', () => {
  test('opens beside the calendar, which stays usable', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    const boardroom = page.getByRole('grid', { name: /^Boardroom,/ })
    await clickSlot(page, boardroom, 0.3)

    const dialog = page.getByRole('dialog', { name: 'New booking' })
    await expect(dialog).toBeVisible()

    // Beside the grid, not over it: no overlay, and the grid does not sit under the panel.
    const panelBox = (await dialog.boundingBox())!
    // The schedule card ends before the panel starts.
    const cardBox = (await page.getByRole('region', { name: 'Day schedule' }).boundingBox())!
    expect(cardBox.x + cardBox.width, 'the calendar column should end before the panel').toBeLessThanOrEqual(
      panelBox.x + 1,
    )

    // Typed text survives choosing another slot: the panel is retargeted, not reopened.
    await dialog.getByLabel('Title').fill('Kept while I choose')
    await clickSlot(page, page.getByRole('grid', { name: /^Boardroom,/ }), 0.6)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByLabel("Title")).toHaveValue("Kept while I choose")
  })

  test('Escape closes it and focus goes back to where it came from', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    const boardroom = page.getByRole('grid', { name: /^Boardroom,/ })
    await boardroom.focus()
    await clickSlot(page, boardroom, 0.3)
    const dialog = page.getByRole('dialog', { name: 'New booking' })
    await expect(dialog).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('grid', { name: /^Boardroom,/ })).toBeFocused()
  })

  test('a click books an hour; a length chip changes it; Custom opens the time fields', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid', { name: /^Boardroom,/ }), 0.3)

    const dialog = page.getByRole('dialog', { name: 'New booking' })
    const hour = dialog.getByRole('button', { name: '1 hour' })
    // One click on an empty slot reaches an hour, as in the design.
    await expect(hour).toHaveAttribute('aria-pressed', 'true')

    const half = dialog.getByRole('button', { name: '30 min' })
    await half.click()
    await expect(half).toHaveAttribute('aria-pressed', 'true')
    await expect(hour).toHaveAttribute('aria-pressed', 'false')

    // The room and time fields stay out of the way until asked for.
    await expect(dialog.getByLabel('Room')).toBeHidden()
    await dialog.getByRole('button', { name: 'Custom' }).click()
    await expect(dialog.getByLabel('Room')).toBeVisible()
    await expect(dialog.getByText(/30 minutes/)).toBeVisible()
  })

  test('says whether the room needs approval, for the room currently chosen', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    await clickSlot(page, page.getByRole('grid', { name: /^Focus 1,/ }), 0.3)

    const dialog = page.getByRole('dialog', { name: 'New booking' })
    await expect(dialog.getByText(/No approval needed/)).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Confirm booking' })).toBeVisible()
  })
})

test.describe('booking sheet (phone)', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true })

  test('is a modal sheet docked to the bottom, with a 44px Close and its action on screen', async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    await page.getByRole('grid').first().tap({ position: { x: 120, y: 20 } })

    const dialog = page.getByRole('dialog', { name: 'New booking' })
    await expect(dialog).toBeVisible()

    const viewport = page.viewportSize()!
    const box = (await dialog.boundingBox())!
    expect(box.width).toBeLessThanOrEqual(viewport.width)
    expect(box.y + box.height, 'docked to the bottom edge').toBeGreaterThanOrEqual(viewport.height - 1)

    const close = dialog.getByRole('button', { name: 'Close' })
    const closeBox = (await close.boundingBox())!
    expect(closeBox.width).toBeGreaterThanOrEqual(44)
    expect(closeBox.height).toBeGreaterThanOrEqual(44)

    // Pinned: inside the viewport even though the form is taller than the sheet.
    const confirm = dialog.getByRole('button', { name: 'Confirm booking' })
    await expect(confirm).toBeInViewport()

    await close.tap()
    await expect(dialog).toBeHidden()
  })
})
