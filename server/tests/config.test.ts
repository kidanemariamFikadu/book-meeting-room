/**
 * Boot-time configuration guards.
 *
 * These exist so the server never runs half-configured. The failure they
 * prevent is not a crash but something worse: a process that starts cleanly
 * and silently does not do the thing it was configured to do.
 *
 * Specification: docs/09-configuration.md.
 */

import { describe, expect, it } from 'vitest'

import { schema } from '../src/config.js'

/** The minimum that passes, so each test varies one thing. */
const BASE = {
  APP_URL: 'https://rooms.example.com',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  SESSION_SECRET: 'a'.repeat(32),
}

function messagesFor(env: Record<string, string>): string {
  const result = schema.safeParse({ ...BASE, ...env })
  return result.success ? '' : result.error.issues.map(i => i.message).join('\n')
}

describe('configuration guards', () => {
  it('accepts a minimal valid environment', () => {
    expect(schema.safeParse(BASE).success).toBe(true)
  })

  /*
   * M4c was skipped, so the flag has nothing behind it. Booting on it would
   * sync nothing and say nothing, and the first report would be a user asking
   * why their calendar is empty.
   */
  it('refuses to start when calendar sync is enabled, because it is not implemented', () => {
    const messages = messagesFor({ CALENDAR_SYNC_ENABLED: 'true' })
    expect(messages).toMatch(/not implemented/i)
    expect(messages).toMatch(/M4c/)
  })

  it('still starts with calendar sync explicitly disabled', () => {
    expect(schema.safeParse({ ...BASE, CALENDAR_SYNC_ENABLED: 'false' }).success).toBe(true)
  })

  it('requires an SMTP host when the SMTP transport is chosen', () => {
    expect(messagesFor({ MAIL_TRANSPORT: 'smtp' })).toMatch(/SMTP_HOST is required/)
    expect(
      schema.safeParse({ ...BASE, MAIL_TRANSPORT: 'smtp', SMTP_HOST: 'localhost' }).success,
    ).toBe(true)
  })

  it('rejects a session secret short enough to be guessable', () => {
    expect(messagesFor({ SESSION_SECRET: 'short' })).toMatch(/32 characters/)
  })

  it('rejects an APP_URL that is not a URL, since every email link is built from it', () => {
    expect(messagesFor({ APP_URL: 'rooms.example.com' })).not.toBe('')
  })
})

/*
 * The guards that only apply in production.
 *
 * None of these were covered. They are the ones that matter most, because
 * they are the ones nobody exercises until the day of the deployment — and
 * each of them fails safe only if it actually fires.
 */
describe('production guards', () => {
  /** A production environment that passes, so each test varies one thing. */
  const PROD = {
    ...BASE,
    NODE_ENV: 'production',
    MAIL_TRANSPORT: 'smtp',
    SMTP_HOST: 'smtp.example.com',
    SESSION_SECRET: 'z9Qv'.repeat(10),
  }

  it('accepts a complete production environment', () => {
    const result = schema.safeParse(PROD)
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true)
  })

  /*
   * Rate limiting is the only thing standing between the login form and an
   * offline password list, and between the bulk invite and a mail provider
   * ban. It is disabled in the test suite, which is exactly why a production
   * build must refuse to honour the same switch.
   */
  it('refuses to start in production with rate limiting disabled', () => {
    expect(messagesFor({ ...PROD, RATE_LIMIT_DISABLED: 'true' })).toMatch(
      /Rate limiting cannot be disabled/i,
    )
  })

  it('refuses the console mailer, which would silently deliver nothing', () => {
    expect(messagesFor({ ...PROD, MAIL_TRANSPORT: 'console' })).toMatch(/console mailer/i)
  })

  it('refuses plaintext HTTP, which would put session cookies on the wire', () => {
    expect(messagesFor({ ...PROD, APP_URL: 'http://rooms.example.com' })).toMatch(/HTTPS/i)
  })

  /* A production build on loopback is how the e2e suite exercises the real
     static-serving path, and is not a deployment. */
  it('allows plaintext on loopback, which is not a deployment', () => {
    expect(schema.safeParse({ ...PROD, APP_URL: 'http://localhost:3000' }).success).toBe(true)
  })

  it('refuses a placeholder session secret, however long', () => {
    expect(messagesFor({ ...PROD, SESSION_SECRET: 'change-me-change-me-change-me-change-me' })).toMatch(
      /placeholder/i,
    )
  })

  it('does not apply any of these outside production', () => {
    const result = schema.safeParse({
      ...BASE,
      NODE_ENV: 'development',
      RATE_LIMIT_DISABLED: 'true',
      MAIL_TRANSPORT: 'console',
      APP_URL: 'http://localhost:5173',
    })
    expect(result.success).toBe(true)
  })
})
