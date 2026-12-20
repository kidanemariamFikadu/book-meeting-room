/**
 * Finding somewhere to book, for the "New booking" and "Book 10:30" buttons.
 *
 * Pure, with the clock passed in, like roomStatus.ts.
 */

import type { RoomAvailability } from '../../api/hooks.js'

const QUARTER = 15 * 60_000
const ms = (iso: string) => new Date(iso).getTime()

type Roomish = Pick<RoomAvailability, 'bookableWindows' | 'busy' | 'closures'>

export interface FreeSlot {
  start: Date
  end: Date
}

/**
 * The earliest free stretch of `minutes` in this room at or after `fromMs`,
 * on quarter-hour boundaries, inside a bookable window, clear of bookings and
 * closures. Falls back to 30 minutes when no longer stretch exists. Null when
 * the room has nothing left.
 */
export function nextFreeSlot(room: Roomish, fromMs: number, minutes = 60): FreeSlot | null {
  const taken = [
    ...room.busy.map(b => [ms(b.startsAt), ms(b.endsAt)] as const),
    ...room.closures.map(c => [ms(c.startsAt), ms(c.endsAt)] as const),
  ]
  const windows = [...room.bookableWindows]
    .map(w => [ms(w.startsAt), ms(w.endsAt)] as const)
    .sort((a, b) => a[0] - b[0])

  for (const length of minutes > 30 ? [minutes, 30] : [minutes]) {
    const span = length * 60_000
    for (const [from, to] of windows) {
      const first = Math.ceil(Math.max(from, fromMs) / QUARTER) * QUARTER
      for (let t = first; t + span <= to; t += QUARTER) {
        // Half-open intervals, as everywhere: ending at 10:00 does not occupy 10:00.
        if (!taken.some(([a, b]) => t < b && t + span > a)) {
          return { start: new Date(t), end: new Date(t + span) }
        }
      }
    }
  }
  return null
}

/**
 * How far a click on an empty slot should reach: an hour, shortened so it
 * stops at the end of the bookable window and at the next booking or closure.
 * A drag chooses its own length and never comes through here.
 */
export function defaultEnd(room: Roomish, start: Date, minutes = 60): Date {
  const from = start.getTime()
  let end = from + minutes * 60_000
  const window = room.bookableWindows.find(w => ms(w.startsAt) <= from && from < ms(w.endsAt))
  if (window) end = Math.min(end, ms(window.endsAt))
  for (const t of [...room.busy, ...room.closures]) {
    const a = ms(t.startsAt)
    if (a >= from) end = Math.min(end, a)
  }
  // Never shorter than the slot that was clicked.
  return new Date(Math.max(end, from + QUARTER))
}

/** The earliest free stretch across rooms, preferring the first room on a tie. */
export function earliestFreeSlot<R extends Roomish & { roomId: string }>(
  rooms: R[],
  fromMs: number,
  minutes = 60,
): (FreeSlot & { room: R }) | null {
  let best: (FreeSlot & { room: R }) | null = null
  for (const room of rooms) {
    const slot = nextFreeSlot(room, fromMs, minutes)
    if (slot && (!best || slot.start < best.start)) best = { ...slot, room }
  }
  return best
}
