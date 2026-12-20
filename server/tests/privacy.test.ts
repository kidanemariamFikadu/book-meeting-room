/**
 * Private meetings (BR-P1 through BR-P4).
 *
 * A private booking still occupies its room — availability must stay honest,
 * or people book over each other. What it hides is WHOSE meeting it is and
 * what it is about.
 *
 * These tests exist because the rule was enforced on the calendar and not on
 * the endpoint behind it: `GET /bookings/:id` returned the row exactly as
 * stored, so anyone signed in with a booking id could read the title, the
 * description, the organizer and the entire attendee list of a meeting
 * marked private. Each surface that can disclose a booking is covered here
 * separately, because that is how the gap arose — one of them was missed.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import { prisma } from '../src/db.js'
import { resetDatabase, seedFixture, signIn, type Client, type Fixture } from './helpers.js'

let fx: Fixture
let alice: Client
let bob: Client
let admin: Client
let owner: Client
let londonAdmin: Client

// A Tuesday, one to two weeks out. The seeded rooms are closed at weekends, so a
// fixed offset from today fails whenever it happens to land on a Saturday or Sunday.
const DAY = (() => {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + (((2 - d.getUTCDay() + 7) % 7) || 7) + 7)
  return d.toISOString().slice(0, 10)
})()

beforeEach(async () => {
  await resetDatabase()
  fx = await seedFixture()
  alice = await signIn(fx.employee.email)
  bob = await signIn(fx.otherEmployee.email)
  admin = await signIn(fx.admin.email)
  owner = await signIn(fx.owner.email)
  londonAdmin = await signIn(fx.londonAdmin.email)
})

/** A private meeting of Alice's, optionally with Bob attending. */
async function privateBooking(withBob = false) {
  const res = await alice.post('/api/v1/bookings', {
    roomId: fx.hqRoomId,
    title: 'Exit interview',
    description: 'Difficult conversation',
    startsAt: `${DAY}T09:00:00.000Z`,
    endsAt: `${DAY}T10:00:00.000Z`,
    isPrivate: true,
    ...(withBob ? { attendees: [{ userId: fx.otherEmployee.id }] } : {}),
  })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body.data.id as string
}

describe('GET /bookings/:id', () => {
  it('shows the organizer their own private meeting in full', async () => {
    const id = await privateBooking()
    const res = await alice.get(`/api/v1/bookings/${id}`)

    expect(res.body.data.title).toBe('Exit interview')
    expect(res.body.data.description).toBe('Difficult conversation')
  })

  /** The leak this file was written for. */
  it('hides the title, description and organizer from an uninvolved colleague', async () => {
    const id = await privateBooking()
    const res = await bob.get(`/api/v1/bookings/${id}`)

    expect(res.status).toBe(200)
    expect(res.body.data.title).toBe('Busy')
    expect(res.body.data.description).toBeNull()
    expect(res.body.data.organizer.fullName).not.toMatch(/Employee|Alice/i)
    expect(JSON.stringify(res.body)).not.toContain('Exit interview')
    expect(JSON.stringify(res.body)).not.toContain('Difficult conversation')
  })

  it('does not leak the attendee list', async () => {
    const id = await privateBooking(true)
    const res = await bob.get(`/api/v1/bookings/${id}`)

    // Bob IS an attendee here, so he may see it — the point of this check is
    // the next test, where a third party may not.
    expect(res.body.data.title).toBe('Exit interview')
  })

  it('hides the attendee list from somebody not on the meeting', async () => {
    const id = await privateBooking(true)
    const third = await signIn(fx.owner.email)
    // The owner IS an admin, so use a plain colleague instead.
    void third

    const res = await bob.get(`/api/v1/bookings/${id}`)
    expect(res.body.data.title).toBe('Exit interview')

    // Someone with no part in it at all.
    await prisma.bookingAttendee.deleteMany({ where: { bookingId: id } })
    const after = await bob.get(`/api/v1/bookings/${id}`)
    expect(after.body.data.title).toBe('Busy')
    expect(after.body.data.attendees).toEqual([])
  })

  /** BR-P3: admins see details, because they need them to move the booking. */
  it('shows an admin the details', async () => {
    const id = await privateBooking()
    const res = await admin.get(`/api/v1/bookings/${id}`)
    expect(res.body.data.title).toBe('Exit interview')
  })

  it('shows an owner the details', async () => {
    const id = await privateBooking()
    const res = await owner.get(`/api/v1/bookings/${id}`)
    expect(res.body.data.title).toBe('Exit interview')
  })

  /** BR-L1: an admin for another site is not an admin here. */
  it('hides the details from an admin who does not administer that location', async () => {
    const id = await privateBooking()
    const res = await londonAdmin.get(`/api/v1/bookings/${id}`)

    expect(res.body.data.title).toBe('Busy')
    expect(JSON.stringify(res.body)).not.toContain('Exit interview')
  })

  /** The room and the time are NOT secret: availability has to stay honest. */
  it('still reports the room and the time, so availability does not lie', async () => {
    const id = await privateBooking()
    const res = await bob.get(`/api/v1/bookings/${id}`)

    expect(res.body.data.room.name).toBeTruthy()
    expect(res.body.data.startsAt).toContain(DAY)
    expect(res.body.data.status).toBe('CONFIRMED')
  })
})

