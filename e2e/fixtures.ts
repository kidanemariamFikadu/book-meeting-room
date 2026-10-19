/**
 * End-to-end fixtures.
 *
 * Each spec file starts from a freshly seeded database, so a failure is never
 * a leftover from an earlier test.
 */

import { execSync } from 'node:child_process'

import { test as base, expect, type Page } from '@playwright/test'

export const DATABASE_URL =
  'postgresql://roombook:roombook_dev@localhost:5432/roombook_e2e?schema=public&connection_limit=20&pool_timeout=20'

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
 * Signs in through the real form.
 *
 * Deliberately not a shortcut that injects a session cookie: the login screen
 * is one of the things these tests exist to verify.
 */
export async function signIn(page: Page, email: string): Promise<void> {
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
  await expect(page.getByRole('button', { name: /Find a room/i }).first()).toBeVisible()
}

export const test = base
export { expect }
