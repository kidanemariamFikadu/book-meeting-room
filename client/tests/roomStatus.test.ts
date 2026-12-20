/**
 * Room status and the calendar's filters: pure rules, tested without a browser.
 *
 * Times are UTC unless a test says otherwise, so the expected labels read
 * straight off the ISO strings.
 */

import { describe, expect, it } from 'vitest'

import {
  LARGE_ROOM_SEATS,
  NO_FILTERS,
  featureOptions,
  filterRooms,
  hasActiveFilters,
  roomStatus,
} from '../src/components/calendar/roomStatus.js'

const at = (hhmm: string) => `2027-03-01T${hhmm}:00.000Z`
const ms = (hhmm: string) => new Date(at(hhmm)).getTime()

const hours = [{ startsAt: at('08:00'), endsAt: at('18:00') }]

function room(
  busy: Array<[string, string]> = [],
  closures: Array<[string, string]> = [],
  extra: Partial<{ capacity: number; features: Array<{ id: string; name: string }> }> = {},
) {
  return {
    roomId: 'r',
    name: 'Room',
    capacity: extra.capacity ?? 4,
    floor: null,
    colour: '#000',
    requiresApproval: false,
    features: extra.features ?? [],
    bookableWindows: hours,
    busy: busy.map(([s, e], i) => ({
      bookingId: `b${i}`,
      startsAt: at(s),
      endsAt: at(e),
      title: 't',
      status: 'CONFIRMED',
      isMine: false,
    })) as never,
    closures: closures.map(([s, e], i) => ({
      id: `c${i}`,
      startsAt: at(s),
      endsAt: at(e),
      reason: 'x',
    })),
    freeSlots: [],
  }
}

describe('roomStatus', () => {
  it('is free now when nothing else is booked today', () => {
    expect(roomStatus(room(), ms('10:00'), 'UTC')).toEqual({ kind: 'free', label: 'Free now' })
  })

  it('says how long it stays free when a meeting is coming', () => {
    const s = roomStatus(room([['14:00', '15:00']]), ms('10:00'), 'UTC')
    expect(s).toEqual({ kind: 'free', label: 'Free until 14:00' })
  })

  it('is in use until the meeting ends', () => {
    const s = roomStatus(room([['09:00', '11:00']]), ms('10:00'), 'UTC')
    expect(s).toEqual({ kind: 'busy', label: 'In use until 11:00' })
  })

  it('reads back-to-back meetings as one stretch, not "until" the first ends', () => {
    const s = roomStatus(room([['09:00', '10:30'], ['10:30', '12:00']]), ms('10:00'), 'UTC')
    expect(s.label).toBe('In use until 12:00')
  })

  it('does not chain across a gap', () => {
    const s = roomStatus(room([['09:00', '10:30'], ['10:45', '12:00']]), ms('10:00'), 'UTC')
    expect(s.label).toBe('In use until 10:30')
  })

  it('ignores a meeting that has finished', () => {
    expect(roomStatus(room([['08:00', '09:00']]), ms('10:00'), 'UTC').kind).toBe('free')
  })

  it('counts a booking that starts exactly now, but not one that ended exactly now', () => {
    expect(roomStatus(room([['10:00', '11:00']]), ms('10:00'), 'UTC').kind).toBe('busy')
    expect(roomStatus(room([['09:00', '10:00']]), ms('10:00'), 'UTC').kind).toBe('free')
  })

  it('treats a closure as closed, not as a meeting', () => {
    const s = roomStatus(room([], [['09:00', '13:00']]), ms('10:00'), 'UTC')
    expect(s).toEqual({ kind: 'closed', label: 'Closed until 13:00' })
  })

  it('says when it opens, before the bookable window', () => {
    expect(roomStatus(room(), ms('06:30'), 'UTC')).toEqual({
      kind: 'closed',
      label: 'Opens at 08:00',
    })
  })

  it('says closed for today once the window has ended', () => {
    expect(roomStatus(room(), ms('18:00'), 'UTC')).toEqual({
      kind: 'closed',
      label: 'Closed for today',
    })
  })

  it('never reports a time beyond closing', () => {
    const s = roomStatus(room([['17:00', '19:00']]), ms('17:30'), 'UTC')
    expect(s.label).toBe('In use until 18:00')
  })

  it('reads times in the room zone, not the machine zone', () => {
    // 10:00 UTC is 13:00 in Addis Ababa (UTC+3).
    const s = roomStatus(room([['10:00', '11:00']]), ms('10:30'), 'Africa/Addis_Ababa')
    expect(s.label).toBe('In use until 14:00')
  })
})

describe('filterRooms', () => {
  const video = { id: 'f1', name: 'Video call' }
  const board = { id: 'f2', name: 'Whiteboard' }
  const huddle = room([], [], { capacity: 4, features: [board] })
  const big = room([['09:00', '11:00']], [], { capacity: 12, features: [video, board] })
  const rooms = [huddle, big]
  const now = ms('10:00')

  it('keeps everything when no filter is on', () => {
    expect(filterRooms(rooms, NO_FILTERS, now, 'UTC')).toHaveLength(2)
    expect(hasActiveFilters(NO_FILTERS)).toBe(false)
  })

  it('keeps rooms at or above the large-room size', () => {
    expect(LARGE_ROOM_SEATS).toBe(6)
    expect(filterRooms(rooms, { ...NO_FILTERS, large: true }, now, 'UTC')).toEqual([big])
  })

  it('requires EVERY chosen feature', () => {
    const both = { ...NO_FILTERS, featureIds: ['f1', 'f2'] }
    expect(filterRooms(rooms, both, now, 'UTC')).toEqual([big])
    expect(filterRooms(rooms, { ...NO_FILTERS, featureIds: ['f2'] }, now, 'UTC')).toHaveLength(2)
  })

  it('keeps only rooms that are free at this moment', () => {
    expect(filterRooms(rooms, { ...NO_FILTERS, freeNow: true }, now, 'UTC')).toEqual([huddle])
  })

  it('combines filters with AND', () => {
    const f = { freeNow: true, large: true, featureIds: [] }
    expect(filterRooms(rooms, f, now, 'UTC')).toEqual([])
    expect(hasActiveFilters(f)).toBe(true)
  })
})

describe('featureOptions', () => {
  it('lists each feature once, by name', () => {
    const a = room([], [], { features: [{ id: 'b', name: 'Whiteboard' }] })
    const b = room([], [], {
      features: [
        { id: 'b', name: 'Whiteboard' },
        { id: 'a', name: 'Video call' },
      ],
    })
    expect(featureOptions([a, b]).map(f => f.name)).toEqual(['Video call', 'Whiteboard'])
  })
})
