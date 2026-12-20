/**
 * End-to-end fixtures.
 *
 * Each spec file starts from a freshly seeded database, so a failure is never
 * a leftover from an earlier test.
 */

import { execSync } from 'node:child_process'

import { test as base, expect, type Page } from '@playwright/test'

export const DATABASE_URL =
  process.env.E2E_DATABASE_URL ??
  'postgresql://book_meeting_room:book_meeting_room_dev@localhost:5432/book_meeting_room_e2e?schema=public&connection_limit=20&pool_timeout=20'

export const PASSWORD = 'Password123!'

export const ACCOUNTS = {
  owner: 'owner@acme.test',
  admin: 'admin@acme.test',
  londonAdmin: 'london.admin@acme.test',
  alice: 'alice@acme.test',
  bob: 'bob@acme.test',
} as const

/** Reseeds the end-to-end database. */
export function reseed(): void {
  execSync('npx tsx prisma/seed.ts', {
    env: { ...process.env, DATABASE_URL, NODE_ENV: 'development' },
    stdio: 'pipe',
  })
}

/**
 * Signs out, if anyone is signed in.
 *
 * Safe to call when nobody is: a test that may or may not have a session
 * should not have to know which.
 */
export async function signOut(page: Page): Promise<void> {
  /*
   * Any open dialog is dismissed first. A modal overlay intercepts the click
   * on the account menu, and the resulting failure is a `fill` timeout on the
   * login form much later — which points at the wrong place entirely.
   */
  if (await page.getByRole('dialog').first().isVisible().catch(() => false)) {
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }

  const menu = page.getByRole('button', { name: /account menu/i })
  if (!(await menu.isVisible().catch(() => false))) return

  await menu.click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  // Sign-out redirects on its own; let it finish before doing anything else.
  await page.waitForURL(/\/login/)
}

/**
 * Signs in through the real form.
 *
 * Deliberately not a shortcut that injects a session cookie: the login screen
 * is one of the things these tests exist to verify.
 *
 * Signs out first if a session is already open. Without that, `/login`
 * bounces straight back to the calendar via `RedirectIfSignedIn` and the
 * email field never appears — which surfaces as a confusing `fill` timeout
 * on a page that looks perfectly healthy in the screenshot. Every test that
 * changes who is acting needs this, so it belongs here rather than being
 * repeated at each call site.
 */
export async function signIn(page: Page, email: string): Promise<void> {
  if (!/\/login/.test(page.url())) {
    await signOut(page)
  }

  /*
   * Signing out performs its own full-page redirect to /login. Navigating
   * again while that is in flight aborts it, so the page is only fetched when
   * we are not already heading there.
   */
  if (!/\/login/.test(page.url())) {
    await page.goto('/login')
  }
  await page.waitForURL(/\/login/)
  await page.getByLabel('Work email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  // The calendar is the landing page, so its heading is the proof.
  await page.waitForURL(url => !/\/login/.test(url.pathname))
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
}

export const test = base
export { expect }
