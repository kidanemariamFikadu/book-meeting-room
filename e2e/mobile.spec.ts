/**
 * E-09 — the booking flow on a phone, at 390 px.
 *
 * Runs under the `mobile` Playwright project (Pixel 7), so these are real
 * touch-sized viewports rather than a desktop window made narrow: the
 * `hasTouch` and `isMobile` flags change hit-testing and what the browser
 * reports, and a layout can pass at a narrow desktop width and still be
 * unusable with a thumb.
 *
 * What this guards is mostly NEGATIVE — no horizontal page scroll, nothing
 * off-screen, no tap target too small. Those are the failures that make an
 * app feel broken on a phone, and none of them show up in a desktop run.
 *
 * Specification: docs/07-ui-screens.md, NFR-5, journey E-09 in
 * docs/10-testing.md section 5.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'
import { futureWeekday, goToDate } from './helpers.js'

test.beforeEach(() => {
  reseed()
})

const DAY = futureWeekday()

/**
 * The page itself must not scroll sideways.
 *
 * The calendar grid is deliberately wider than the screen and scrolls within
 * its own container — that is the design. What must never happen is the whole
 * DOCUMENT being wider than the viewport, which is the thing that makes a
 * page feel broken: you scroll right and the header slides away.
 *
 * A small tolerance because sub-pixel layout rounding is not a bug.
 */
async function expectNoHorizontalPageScroll(
  page: import('@playwright/test').Page,
  where = '',
) {
  const result = await page.evaluate(() => {
    const d = document.documentElement
    const overflow = d.scrollWidth - d.clientWidth
    if (overflow <= 2) return { overflow, culprits: [] as string[] }

    /*
     * Name the elements that stick out past the viewport, not just the number.
     * "53" sends you hunting through the DOM by hand; "table.rooms is 443px
     * wide" is a bug report.
     */
    const culprits: string[] = []

    /*
     * An element inside a horizontally scrollable container is NOT a bug: the
     * calendar grid and the admin tables are deliberately wider than the
     * screen and scroll within themselves. Such an element still reports its
     * full width and an off-screen right edge, so without this check the
     * intended design is reported as the fault.
     */
    const insideScroller = (el: HTMLElement): boolean => {
      let p = el.parentElement
      while (p && p !== document.body) {
        const ox = getComputedStyle(p).overflowX
        if (ox === 'auto' || ox === 'scroll' || ox === 'hidden') return true
        p = p.parentElement
      }
      return false
    }

    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      if (r.right <= d.clientWidth + 2) continue
      if (insideScroller(el)) continue
      // Only the outermost offenders: a wide child inside a wide parent is
      // the same bug reported twice.
      if (el.parentElement && el.parentElement.getBoundingClientRect().right > d.clientWidth + 2) {
        continue
      }
      const id = [
        el.tagName.toLowerCase(),
        el.className && typeof el.className === 'string' ? `.${el.className.split(/\s+/).join('.')}` : '',
      ].join('')
      culprits.push(
        `${id} right=${r.right.toFixed(0)} width=${r.width.toFixed(0)} (viewport ${d.clientWidth})`,
      )
    }
    return { overflow, culprits }
  })

  expect(
    result.culprits.join('\n'),
    `the document should not scroll horizontally${where ? ` on ${where}` : ''} — overflow ${result.overflow}px`,
  ).toBe('')
}

