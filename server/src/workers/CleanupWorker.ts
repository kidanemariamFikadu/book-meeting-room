/**
 * Retention and housekeeping.
 *
 * Two separate jobs live here, and the distinction matters.
 *
 * **Housekeeping** removes rows that are merely spent — expired sessions,
 * consumed password-reset tokens, delivered email. Nobody would miss them and
 * nothing references them; they are deleted on a fixed schedule.
 *
 * **Retention** deletes old bookings, and with them the external attendee
 * addresses attached to those bookings. That is third-party personal data we
 * hold only because a meeting needed it (docs/08-security.md section 9), so
 * keeping it forever is a liability rather than a courtesy. The boundary is
 * `bookingRetentionMonths`, which each organization sets (D8, default 24).
 *
 * The audit log is deliberately NOT swept. It is the record of who did what,
 * it holds no meeting content, and it is explicitly kept far longer than the
 * data it describes (docs/08-security.md section 8).
 *
 * Specification: docs/08-security.md sections 8 and 9, docs/03-data-model.md.
 */

import { prisma } from '../db.js'
import { logger } from '../middleware/requestContext.js'

export interface CleanupResult {
  sessions: number
  authTokens: number
  emails: number
  bookings: number
  series: number
  organizations: number
}

/**
 * How long a delivered or abandoned email row is kept.
 *
 * It is a delivery log, not a record of record: the booking itself carries
 * what happened. Thirty days matches the log retention in
 * docs/08-security.md section 8 and is long enough to answer "did they ever
 * get told?" about anything still worth asking.
 */
const EMAIL_RETENTION_DAYS = 30

/**
 * A spent token is kept briefly rather than deleted at once.
 *
 * Someone who follows a reset link twice should be told the link is used, not
 * shown "no such token", which reads like a system fault.
 */
const CONSUMED_TOKEN_GRACE_DAYS = 7

/** Deleted per pass, so one neglected installation cannot lock the table. */
const BOOKING_BATCH = 500

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 86_400_000)
}

function monthsBefore(now: Date, months: number): Date {
  const cutoff = new Date(now)
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months)
  return cutoff
}

export async function processCleanup(now = new Date()): Promise<CleanupResult> {
  const result: CleanupResult = {
    sessions: 0,
    authTokens: 0,
    emails: 0,
    bookings: 0,
    series: 0,
    organizations: 0,
  }

  // An expired session is unusable, so this frees space and nothing else.
  result.sessions = (
    await prisma.session.deleteMany({ where: { expiresAt: { lt: now } } })
  ).count

  result.authTokens = (
    await prisma.authToken.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: now } },
          { consumedAt: { lt: daysAgo(now, CONSUMED_TOKEN_GRACE_DAYS) } },
        ],
      },
    })
  ).count

  /*
   * Only terminal email rows. A QUEUED row is work not yet done, and a
   * SENDING row may be in flight in another process — deleting either would
   * lose a message rather than tidy one away.
   */
  result.emails = (
    await prisma.emailOutbox.deleteMany({
      where: {
        status: { in: ['SENT', 'FAILED', 'CANCELLED'] },
        createdAt: { lt: daysAgo(now, EMAIL_RETENTION_DAYS) },
      },
    })
  ).count

  // Retention is per organization, because the setting is.
  const organizations = await prisma.orgSettings.findMany({
    select: { organizationId: true, bookingRetentionMonths: true },
  })

  for (const org of organizations) {
    // Zero or less disables retention: an organization that must keep
    // everything should be able to say so without editing code.
    if (org.bookingRetentionMonths <= 0) continue

    const cutoff = monthsBefore(now, org.bookingRetentionMonths)

    /*
     * Selected by `endsAt`, not `startsAt` or `createdAt`. The question
     * retention answers is "how long after a meeting finished do we keep it",
     * and a long or rescheduled meeting should not age out early.
     */
    const doomed = await prisma.booking.findMany({
      where: { organizationId: org.organizationId, endsAt: { lt: cutoff } },
      select: { id: true },
      take: BOOKING_BATCH,
    })
    if (doomed.length === 0) continue

    const ids = doomed.map(b => b.id)

    await prisma.$transaction(async tx => {
      /*
       * Attendees go first and explicitly, rather than by cascade. These are
       * the external addresses the retention boundary exists to remove, so
       * they are deleted where it can be read and tested, not left to a
       * schema default that a later migration might quietly change.
       */
      await tx.bookingAttendee.deleteMany({ where: { bookingId: { in: ids } } })

      /*
       * Email rows referencing these bookings are cleared regardless of age.
       * The payload holds the meeting title and the organizer's name, so
       * leaving it would defeat the deletion it accompanies.
       */
      await tx.emailOutbox.deleteMany({ where: { bookingId: { in: ids } } })

      await tx.booking.deleteMany({ where: { id: { in: ids } } })
    })

    result.bookings += ids.length
    result.organizations++
  }

  /*
   * A series whose every occurrence has now aged out.
   *
   * The series row holds the title and the rule, so it is meeting content
   * outliving the meetings it describes. Guarded on ENDED rather than
   * ACTIVE: an active series is still materializing future occurrences and
   * will be legitimately empty between horizon rolls.
   */
  result.series = (
    await prisma.bookingSeries.deleteMany({
      where: { status: { not: 'ACTIVE' }, bookings: { none: {} } },
    })
  ).count

  if (Object.values(result).some(n => n > 0)) {
    logger.info(result, 'Cleanup pass complete')
  }
  return result
}

let timer: NodeJS.Timeout | null = null
let running = false

/**
 * Hourly.
 *
 * Nothing here is urgent — a retention boundary measured in months does not
 * care about the hour — and an hourly pass keeps each batch small enough to
 * stay out of the way of real traffic.
 */
const INTERVAL_MS = 3_600_000

export function startCleanupWorker(): void {
  if (timer) return

  const tick = async () => {
    if (running) return
    running = true
    try {
      await processCleanup()
    } catch (err) {
      // Logged and swallowed: housekeeping failing is not a reason to take
      // the booking system down with it.
      logger.error({ err }, 'Cleanup pass failed')
    } finally {
      running = false
    }
  }

  timer = setInterval(() => void tick(), INTERVAL_MS)
  timer.unref()
  logger.info('Cleanup worker started')
}

export function stopCleanupWorker(): void {
  if (timer) clearInterval(timer)
  timer = null
}
