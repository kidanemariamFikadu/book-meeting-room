import { describe, expect, it } from 'vitest'

import { earliestFreeSlot, nextFreeSlot } from '../src/components/calendar/freeSlot.js'

const at = (hhmm: string) => `2026-06-10T${hhmm}:00Z`
const t = (hhmm: string) => Date.parse(at(hhmm))
const room = (busy: Array<[string, string]> = [], closures: Array<[string, string]> = []) => ({
  bookableWindows: [{ startsAt: at('08:00'), endsAt: at('18:00') }],
  busy: busy.map(([a, b], i) => ({ bookingId: String(i), startsAt: at(a), endsAt: at(b) })) as never,
  closures: closures.map(([a, b], i) => ({ id: String(i), startsAt: at(a), endsAt: at(b), reason: 'x' })),
})

describe('nextFreeSlot', () => {
  it('starts at the next quarter hour, for an hour', () => {
    const s = nextFreeSlot(room(), t('10:07'))!
    expect(s.start.toISOString()).toBe('2026-06-10T10:15:00.000Z')
    expect(s.end.toISOString()).toBe('2026-06-10T11:15:00.000Z')
  })

  it('starts at the window opening when asked about earlier', () => {
    expect(nextFreeSlot(room(), t('05:00'))!.start.toISOString()).toBe('2026-06-10T08:00:00.000Z')
  })

  it('steps over a booking, with half-open edges', () => {
    // Busy 10:00-11:00: an hour from 09:15 would overlap; 11:00 is the first clear start.
    const s = nextFreeSlot(room([['10:00', '11:00']]), t('09:15'))!
    expect(s.start.toISOString()).toBe('2026-06-10T11:00:00.000Z')
  })

  it('steps over a closure', () => {
    const s = nextFreeSlot(room([], [['08:00', '12:00']]), t('08:00'))!
    expect(s.start.toISOString()).toBe('2026-06-10T12:00:00.000Z')
  })

  it('falls back to half an hour when no hour is left', () => {
    const s = nextFreeSlot(room([['08:00', '17:30']]), t('08:00'))!
    expect(s.start.toISOString()).toBe('2026-06-10T17:30:00.000Z')
    expect(s.end.toISOString()).toBe('2026-06-10T18:00:00.000Z')
  })

  it('is null when nothing is left', () => {
    expect(nextFreeSlot(room([['08:00', '18:00']]), t('08:00'))).toBeNull()
    expect(nextFreeSlot(room(), t('18:00'))).toBeNull()
  })
})

describe('earliestFreeSlot', () => {
  it('takes the room that is free soonest, the first on a tie', () => {
    const a = { roomId: 'a', ...room([['08:00', '10:00']]) }
    const b = { roomId: 'b', ...room() }
    const c = { roomId: 'c', ...room() }
    expect(earliestFreeSlot([a, b, c], t('08:00'))!.room.roomId).toBe('b')
  })

  it('is null when no room has time', () => {
    expect(earliestFreeSlot([{ roomId: 'a', ...room([['08:00', '18:00']]) }], t('08:00'))).toBeNull()
  })
})

import { defaultEnd } from '../src/components/calendar/freeSlot.js'

describe('defaultEnd', () => {
  const start = new Date(at('10:00'))
  it('is an hour on an open day', () => {
    expect(defaultEnd(room(), start).toISOString()).toBe('2026-06-10T11:00:00.000Z')
  })
  it('stops at the next booking', () => {
    expect(defaultEnd(room([['10:30', '11:30']]), start).toISOString()).toBe('2026-06-10T10:30:00.000Z')
  })
  it('stops at a closure', () => {
    expect(defaultEnd(room([], [['10:45', '12:00']]), start).toISOString()).toBe('2026-06-10T10:45:00.000Z')
  })
  it('stops at the end of the bookable window', () => {
    expect(defaultEnd(room(), new Date(at('17:30'))).toISOString()).toBe('2026-06-10T18:00:00.000Z')
  })
  it('is never shorter than one slot', () => {
    expect(defaultEnd(room([['10:00', '10:05']]), start).getTime()).toBeGreaterThanOrEqual(start.getTime() + 15 * 60_000)
  })
})
