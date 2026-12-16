/**
 * Room closures (BR-R6).
 *
 * A closure takes a room out of service: maintenance, a private event, a
 * burst pipe. It is not a booking — nobody organizes it, nobody is invited,
 * and it carries a reason instead of a title.
 *
 * The booking engine already refused to overlap one and the calendar already
 * drew them; what was missing until now was any way for an admin to create
 * one, so the feature was reachable only through the database.
 *
 * Specification: docs/04-business-rules.md, docs/05-api-spec.md section 3.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import { prisma } from '../src/db.js'
import { resetDatabase, seedFixture, signIn, type Fixture } from './helpers.js'


let fx: Fixture

beforeEach(async () => {
  await resetDatabase()
  fx = await seedFixture()
})

/** A window on a far-future weekday, so nothing collides with other tests. */
function window(offsetDays = 30, startHour = 9, endHour = 11) {
  const day = new Date()
  day.setUTCDate(day.getUTCDate() + offsetDays)
  const date = day.toISOString().slice(0, 10)
  return {
    startsAt: `${date}T${String(startHour).padStart(2, '0')}:00:00.000Z`,
    endsAt: `${date}T${String(endHour).padStart(2, '0')}:00:00.000Z`,
  }
}

describe('creating a closure', () => {
  it('an admin closes a room and the reason is recorded', async () => {
    const admin = await signIn(fx.admin.email)

    const res = await admin.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, {
      ...window(),
      reason: 'Air conditioning repair',
    })

    expect(res.status).toBe(201)
    expect(res.body.data.reason).toBe('Air conditioning repair')

    const stored = await prisma.roomClosure.findMany({ where: { roomId: fx.hqRoomId } })
    expect(stored).toHaveLength(1)
    expect(stored[0]!.createdById).toBe(fx.admin.id)
  })

  /*
   * The reason is the whole point. "This room is unavailable" turns into a
   * question for the office admin; "Air conditioning repair" answers it.
   */
  it('refuses a closure with no usable reason', async () => {
    const admin = await signIn(fx.admin.email)

    const res = await admin.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, {
      ...window(),
      reason: 'x',
    })

    expect(res.status).toBe(422)
  })

  it('refuses a closure that ends before it starts', async () => {
    const admin = await signIn(fx.admin.email)
    const w = window()

    const res = await admin.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, {
      startsAt: w.endsAt,
      endsAt: w.startsAt,
      reason: 'Backwards in time',
    })

    expect(res.status).toBe(422)
  })

  it('T-50: an employee cannot close a room', async () => {
    const employee = await signIn(fx.employee.email)

    const res = await employee.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, {
      ...window(),
      reason: 'Not mine to close',
    })

    expect(res.status).toBe(403)
  })

  /** BR-L1: a scoped admin administers only their own locations. */
  it('BR-L1: a London-scoped admin cannot close an Addis room', async () => {
    const london = await signIn(fx.londonAdmin.email)

    const res = await london.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, {
      ...window(),
      reason: 'Out of scope',
    })

    expect(res.status).toBe(403)
  })

  it('the same admin can close a room at their own location', async () => {
    const london = await signIn(fx.londonAdmin.email)

    const res = await london.post(`/api/v1/rooms/${fx.londonRoomId}/closures`, {
      ...window(),
      reason: 'Fire alarm testing',
    })

    expect(res.status).toBe(201)
  })

  /*
   * Two overlapping closures are not wrong so much as meaningless, and the
   * database decides it without a race (room_closures_no_overlap).
   */
  it('refuses a closure overlapping an existing one', async () => {
    const admin = await signIn(fx.admin.email)
    const w = window()

    expect((await admin.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, { ...w, reason: 'First closure' })).status).toBe(201)

    const second = await admin.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, {
      ...w,
      reason: 'Overlapping closure',
    })

    expect(second.status).toBe(409)
    expect(second.body.error.message).toMatch(/overlapping/i)
  })

  /*
   * Closing a room over somebody's meeting is a decision for a person. A
   * closure that silently cancelled meetings would be a very unwelcome
   * surprise — the same reasoning as BR-R4 for deactivation.
   */
  it('refuses to close over an existing booking, and says how many', async () => {
    const admin = await signIn(fx.admin.email)
    const w = window()

    await prisma.booking.create({
      data: {
        organizationId: fx.orgId,
        roomId: fx.hqRoomId,
        organizerId: fx.employee.id,
        createdById: fx.employee.id,
        title: 'Already booked',
        startsAt: new Date(w.startsAt),
        endsAt: new Date(w.endsAt),
        status: 'CONFIRMED',
        icsUid: 'closure-clash@book-meeting-room',
      },
    })

    const res = await admin.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, {
      ...w,
      reason: 'Too late',
    })

    expect(res.status).toBe(409)
    expect(res.body.error.message).toMatch(/1 booking/)
  })
})

