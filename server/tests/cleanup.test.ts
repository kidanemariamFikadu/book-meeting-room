/**
 * Retention and housekeeping.
 *
 * Deletion is the one operation with no undo, so these tests are written as
 * much to pin what must SURVIVE a pass as what must go. A retention sweep
 * that quietly takes a month too much is worse than one that never runs.
 *
 * Specification: docs/08-security.md sections 8 and 9.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import { prisma } from '../src/db.js'
import { processCleanup } from '../src/workers/CleanupWorker.js'
import { resetDatabase, seedFixture, type Fixture } from './helpers.js'

const NOW = new Date('2026-06-15T12:00:00Z')

function monthsBefore(months: number): Date {
  const d = new Date(NOW)
  d.setUTCMonth(d.getUTCMonth() - months)
  return d
}

function daysBefore(days: number): Date {
  return new Date(NOW.getTime() - days * 86_400_000)
}

let fx: Fixture

beforeEach(async () => {
  await resetDatabase()
  fx = await seedFixture()
})

/** A booking that finished `months` ago. */
async function oldBooking(months: number, title: string): Promise<string> {
  const endsAt = monthsBefore(months)
  const startsAt = new Date(endsAt.getTime() - 3_600_000)

  const booking = await prisma.booking.create({
    data: {
      organizationId: fx.orgId,
      roomId: fx.hqRoomId,
      organizerId: fx.employee.id,
      createdById: fx.employee.id,
      title,
      startsAt,
      endsAt,
      status: 'CONFIRMED',
      icsUid: `${title}-${Date.now()}@book-meeting-room`,
    },
  })
  return booking.id
}

describe('retention', () => {
  it('deletes a booking that finished beyond the retention boundary', async () => {
    const old = await oldBooking(30, 'Ancient standup')

    const result = await processCleanup(NOW)

    expect(result.bookings).toBe(1)
    expect(await prisma.booking.findUnique({ where: { id: old } })).toBeNull()
  })

  it('keeps a booking inside the boundary', async () => {
    const recent = await oldBooking(23, 'Last year review')

    await processCleanup(NOW)

    expect(await prisma.booking.findUnique({ where: { id: recent } })).not.toBeNull()
  })

  /*
   * The point of the boundary. External addresses are third-party personal
   * data held only because a meeting needed them.
   */
  it('removes the external attendee addresses attached to an expired booking', async () => {
    const old = await oldBooking(30, 'Vendor review')
    await prisma.bookingAttendee.create({
      data: { bookingId: old, email: 'someone@partner.example', displayName: 'A Partner' },
    })

    await processCleanup(NOW)

    expect(await prisma.bookingAttendee.count({ where: { bookingId: old } })).toBe(0)
  })

  /*
   * The outbox payload carries the meeting title and the organizer's name.
   * Deleting the booking and leaving that behind would defeat the deletion.
   */
  it('removes email rows for an expired booking whatever their age', async () => {
    const old = await oldBooking(30, 'Confidential one-to-one')
    await prisma.emailOutbox.create({
      data: {
        organizationId: fx.orgId,
        bookingId: old,
        template: 'booking_confirmed',
        toEmail: 'someone@example.com',
        subject: 'Confirmed: Confidential one-to-one',
        payload: { title: 'Confidential one-to-one' },
        status: 'SENT',
        sentAt: monthsBefore(30),
        createdAt: monthsBefore(30),
      },
    })

    await processCleanup(NOW)

    expect(await prisma.emailOutbox.count({ where: { bookingId: old } })).toBe(0)
  })

  /*
   * Selected by when the meeting ENDED, not when it was created. A series
   * booked two years ahead must not be deleted before it happens.
   */
  it('does not delete a future booking created long ago', async () => {
    const future = await prisma.booking.create({
      data: {
        organizationId: fx.orgId,
        roomId: fx.hqRoomId,
        organizerId: fx.employee.id,
        createdById: fx.employee.id,
        title: 'Planned far ahead',
        startsAt: new Date('2026-12-01T09:00:00Z'),
        endsAt: new Date('2026-12-01T10:00:00Z'),
        status: 'CONFIRMED',
        icsUid: 'future@book-meeting-room',
        createdAt: monthsBefore(30),
      },
    })

    await processCleanup(NOW)

    expect(await prisma.booking.findUnique({ where: { id: future.id } })).not.toBeNull()
  })

  it('honours a retention setting of zero as "keep everything"', async () => {
    const old = await oldBooking(60, 'Five years ago')
    await prisma.orgSettings.update({
      where: { organizationId: fx.orgId },
      data: { bookingRetentionMonths: 0 },
    })

    const result = await processCleanup(NOW)

    expect(result.bookings).toBe(0)
    expect(await prisma.booking.findUnique({ where: { id: old } })).not.toBeNull()
  })

  it('respects a shortened retention window', async () => {
    const old = await oldBooking(4, 'Four months ago')
    await prisma.orgSettings.update({
      where: { organizationId: fx.orgId },
      data: { bookingRetentionMonths: 3 },
    })

    await processCleanup(NOW)

    expect(await prisma.booking.findUnique({ where: { id: old } })).toBeNull()
  })

  /*
   * The audit log outlives the data it describes: it is the record of who did
   * what, and it holds no meeting content.
   */
  it('leaves the audit log alone', async () => {
    await prisma.auditEvent.create({
      data: {
        organizationId: fx.orgId,
        actorId: fx.owner.id,
        actorLabel: 'Owner',
        eventType: 'BOOKING_CANCELLED',
        entityType: 'booking',
        entityId: 'long-gone',
        actorSource: 'USER',
        createdAt: monthsBefore(48),
      },
    })

    await processCleanup(NOW)

    expect(await prisma.auditEvent.count({ where: { organizationId: fx.orgId } })).toBe(1)
  })
})