test.describe('E-09 mobile', () => {
  test('the viewport is the phone width these tests claim to cover', async ({ page }) => {
    await page.goto('/login')
    const size = page.viewportSize()
    expect(size, 'the mobile project should set a viewport').not.toBeNull()
    expect(size!.width).toBeLessThanOrEqual(430)
  })

  test('signing in works and the page does not scroll sideways', async ({ page }) => {
    await page.goto('/login')
    await expectNoHorizontalPageScroll(page)

    await page.getByLabel('Work email').fill(ACCOUNTS.alice)
    await page.getByLabel('Password').fill('Password123!')
    await page.getByRole('button', { name: /sign in/i }).click()

    await expect(page.getByRole('grid').first()).toBeVisible()
    await expectNoHorizontalPageScroll(page)
  })

  /**
   * The desktop navigation is hidden below 820 px and replaced by a menu
   * button. Both halves of that swap are asserted: a hidden nav with no
   * button to open it would leave a phone user unable to navigate at all.
   */
  test('navigation collapses into a menu that opens and navigates', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)

    const menu = page.getByRole('button', { name: 'Main menu' })
    await expect(menu).toBeVisible()
    await expect(menu).toHaveAttribute('aria-expanded', 'false')

    await menu.click()
    await expect(menu).toHaveAttribute('aria-expanded', 'true')

    const mobileNav = page.getByRole('navigation', { name: 'Main' })
    await mobileNav.getByRole('link', { name: 'My bookings' }).click()

    await expect(page).toHaveURL(/\/bookings/)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expectNoHorizontalPageScroll(page)
  })

  /**
   * The bottom tab bar: the four places people actually go, one thumb away.
   * The drawer still exists for everything else, so both must work.
   */
  test('the tab bar navigates, marks where you are, and is a touch target', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)

    const tabs = page.getByRole('navigation', { name: 'Quick links' })
    await expect(tabs).toBeVisible()
    // An employee has no approvals to give, so no tab for them.
    await expect(tabs.getByRole('link')).toHaveText([/Calendar/, /Bookings/, /Account/])
    await expect(tabs.getByRole('link', { name: 'Calendar' })).toHaveAttribute('aria-current', 'page')

    await tabs.getByRole('link', { name: 'Bookings' }).tap()
    await expect(page).toHaveURL(/\/bookings/)
    await expect(tabs.getByRole('link', { name: 'Bookings' })).toHaveAttribute('aria-current', 'page')
    await expect(tabs.getByRole('link', { name: 'Calendar' })).not.toHaveAttribute('aria-current', 'page')

    for (const link of await tabs.getByRole('link').all()) {
      const box = (await link.boundingBox())!
      expect(box.height, 'a tab should be at least 44px tall').toBeGreaterThanOrEqual(44)
    }
    await expectNoHorizontalPageScroll(page)
  })

  test('an admin gets an Approvals tab', async ({ page }) => {
    await signIn(page, ACCOUNTS.admin)

    const tabs = page.getByRole('navigation', { name: 'Quick links' })
    await tabs.getByRole('link', { name: /^Approvals/ }).tap()

    await expect(page).toHaveURL(/\/admin\/approvals/)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  })

  /**
   * The end of the page must not hide behind the fixed bar.
   *
   * Asserted as a guarantee, not by scrolling: most pages are short enough
   * that they never reach the bar, so a scroll-and-measure test passes whether
   * or not the clearance exists. The page's bottom padding has to be at least
   * as tall as the bar, which is what makes the last line reachable on every
   * page, tall or not.
   */
  test('the page leaves room for the tab bar', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await page.goto('/bookings')
    // The shell renders nothing until the session is confirmed.
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    const { clearance, barHeight } = await page.evaluate(() => ({
      clearance: parseFloat(getComputedStyle(document.querySelector('main')!).paddingBottom),
      barHeight: document.querySelector('nav[aria-label="Quick links"]')!.getBoundingClientRect()
        .height,
    }))

    expect(barHeight).toBeGreaterThan(0)
    expect(clearance, 'bottom padding should clear the tab bar').toBeGreaterThanOrEqual(barHeight)
  })

  /** E-09 proper: the whole booking flow, by touch, at phone width. */
  test('a booking can be made by touch', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    const row = page.getByRole('grid').first()

    /*
     * `tap()` rather than `click()`: the mobile project has hasTouch, and a
     * tap dispatches the pointer sequence a real thumb produces. The grid
     * opens its dialog from pointerdown/pointerup, so if it only responded to
     * mouse events this is where that would show.
     */
    const box = await row.boundingBox()
    expect(box).not.toBeNull()
    await row.tap({ position: { x: box!.width * 0.4, y: box!.height / 2 } })

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    // The dialog must fit the screen. A modal wider than the viewport puts its
    // submit button off-screen, which is unrecoverable without a keyboard.
    const dialogBox = await dialog.boundingBox()
    const viewport = page.viewportSize()!
    expect(dialogBox!.width, 'the dialog should fit the screen').toBeLessThanOrEqual(
      viewport.width,
    )

    await dialog.getByLabel('Title').fill('Booked on a phone')
    const submit = dialog.getByRole('button', { name: /^Confirm booking$/ })
    await expect(submit).toBeVisible()
    await submit.tap()

    await expect(page.getByRole('heading', { name: 'Booked on a phone' })).toBeVisible()
    await expectNoHorizontalPageScroll(page)
  })

  /**
   * The calendar scrolls WITHIN its container.
   *
   * This is the distinction the whole mobile layout rests on: a day of
   * fifteen-minute slots cannot fit 390 px, so the grid scrolls and the page
   * does not.
   */
  test('the calendar scrolls inside itself, not the page', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    const scrollable = await page.evaluate(() => {
      const grid = document.querySelector('[role="grid"]')
      if (!grid) return null
      // Walk up for the element that actually carries the overflow.
      let el: HTMLElement | null = grid.parentElement
      while (el && el !== document.body) {
        if (el.scrollWidth > el.clientWidth + 2) {
          return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }
        }
        el = el.parentElement
      }
      return null
    })

    expect(scrollable, 'the grid should sit in a horizontally scrollable container').not.toBeNull()
    expect(scrollable!.scrollWidth).toBeGreaterThan(scrollable!.clientWidth)
    await expectNoHorizontalPageScroll(page)
  })

  /**
   * WCAG 2.5.8 asks for 24x24 CSS px; this checks the more forgiving 24 px
   * rather than the 44 px Apple recommends, so it fails only on targets that
   * are genuinely hard to hit.
   */
  test('the primary controls are big enough to tap', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)

    const tooSmall = await page.evaluate(() => {
      const bad: string[] = []
      for (const el of document.querySelectorAll('button, a[href], input, select')) {
        const r = el.getBoundingClientRect()
        // Skip anything not rendered, and visually-hidden helpers.
        if (r.width === 0 || r.height === 0) continue
        if (r.width < 24 || r.height < 24) {
          bad.push(`${el.tagName.toLowerCase()} ${r.width.toFixed(0)}x${r.height.toFixed(0)} "${(el.textContent ?? '').trim().slice(0, 30)}"`)
        }
      }
      return bad
    })

    expect(tooSmall.join('\n'), 'controls smaller than 24x24 CSS px').toBe('')
  })

  test('the admin screens are usable at phone width', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner)

    for (const path of ['/admin/rooms', '/admin/locations', '/admin/users', '/admin/approvals']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      /*
       * Measure once the data and the table are in, not at the first heading.
       * An earlier version measured immediately and passed while the finished
       * page was 250-290px wider than the phone: the cause (screen-reader text
       * escaping the table's scroll box) only exists once rows are rendered.
       */
      await page.waitForLoadState('networkidle')
      await expectNoHorizontalPageScroll(page, path)
    }
  })
})

