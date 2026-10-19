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
