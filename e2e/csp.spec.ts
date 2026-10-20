/**
 * The Content-Security-Policy, as the browser actually enforces it.
 *
 * A CSP violation is a console message and nothing else. Nothing throws, no
 * request fails, and a page can lose its entire layout while every assertion
 * about accessible names and text still passes — which is exactly what the
 * rest of the end-to-end suite asserts on. So no test was listening. This one
 * listens, and pins the headers while it is here.
 *
 * It was written during a production-deployment rehearsal, on the belief that
 * the production policy was silently discarding the calendar's inline styles
 * and collapsing the grid. That belief was wrong, and the tests below are the
 * evidence: with the policy exactly as it ships, the grid is positioned and
 * the browser reports no violations.
 *
 * The reason it works is the useful part, and `server/src/app.ts` explains it
 * at the directive: CSP governs style attributes seen by the HTML parser, and
 * React does not create those — it assigns `element.style.*` through the
 * CSSOM, which CSP does not govern. The attribute visible in devtools is the
 * serialized result of those writes.
 *
 * Keeping the test matters more than the false alarm that produced it: it now
 * holds the policy to being both strict AND sufficient, and it fails if
 * either half stops being true.
 *
 * Specification: docs/08-security.md section 5.
 */

import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'
import { futureWeekday, goToDate } from './helpers.js'

test.beforeEach(() => {
  reseed()
})

/** Collects anything the browser reports as a policy violation. */
function watchForViolations(page: import('@playwright/test').Page): string[] {
  const violations: string[] = []

  page.on('console', message => {
    const text = message.text()
    if (/content security policy|refused to (apply|load|execute)/i.test(text)) {
      violations.push(text)
    }
  })

  // Reported even when the console is quiet, which is the case for a blocked
  // resource that the page never notices is missing.
  page.on('pageerror', error => {
    if (/content security policy/i.test(error.message)) violations.push(error.message)
  })

  return violations
}

test('the calendar renders with no policy violations, and its grid is positioned', async ({
  page,
}) => {
  const violations = watchForViolations(page)

  await signIn(page, ACCOUNTS.alice)
  await goToDate(page, futureWeekday())

  /*
   * The bookable-window overlay rather than a booking block.
   *
   * Both are positioned by the same inline-style mechanism, but the overlay
   * is drawn on every room on every day — it is what paints the open hours
   * over the closed-time hatching — whereas whether a booking appears
   * depends on what the seed happens to put on the date this test picks.
   * Asserting on the booking made the test fail for a reason that had
   * nothing to do with the policy.
   */
  const overlay = page.locator('[class*="bookable"]').first()
  await expect(overlay).toBeAttached()

  /*
   * The assertion that actually catches the bug. A blocked inline style
   * leaves `left` computing to `auto`; a working one gives a pixel offset.
   * Checking the COMPUTED value is the whole point — the attribute was
   * always present in the DOM, it simply had no effect.
   */
  const positioned = await overlay.evaluate(el => {
    const style = getComputedStyle(el)
    return { left: style.left, width: style.width, position: style.position }
  })

  expect(positioned.position).toBe('absolute')
  expect(positioned.left, 'a blocked inline style computes to auto').not.toBe('auto')
  expect(positioned.width).not.toBe('auto')
  expect(Number.parseFloat(positioned.width)).toBeGreaterThan(0)

  expect(violations, violations.join('\n')).toEqual([])
})

test('the policy still refuses an injected style element', async ({ page }) => {
  await signIn(page, ACCOUNTS.alice)

  /*
   * The narrowness of the fix, asserted. Allowing inline style ATTRIBUTES
   * must not also allow an injected <style> block — that is the difference
   * between `style-src-attr` and `style-src`, and the reason the fix is not
   * simply `styleSrc: 'unsafe-inline'`.
   */
  const applied = await page.evaluate(() => {
    const el = document.createElement('style')
    el.textContent = '#csp-probe { color: rgb(1, 2, 3) }'
    document.head.append(el)

    const probe = document.createElement('div')
    probe.id = 'csp-probe'
    document.body.append(probe)

    return getComputedStyle(probe).color
  })

  expect(applied, 'an injected <style> element must have no effect').not.toBe('rgb(1, 2, 3)')
})

test.describe('the headers themselves', () => {
  test('production sends HSTS, a frame denial and no inline-script allowance', async ({ page }) => {
    const response = await page.goto('/')
    const headers = response!.headers()

    const csp = headers['content-security-policy']!
    expect(csp).toContain("script-src 'self'")
    expect(csp, 'an inline-script allowance would defeat the policy').not.toContain(
      "script-src 'self' 'unsafe-inline'",
    )
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("frame-ancestors 'none'")

    /*
     * No inline-style allowance, in either directive. The calendar's
     * `style={{ left, width }}` does not need one — React writes those
     * through the CSSOM, which CSP does not govern — so an `'unsafe-inline'`
     * appearing here would be someone loosening the policy to fix a problem
     * that is not there. See the comment in server/src/app.ts.
     */
    expect(csp, 'production must not allow inline styles').not.toContain(
      "style-src 'self' 'unsafe-inline'",
    )
    expect(csp).not.toContain('style-src-attr')

    expect(headers['strict-transport-security']).toContain('max-age=31536000')
    expect(headers['x-frame-options']).toBe('DENY')
    expect(headers['x-content-type-options']).toBe('nosniff')
    expect(headers['referrer-policy']).toBe('no-referrer')
  })
})
