/**
 * Server-side sessions, stored in PostgreSQL via Prisma.
 *
 * Sessions are server-side rather than JWTs so that they can be revoked
 * immediately — on password change, role change or deactivation. A JWT cannot
 * be withdrawn before it expires, which makes offboarding unenforceable.
 *
 * Specification: docs/08-security.md section 2.
 */

import { randomBytes } from 'node:crypto'
import session, { Store, type SessionData } from 'express-session'
import type { RequestHandler } from 'express'

import { config } from '../config.js'
import { prisma } from '../db.js'
import { logger } from './requestContext.js'

declare module 'express-session' {
  interface SessionData {
    userId?: string
    csrfSecret?: string
    /** Where the user was heading before being bounced to login. */
    returnTo?: string
  }
}

/**
 * A Prisma-backed store. `connect-pg-simple` would also work, but it manages
 * its own table and pool; reusing Prisma keeps one connection pool and one
 * migration history.
 */
class PrismaSessionStore extends Store {
  override get(
    sid: string,
    callback: (err?: unknown, session?: SessionData | null) => void,
  ): void {
    prisma.session
      .findUnique({ where: { id: sid } })
      .then(row => {
        if (!row) return callback(null, null)
        // Expired rows may still be present until the nightly sweep runs, so
        // expiry is enforced on read as well.
        if (row.expiresAt.getTime() <= Date.now()) {
          return void prisma.session
            .delete({ where: { id: sid } })
            .catch(() => undefined)
            .then(() => callback(null, null))
        }
        callback(null, row.data as unknown as SessionData)
      })
      .catch(err => callback(err))
  }

  override set(sid: string, sess: SessionData, callback?: (err?: unknown) => void): void {
    /*
     * An anonymous session is not persisted at all.
     *
     * `userId` is a required foreign key, so writing a placeholder made every
     * pre-login request log a constraint violation — an error that was not an
     * error, filling the log and masking real ones. Nothing is lost by
     * skipping it: there is no state worth keeping until someone authenticates,
     * and the CSRF secret is reissued on login anyway.
     */
    if (!sess.userId) {
      callback?.()
      return
    }

    const expiresAt = sess.cookie?.expires
      ? new Date(sess.cookie.expires)
      : new Date(Date.now() + IDLE_TIMEOUT_MS)

    const data = sess as unknown as object
    prisma.session
      .upsert({
        where: { id: sid },
        create: { id: sid, userId: sess.userId, data, expiresAt },
        update: { data, expiresAt, userId: sess.userId },
      })
      .then(() => callback?.())
      .catch(err => callback?.(err))
  }

  override destroy(sid: string, callback?: (err?: unknown) => void): void {
    // deleteMany rather than delete: signing out a session that was never
    // persisted is a normal outcome, not a failure to report.
    prisma.session
      .deleteMany({ where: { id: sid } })
      .then(() => callback?.())
      .catch(err => callback?.(err))
  }

  override touch(sid: string, sess: SessionData, callback?: () => void): void {
    const expiresAt = sess.cookie?.expires
      ? new Date(sess.cookie.expires)
      : new Date(Date.now() + IDLE_TIMEOUT_MS)
    prisma.session
      .update({ where: { id: sid }, data: { expiresAt } })
      .then(() => callback?.())
      .catch(() => callback?.())
  }
}

/** 12 hours of inactivity, 30 days absolute (docs/08-security.md section 2). */
const IDLE_TIMEOUT_MS = 12 * 60 * 60 * 1000
export const ABSOLUTE_TIMEOUT_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Whether the cookie may be marked Secure.
 *
 * Tied to the scheme actually being served, not to NODE_ENV. A browser
 * silently DISCARDS a Secure cookie delivered over http, and the `__Host-`
 * prefix additionally requires it — so a production build served over
 * plaintext would appear to accept a login and then behave as though nobody
 * had signed in, with no error anywhere. Deriving it from APP_URL makes the
 * flag describe reality.
 *
 * In a real deployment APP_URL is https, so this is Secure as intended; the
 * only case it relaxes is a loopback test of the production build, which the
 * config guard already permits.
 */
const servesOverHttps = config.APP_URL.startsWith('https://')

export const sessionMiddleware: RequestHandler = session({
  // The __Host- prefix is only valid alongside Secure.
  name: servesOverHttps ? '__Host-rb.sid' : 'rb.sid',
  secret: config.SESSION_SECRET,
  store: new PrismaSessionStore(),
  resave: false,
  saveUninitialized: false,
  rolling: true, // each request extends the idle window
  // 256 bits of entropy from the OS CSPRNG. The cookie carries only this
  // opaque identifier; no user data is ever placed in it.
  genid: () => randomBytes(32).toString('base64url'),
  proxy: config.TRUST_PROXY > 0,
  cookie: {
    httpOnly: true,
    // Lax rather than Strict: Strict would drop the cookie when a user arrives
    // from an emailed link, which is exactly how invitations are opened.
    sameSite: 'lax',
    secure: servesOverHttps,
    maxAge: IDLE_TIMEOUT_MS,
    path: '/',
  },
})

/** Removes expired sessions. Called by the nightly cleanup worker in M5. */
export async function sweepExpiredSessions(): Promise<number> {
  const { count } = await prisma.session.deleteMany({
    where: { expiresAt: { lte: new Date() } },
  })
  if (count > 0) logger.debug({ count }, 'Swept expired sessions')
  return count
}

/**
 * Destroys every session belonging to a user.
 *
 * Called on password change, password reset, role change and deactivation.
 * This is the mechanism that makes "revoke access now" actually mean now
 * (BR-U4, T-95, T-96).
 */
export async function destroyUserSessions(userId: string, exceptSid?: string): Promise<number> {
  const { count } = await prisma.session.deleteMany({
    where: { userId, ...(exceptSid ? { id: { not: exceptSid } } : {}) },
  })
  return count
}