describe('a closure blocks booking', () => {
  it('E-07: refuses a booking inside the closure, quoting the reason', async () => {
    const admin = await signIn(fx.admin.email)
    const w = window()

    await admin.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, {
      ...w,
      reason: 'Air conditioning repair',
    })

    const employee = await signIn(fx.employee.email)
    const res = await employee.post('/api/v1/bookings', {
      roomId: fx.hqRoomId,
      title: 'Hopeful meeting',
      startsAt: w.startsAt,
      endsAt: w.endsAt,
    })

    expect(res.status).toBe(409)
    // The reason travels to whoever hits it, so they do not have to ask.
    expect(res.body.error.message).toMatch(/Air conditioning repair/)
  })

  it('leaves a booking outside the closure alone', async () => {
    const admin = await signIn(fx.admin.email)
    const w = window(30, 9, 11)

    await admin.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, { ...w, reason: 'Repair' })

    const employee = await signIn(fx.employee.email)
    const after = window(30, 11, 12)
    const res = await employee.post('/api/v1/bookings', {
      roomId: fx.hqRoomId,
      title: 'Just after the closure',
      startsAt: after.startsAt,
      endsAt: after.endsAt,
    })

    // Half-open intervals, as everywhere else (BR-T2): a closure ending at
    // 11:00 does not occupy 11:00.
    expect(res.status).toBe(201)
  })
})

describe('removing a closure', () => {
  it('removing it makes the room bookable again', async () => {
    const admin = await signIn(fx.admin.email)
    const w = window()

    const created = await admin.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, {
      ...w,
      reason: 'Temporary',
    })
    const closureId = created.body.data.id

    const removed = await admin.del(`/api/v1/rooms/${fx.hqRoomId}/closures/${closureId}`)
    expect(removed.status).toBe(200)

    const employee = await signIn(fx.employee.email)
    const res = await employee.post('/api/v1/bookings', {
      roomId: fx.hqRoomId,
      title: 'Now possible',
      startsAt: w.startsAt,
      endsAt: w.endsAt,
    })

    expect(res.status).toBe(201)
  })

  it('an employee cannot remove a closure', async () => {
    const admin = await signIn(fx.admin.email)
    const created = await admin.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, {
      ...window(),
      reason: 'Admin only',
    })

    const employee = await signIn(fx.employee.email)
    const res = await employee.del(
      `/api/v1/rooms/${fx.hqRoomId}/closures/${created.body.data.id}`,
    )

    expect(res.status).toBe(403)
  })

  it('returns 404 for a closure that is not there', async () => {
    const admin = await signIn(fx.admin.email)
    const res = await admin.del(
      `/api/v1/rooms/${fx.hqRoomId}/closures/11111111-1111-1111-1111-111111111111`,
    )
    expect(res.status).toBe(404)
  })
})

describe('listing closures', () => {
  it('any authenticated user can read them, since the grid shows them anyway', async () => {
    const admin = await signIn(fx.admin.email)
    await admin.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, {
      ...window(),
      reason: 'Visible to all',
    })

    const employee = await signIn(fx.employee.email)
    const res = await employee.get(`/api/v1/rooms/${fx.hqRoomId}/closures`)

    expect(res.status).toBe(200)
    expect(res.body.data).toHaveLength(1)
    expect(res.body.data[0].reason).toBe('Visible to all')
  })
})

describe('the audit trail', () => {
  it('records who closed the room and why', async () => {
    const admin = await signIn(fx.admin.email)
    await admin.post(`/api/v1/rooms/${fx.hqRoomId}/closures`, {
      ...window(),
      reason: 'Air conditioning repair',
    })

    const event = await prisma.auditEvent.findFirst({
      where: { eventType: 'CLOSURE_CREATED', entityId: fx.hqRoomId },
    })

    expect(event).not.toBeNull()
    expect(event!.actorId).toBe(fx.admin.id)
    expect(event!.reason).toBe('Air conditioning repair')
  })
})
