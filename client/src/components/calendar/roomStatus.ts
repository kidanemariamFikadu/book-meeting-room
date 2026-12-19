/**
 * What a room is doing RIGHT NOW, and which rooms a set of filters keeps.
 *
 * Pure functions over the availability the grid already has, so nothing here
 * needs a new endpoint, and the rules can be tested without a browser. The
 * clock is a parameter rather than read inside, which is what makes "free
 * until 14:00" testable at all.
 *
 * Specification: docs/17-ui-upgrade-plan.md, Phase 3.
 */

import { timeInZone } from '@book-meeting-room/shared'

import type { RoomAvailability } from '../../api/hooks.js'

type Interval = { start: number; end: number }

export type RoomStatus =
  | { kind: 'free'; label: string }
  | { kind: 'busy'; label: string }
  | { kind: 'closed'; label: string }

const ms = (iso: string) => new Date(iso).getTime()

const hhmm = (at: number, timeZone: string) => timeInZone(new Date(at), timeZone)

/**
 * The room's state at `nowMs`, for a viewer looking at TODAY.
 *
 * Every state is a few words, never a colour alone (NFR-5):
 *   free    "Free now" or "Free until 14:00"
 *   busy    "In use until 11:00"  (back-to-back meetings read as one block)
 *   closed  "Opens at 09:00", "Closed until 13:00", "Closed for today"
 *
 * A pending request counts as busy: it holds the slot while it waits.
 * A finished meeting does not: it ended before `nowMs`.
 */
export function roomStatus(
  room: Pick<RoomAvailability, 'bookableWindows' | 'busy' | 'closures'>,
  nowMs: number,
  timeZone: string,
): RoomStatus {
  const windows: Interval[] = room.bookableWindows.map(w => ({
    start: ms(w.startsAt),
    end: ms(w.endsAt),
  }))

  const open = windows.find(w => w.start <= nowMs && nowMs < w.end)
  if (!open) {
    const next = windows.filter(w => w.start > nowMs).sort((a, b) => a.start - b.start)[0]
    return {
      kind: 'closed',
      label: next ? `Opens at ${hhmm(next.start, timeZone)}` : 'Closed for today',
    }
  }

  // Everything that can occupy the room, tagged so a closure reads as one.
  const blocks: Array<Interval & { closure: boolean }> = [
    ...room.busy.map(b => ({ start: ms(b.startsAt), end: ms(b.endsAt), closure: false })),
    ...room.closures.map(c => ({ start: ms(c.startsAt), end: ms(c.endsAt), closure: true })),
  ].sort((a, b) => a.start - b.start)

  const covering = blocks.find(b => b.start <= nowMs && nowMs < b.end)
  if (covering) {
    // Follow the chain: a meeting that ends exactly as the next begins is one
    // stretch of "in use", and "until 11:00" would be a lie if 11:00 is busy too.
    let end = covering.end
    for (const b of blocks) {
      if (b.start <= end && b.end > end) end = b.end
    }
    return covering.closure
      ? { kind: 'closed', label: `Closed until ${hhmm(Math.min(end, open.end), timeZone)}` }
      : { kind: 'busy', label: `In use until ${hhmm(Math.min(end, open.end), timeZone)}` }
  }

  const upcoming = blocks.find(b => b.start > nowMs && b.start < open.end)
  return {
    kind: 'free',
    label: upcoming ? `Free until ${hhmm(upcoming.start, timeZone)}` : 'Free now',
  }
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

/** "6+ people": a room for a proper meeting rather than a huddle. */
export const LARGE_ROOM_SEATS = 6

export interface RoomFilters {
  /** Only rooms free at this moment. Meaningful for today only. */
  freeNow: boolean
  /** Only rooms with at least LARGE_ROOM_SEATS seats. */
  large: boolean
  /** A room must have EVERY feature listed (same rule as the room finder). */
  featureIds: string[]
}

export const NO_FILTERS: RoomFilters = { freeNow: false, large: false, featureIds: [] }

export function hasActiveFilters(f: RoomFilters): boolean {
  return f.freeNow || f.large || f.featureIds.length > 0
}

export function filterRooms<R extends RoomAvailability>(
  rooms: R[],
  filters: RoomFilters,
  nowMs: number,
  timeZone: string,
): R[] {
  return rooms.filter(room => {
    if (filters.large && room.capacity < LARGE_ROOM_SEATS) return false
    if (filters.featureIds.some(id => !room.features.some(f => f.id === id))) return false
    if (filters.freeNow && roomStatus(room, nowMs, timeZone).kind !== 'free') return false
    return true
  })
}

/** Every feature at least one room has, once each, by name. */
export function featureOptions(
  rooms: Array<Pick<RoomAvailability, 'features'>>,
): Array<{ id: string; name: string }> {
  const byId = new Map<string, { id: string; name: string }>()
  for (const room of rooms) for (const f of room.features) byId.set(f.id, f)
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name))
}
