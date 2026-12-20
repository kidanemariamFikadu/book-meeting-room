/**
 * The calendar's room column and filters.
 *
 * Specification: docs/17-ui-upgrade-plan.md, Phase 3.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'
import { futureWeekday, goToDate } from './helpers.js'

test.beforeEach(() => {
  reseed()
})

const DAY = futureWeekday()

test.describe('calendar rooms and filters', () => {
  test('each room says how many seats it has, in words', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    const focus = page.getByRole('grid', { name: /^Focus 1,/ })
    await expect(focus).toBeVisible()
    await expect(page.getByText('2 people').first()).toBeVisible()
  })

  test('the 6+ people filter hides small rooms, and clearing brings them back', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    const focus = page.getByRole('grid', { name: /^Focus 1,/ })
    const boardroom = page.getByRole('grid', { name: /^Boardroom,/ })
    await expect(focus).toBeVisible()

    const chip = page.getByRole('button', { name: '6+ people' })
    await expect(chip).toHaveAttribute('aria-pressed', 'false')
    await chip.click()

    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    await expect(focus).toHaveCount(0)
    await expect(boardroom).toBeVisible()
    await expect(page.getByText(/\d+ of \d+ rooms/)).toBeVisible()

    await page.getByRole('button', { name: 'All rooms' }).click()
    await expect(focus).toBeVisible()
    await expect(chip).toHaveAttribute('aria-pressed', 'false')
  })

  test('"Free now" is offered for today only', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Free now' })).toBeVisible()

    await goToDate(page, DAY)
    await expect(page.getByRole('button', { name: 'Free now' })).toHaveCount(0)
  })

  test('filters that match nothing say so, and offer a way out', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)
    await expect(page.getByRole('grid', { name: /^Focus 1,/ })).toBeVisible()

    // Every feature chip at once is very unlikely to match a room.
    const group = page.getByRole('group', { name: 'Filter rooms' })
    await group.getByRole('button', { name: /\d+ more/ }).click()
    const chips = group.getByRole('button').filter({ hasNotText: /All rooms|more|Fewer/ })
    const n = await chips.count()
    for (let i = 0; i < n; i++) await chips.nth(i).click()

    await expect(page.getByText('No rooms match these filters')).toBeVisible()
    await page.getByRole('button', { name: 'Clear filters' }).first().click()
    await expect(page.getByRole('grid', { name: /^Focus 1,/ })).toBeVisible()
  })
})
