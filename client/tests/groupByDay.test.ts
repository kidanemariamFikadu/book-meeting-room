import { describe, expect, it } from 'vitest'

import { friendlyDate, groupByDay } from '../src/components/booking/groupByDay.js'

const at = (iso: string, timezone = 'UTC') => ({ startsAt: iso, room: { location: { timezone } } })
const NOW = Date.parse('2026-06-10T12:00:00Z')

describe('friendlyDate', () => {
  it('names the days near today and spells out the rest', () => {
    expect(friendlyDate('2026-06-10', '2026-06-10')).toBe('Today')
    expect(friendlyDate('2026-06-11', '2026-06-10')).toBe('Tomorrow')
    expect(friendlyDate('2026-06-09', '2026-06-10')).toBe('Yesterday')
    expect(friendlyDate('2026-06-15', '2026-06-10')).toBe('Monday 15 June')
  })
})

describe('groupByDay', () => {
  it('groups consecutive bookings on the same day, keeping the caller order', () => {
    const groups = groupByDay(
      [at('2026-06-10T09:00:00Z'), at('2026-06-10T14:00:00Z'), at('2026-06-11T09:00:00Z')],
      NOW,
    )
    expect(groups.map(g => [g.label, g.items.length])).toEqual([
      ['Today', 2],
      ['Tomorrow', 1],
    ])
  })

  it('uses the room zone for the day, not the viewer zone', () => {
    // 22:30 UTC on the 10th is already the 11th in Addis Ababa (UTC+3).
    const [g] = groupByDay([at('2026-06-10T22:30:00Z', 'Africa/Addis_Ababa')], NOW)
    expect(g!.date).toBe('2026-06-11')
    expect(g!.label).toBe('Tomorrow')
  })

  it('works in reverse order for history', () => {
    const groups = groupByDay([at('2026-06-09T09:00:00Z'), at('2026-06-01T09:00:00Z')], NOW)
    expect(groups.map(g => g.label)).toEqual(['Yesterday', 'Monday 1 June'])
  })

  it('returns nothing for nothing', () => {
    expect(groupByDay([], NOW)).toEqual([])
  })
})
