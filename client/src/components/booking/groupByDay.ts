/**
 * Grouping a list of bookings under day headings ("Today", "Tomorrow",
 * "Thursday 8 January"), for the My bookings list.
 *
 * Pure, so it can be tested without rendering anything.
 */

import { addLocalDays, dateInZone } from '@book-meeting-room/shared'

/** "Today", "Tomorrow", "Yesterday", or a full date: friendlier than an ISO string. */
export function friendlyDate(date: string, today: string): string {
  if (date === today) return 'Today'
  if (date === addLocalDays(today, 1)) return 'Tomorrow'
  if (date === addLocalDays(today, -1)) return 'Yesterday'
  const [y, m, d] = date.split('-').map(Number)
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y!, m! - 1, d!)))
}

export interface DayGroup<T> {
  /** The local date, YYYY-MM-DD, in the booking's own zone. */
  date: string
  label: string
  /** "Today · Mon 21 Dec", or the full date when the label already is one. */
  heading: string
  items: T[]
}

/**
 * Consecutive items that fall on the same local day share a group, so the
 * caller's order (soonest first, or latest first for history) is kept.
 *
 * A booking's day is its day in the ROOM's zone, not the viewer's: a 09:00
 * meeting in Addis Ababa is a morning meeting, whatever the browser says.
 */
export function groupByDay<T extends { startsAt: string; room: { location: { timezone: string } } }>(
  items: T[],
  now: number,
): Array<DayGroup<T>> {
  const groups: Array<DayGroup<T>> = []
  for (const item of items) {
    const tz = item.room.location.timezone
    const date = dateInZone(new Date(item.startsAt), tz)
    const last = groups[groups.length - 1]
    if (last && last.date === date) {
      last.items.push(item)
    } else {
      const label = friendlyDate(date, dateInZone(new Date(now), tz))
      const short = new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }).format(new Date(`${date}T00:00:00Z`))
      const relative = ['Today', 'Tomorrow', 'Yesterday'].includes(label)
      groups.push({ date, label, heading: relative ? `${label} · ${short}` : label, items: [item] })
    }
  }
  return groups
}