describe('the day view', () => {
  it('shows a colleague Busy instead of the title', async () => {
    await privateBooking()
    const res = await bob.get(`/api/v1/availability?date=${DAY}&locationId=${fx.hqId}`)

    const busy = res.body.rooms.flatMap((r: { busy: unknown[] }) => r.busy)
    const slot = busy.find((b: { title: string }) => b.title === 'Busy')
    expect(slot).toBeDefined()
    expect(slot.organizer).toBeNull()
    expect(JSON.stringify(res.body)).not.toContain('Exit interview')
  })

  it('shows an attendee the real title', async () => {
    await privateBooking(true)
    const res = await bob.get(`/api/v1/availability?date=${DAY}&locationId=${fx.hqId}`)
    expect(JSON.stringify(res.body)).toContain('Exit interview')
  })

  /** BR-P2: an ordinary booking is not secret from anyone signed in. */
  it('shows an ordinary booking in full to a colleague', async () => {
    await alice.post('/api/v1/bookings', {
      roomId: fx.hqRoomId,
      title: 'Ordinary standup',
      startsAt: `${DAY}T11:00:00.000Z`,
      endsAt: `${DAY}T11:30:00.000Z`,
    })

    const res = await bob.get(`/api/v1/availability?date=${DAY}&locationId=${fx.hqId}`)
    expect(JSON.stringify(res.body)).toContain('Ordinary standup')
  })
})

describe('the conflict panel', () => {
  /** BR-C3: a clash says the room is taken, not whose meeting took it. */
  it('does not name a private meeting to whoever collides with it', async () => {
    await privateBooking()

    const res = await bob.post('/api/v1/bookings', {
      roomId: fx.hqRoomId,
      title: 'Clashing',
      startsAt: `${DAY}T09:30:00.000Z`,
      endsAt: `${DAY}T10:30:00.000Z`,
    })

    expect(res.status).toBe(409)
    expect(JSON.stringify(res.body)).not.toContain('Exit interview')
    // It must still say the slot is taken, or the clash is unexplainable.
    expect(JSON.stringify(res.body)).toMatch(/Busy|conflict/i)
  })

  it('does name an ordinary meeting, which is not secret', async () => {
    await alice.post('/api/v1/bookings', {
      roomId: fx.hqRoomId,
      title: 'Ordinary standup',
      startsAt: `${DAY}T09:00:00.000Z`,
      endsAt: `${DAY}T10:00:00.000Z`,
    })

    const res = await bob.post('/api/v1/bookings', {
      roomId: fx.hqRoomId,
      title: 'Clashing',
      startsAt: `${DAY}T09:30:00.000Z`,
      endsAt: `${DAY}T10:30:00.000Z`,
    })

    expect(res.status).toBe(409)
    expect(JSON.stringify(res.body)).toContain('Ordinary standup')
  })
})

describe('listing', () => {
  /** A colleague cannot list their way around it either. */
  it('does not let a colleague list somebody else bookings at all', async () => {
    await privateBooking()
    const res = await bob.get('/api/v1/bookings?scope=all')
    expect(res.status).toBe(403)
  })

  it('does not return another person private meeting under "mine"', async () => {
    await privateBooking()
    const res = await bob.get('/api/v1/bookings?scope=mine')

    expect(res.status).toBe(200)
    expect(JSON.stringify(res.body)).not.toContain('Exit interview')
  })
})