describe('orphaned series', () => {
  /** A series row with no occurrences left, in the given state. */
  async function emptySeries(status: 'ACTIVE' | 'ENDED' | 'CANCELLED'): Promise<string> {
    const series = await prisma.bookingSeries.create({
      data: {
        organizationId: fx.orgId,
        roomId: fx.hqRoomId,
        organizerId: fx.employee.id,
        title: 'Weekly sync',
        rrule: 'FREQ=WEEKLY;BYDAY=TU',
        dtstartLocal: '2023-01-03T09:00',
        durationMinutes: 60,
        timezone: 'Africa/Addis_Ababa',
        horizonUntil: monthsBefore(24),
        status,
      },
    })
    return series.id
  }

  /*
   * The series row holds the title and the rule, so it is meeting content
   * outliving the meetings it describes.
   */
  it('deletes an ended series once its last occurrence has aged out', async () => {
    const id = await emptySeries('ENDED')

    const result = await processCleanup(NOW)

    expect(result.series).toBe(1)
    expect(await prisma.bookingSeries.findUnique({ where: { id } })).toBeNull()
  })

  /*
   * An active series is legitimately empty between horizon rolls — it has not
   * materialized its next occurrences yet. Sweeping it would delete a live
   * recurring meeting.
   */
  it('never deletes an active series, even with no occurrences right now', async () => {
    const id = await emptySeries('ACTIVE')

    const result = await processCleanup(NOW)

    expect(result.series).toBe(0)
    expect(await prisma.bookingSeries.findUnique({ where: { id } })).not.toBeNull()
  })

  it('keeps an ended series that still has an occurrence inside retention', async () => {
    const id = await emptySeries('ENDED')
    await prisma.booking.create({
      data: {
        organizationId: fx.orgId,
        roomId: fx.hqRoomId,
        organizerId: fx.employee.id,
        createdById: fx.employee.id,
        seriesId: id,
        title: 'Weekly sync',
        startsAt: monthsBefore(2),
        endsAt: new Date(monthsBefore(2).getTime() + 3_600_000),
        status: 'CONFIRMED',
        icsUid: 'kept-occurrence@book-meeting-room',
      },
    })

    await processCleanup(NOW)

    expect(await prisma.bookingSeries.findUnique({ where: { id } })).not.toBeNull()
  })
})

describe('housekeeping', () => {
  it('deletes expired sessions and keeps live ones', async () => {
    await prisma.session.createMany({
      data: [
        { id: 'dead', userId: fx.employee.id, data: {}, expiresAt: daysBefore(1) },
        {
          id: 'alive',
          userId: fx.employee.id,
          data: {},
          expiresAt: new Date(NOW.getTime() + 86_400_000),
        },
      ],
    })

    const result = await processCleanup(NOW)

    expect(result.sessions).toBe(1)
    expect(await prisma.session.findUnique({ where: { id: 'alive' } })).not.toBeNull()
  })

  it('deletes expired reset tokens', async () => {
    await prisma.authToken.create({
      data: {
        userId: fx.employee.id,
        purpose: 'PASSWORD_RESET',
        tokenHash: 'expired-hash',
        expiresAt: daysBefore(2),
      },
    })

    const result = await processCleanup(NOW)

    expect(result.authTokens).toBe(1)
  })

  /*
   * Someone who follows a reset link twice should be told it is used, not
   * shown "no such token", which reads like a fault in the system.
   */
  it('keeps a recently consumed token, so a second click explains itself', async () => {
    await prisma.authToken.create({
      data: {
        userId: fx.employee.id,
        purpose: 'PASSWORD_RESET',
        tokenHash: 'just-used',
        expiresAt: new Date(NOW.getTime() + 86_400_000),
        consumedAt: daysBefore(1),
      },
    })

    await processCleanup(NOW)

    expect(await prisma.authToken.count({ where: { tokenHash: 'just-used' } })).toBe(1)
  })

  it('deletes delivered email older than thirty days', async () => {
    await prisma.emailOutbox.create({
      data: {
        organizationId: fx.orgId,
        template: 'booking_confirmed',
        toEmail: 'old@example.com',
        subject: 'Old',
        payload: {},
        status: 'SENT',
        sentAt: daysBefore(40),
        createdAt: daysBefore(40),
      },
    })

    const result = await processCleanup(NOW)

    expect(result.emails).toBe(1)
  })

  /*
   * A QUEUED row is work not yet done and a SENDING row may be in flight in
   * another process. Deleting either loses a message rather than tidying one.
   */
  it('never deletes unsent email, however old', async () => {
    await prisma.emailOutbox.createMany({
      data: [
        {
          organizationId: fx.orgId,
          template: 'booking_reminder',
          toEmail: 'pending@example.com',
          subject: 'Still queued',
          payload: {},
          status: 'QUEUED',
          createdAt: daysBefore(400),
        },
        {
          organizationId: fx.orgId,
          template: 'booking_reminder',
          toEmail: 'inflight@example.com',
          subject: 'In flight',
          payload: {},
          status: 'SENDING',
          createdAt: daysBefore(400),
        },
      ],
    })

    const result = await processCleanup(NOW)

    expect(result.emails).toBe(0)
    expect(await prisma.emailOutbox.count({ where: { status: 'QUEUED' } })).toBe(1)
    expect(await prisma.emailOutbox.count({ where: { status: 'SENDING' } })).toBe(1)
  })

  it('is safe to run twice', async () => {
    await oldBooking(30, 'Ancient')
    await processCleanup(NOW)

    const second = await processCleanup(NOW)

    expect(second.bookings).toBe(0)
  })
})