/**
 * Reported from use: on a narrow screen the calendar's sticky room column
 * painted straight over the booking dialog.
 *
 * The column declared `z-index: 2` and the dialog declared nothing at all,
 * and a positioned element with a z-index beats one with `auto` however late
 * it appears in the DOM. It was wrong at every width — only wide enough to
 * notice once the dialog spanned a narrow screen and crossed the column.
 */
test.describe('stacking', () => {
  test('the booking dialog covers the calendar, not the other way round', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    const row = page.getByRole('grid').first()
    const box = await row.boundingBox()
    await row.tap({ position: { x: box!.width * 0.4, y: box!.height / 2 } })

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    /*
     * Asked of the browser, not of the pixels: what is actually on top at a
     * point inside the dialog that also lies over the room column?
     */
    const dialogBox = (await dialog.boundingBox())!
    const topMost = await page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y)
        return el?.closest('[role="dialog"]') ? 'dialog' : (el?.className ?? 'unknown').toString()
      },
      { x: dialogBox.x + 24, y: dialogBox.y + dialogBox.height / 2 },
    )

    expect(topMost, 'the calendar must not paint over the dialog').toBe('dialog')
  })

  test('the room column does not sit above the drawer either', async ({ page }) => {
    await signIn(page, ACCOUNTS.alice)
    await goToDate(page, DAY)

    await page.getByRole('button', { name: 'Main menu' }).click()
    const nav = page.getByRole('navigation', { name: 'Main' })
    await expect(nav).toBeVisible()

    /*
     * Polled, not sampled once. The drawer slides in, and "visible" is true
     * from the first frame of that transition: a single read of the element at
     * the nav's centre can land mid-slide, on whatever is behind it, and fail
     * a layout that is correct once it settles. A real stacking bug stays
     * wrong, so it still fails after the timeout.
     */
    await expect
      .poll(
        async () => {
          const navBox = (await nav.boundingBox())!
          return page.evaluate(
            ({ x, y }) => {
              const el = document.elementFromPoint(x, y)
              return el?.closest('nav, aside') ? 'sidebar' : (el?.className ?? 'unknown').toString()
            },
            { x: navBox.x + navBox.width / 2, y: navBox.y + navBox.height / 2 },
          )
        },
        { message: 'the calendar must not paint over the navigation' },
      )
      .toBe('sidebar')
  })
})
