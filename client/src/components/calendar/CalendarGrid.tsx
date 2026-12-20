/**
 * The room-by-time calendar grid.
 *
 * Everything else in this app is forms and tables; this is the one component
 * that earns real design effort.
 *
 * Rooms are COLUMNS and time runs DOWN the page, as in the design. One DOM
 * node per BOOKING, absolutely positioned (top and height as a percentage of
 * the day) inside its room's column — not one node per slot per room, which
 * at 50 rooms x 40 slots would be 2,000 nodes and visibly slow.
 *
 * Keyboard contract (docs/07-ui-screens.md section 7):
 *   Tab            moves between ROOMS, not cells - 2,000 tab stops is not navigation
 *   Up/Down        move the cursor one slot earlier / later within a room
 *   Left/Right     move to the neighbouring room, at the same time
 *   Enter          book at the cursor, or open the booking under it
 *   Shift+Up/Down  extend the selection
 *   Escape         clear the selection
 *   Home/End       first / last slot of the day
 */

import { Clock } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { dateInZone, timeInZone } from '@book-meeting-room/shared'

import type { DayAvailability, RoomAvailability } from '../../api/hooks.js'
import { StatusPill } from '../ui/index.js'
import s from './CalendarGrid.module.css'
import { roomStatus, type RoomStatus } from './roomStatus.js'

export interface SlotSelection {
  roomId: string
  start: Date
  end: Date
}

interface Props {
  data: DayAvailability
  /** One room, full width, no header: the phone layout, where a room is chosen above. */
  single?: boolean
  /** The slot being booked right now, drawn as a green "New booking" block. */
  draft?: { roomId: string; start: Date; end: Date } | null
  slotMinutes?: number
  onSelect: (selection: SlotSelection) => void
  onOpenBooking: (bookingId: string) => void
}

/** Minutes from local midnight, in the grid's timezone. */
function minutesOf(iso: string, timeZone: string): number {
  const [h, m] = timeInZone(new Date(iso), timeZone).split(':').map(Number)
  return h! * 60 + m!
}

export function CalendarGrid({
  data,
  single = false,
  draft = null,
  slotMinutes = 15,
  onSelect,
  onOpenBooking,
}: Props) {
  const { timezone } = data

  /**
   * The grid spans the union of every room's bookable hours, so a room open
   * later than the rest is still fully visible, rather than the day being
   * clipped to one room's window.
   */
  const { dayStart, dayEnd } = useMemo(() => {
    let min = 24 * 60
    let max = 0
    for (const room of data.rooms) {
      for (const w of room.bookableWindows) {
        min = Math.min(min, minutesOf(w.startsAt, timezone))
        const end = minutesOf(w.endsAt, timezone)
        max = Math.max(max, end === 0 ? 24 * 60 : end)
      }
    }
    if (min >= max) return { dayStart: 8 * 60, dayEnd: 18 * 60 }
    // A little padding either side, so an 08:00 booking is not flush to the edge.
    return { dayStart: Math.max(0, min - 60), dayEnd: Math.min(24 * 60, max + 60) }
  }, [data.rooms, timezone])

  const totalSlots = Math.max(1, Math.round((dayEnd - dayStart) / slotMinutes))
  const hourMarks = useMemo(() => {
    const marks: number[] = []
    for (let m = Math.ceil(dayStart / 60) * 60; m < dayEnd; m += 60) marks.push(m)
    return marks
  }, [dayStart, dayEnd])

  // The cursor is a (room, slot) pair for keyboard use; the anchor marks where
  // a drag or Shift-extension began.
  const [cursor, setCursor] = useState<{ roomIndex: number; slot: number } | null>(null)
  const [anchor, setAnchor] = useState<{ roomIndex: number; slot: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const gridRef = useRef<HTMLDivElement>(null)
  const liveRef = useRef<HTMLDivElement>(null)
  const trackRefs = useRef<Array<HTMLDivElement | null>>([])

  const slotToDate = useCallback(
    (slot: number): Date => {
      // Built from the day's own bookable window so the result is a real
      // instant in the grid timezone, including across a DST change.
      const base = data.rooms[0]?.bookableWindows[0]?.startsAt
      const reference = base ? new Date(base) : new Date(`${data.date}T00:00:00Z`)
      const referenceMinutes = base ? minutesOf(base, timezone) : 0
      const delta = dayStart + slot * slotMinutes - referenceMinutes
      return new Date(reference.getTime() + delta * 60_000)
    },
    [data.rooms, data.date, dayStart, slotMinutes, timezone],
  )

  const labelFor = (slot: number) => {
    const total = dayStart + slot * slotMinutes
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
  }

  const announce = (message: string) => {
    if (liveRef.current) liveRef.current.textContent = message
  }

  const commitSelection = useCallback(
    (roomIndex: number, from: number, to: number) => {
      const room = data.rooms[roomIndex]
      if (!room) return
      const [a, b] = from <= to ? [from, to] : [to, from]
      onSelect({ roomId: room.roomId, start: slotToDate(a), end: slotToDate(b + 1) })
    },
    [data.rooms, onSelect, slotToDate],
  )

  // A pointer release anywhere ends the drag, including outside the grid —
  // otherwise releasing off-grid leaves it stuck in a dragging state.
  useEffect(() => {
    if (!dragging) return
    const stop = () => {
      setDragging(false)
      if (anchor && cursor && anchor.roomIndex === cursor.roomIndex) {
        commitSelection(anchor.roomIndex, anchor.slot, cursor.slot)
      }
    }
    window.addEventListener('pointerup', stop)
    return () => window.removeEventListener('pointerup', stop)
  }, [dragging, anchor, cursor, commitSelection])

  const selection =
    anchor && cursor && anchor.roomIndex === cursor.roomIndex
      ? {
          roomIndex: anchor.roomIndex,
          from: Math.min(anchor.slot, cursor.slot),
          to: Math.max(anchor.slot, cursor.slot),
        }
      : null

  function onRoomKeyDown(e: React.KeyboardEvent, roomIndex: number) {
    /*
     * Only keys pressed on the track itself drive the cursor.
     *
     * A booking block is a button INSIDE the track, so pressing Enter on it
     * fired its onClick and then bubbled here, where Enter means "book the
     * slot under the cursor". Opening a booking therefore also started a new
     * one — at slot 0, since a keyboard user who tabbed to the block never
     * placed a cursor.
     */
    if (e.target !== e.currentTarget) return

    const current = cursor?.roomIndex === roomIndex ? cursor.slot : 0
    const move = (next: number, nextRoom = roomIndex) => {
      e.preventDefault()
      const slot = Math.max(0, Math.min(totalSlots - 1, next))
      setCursor({ roomIndex: nextRoom, slot })
      if (!e.shiftKey) setAnchor({ roomIndex: nextRoom, slot })
      else if (!anchor) setAnchor({ roomIndex: nextRoom, slot: current })
      const room = data.rooms[nextRoom]
      announce(
        e.shiftKey && anchor
          ? `Selected ${room?.name}, ${labelFor(Math.min(anchor.slot, slot))} to ${labelFor(Math.max(anchor.slot, slot) + 1)}`
          : `${room?.name}, ${labelFor(slot)}`,
      )
    }

    /*
     * Time runs down the page, so Up and Down move through the day. Left and
     * Right change room, and take focus with them: the cursor and the focused
     * column must not drift apart, or the next key press acts on the wrong
     * room.
     */
    const toRoom = (next: number) => {
      if (next === roomIndex || next < 0 || next >= data.rooms.length) return e.preventDefault()
      move(current, next)
      trackRefs.current[next]?.focus()
    }

    switch (e.key) {
      case 'ArrowDown':
        return move(current + 1)
      case 'ArrowUp':
        return move(current - 1)
      case 'ArrowRight':
        return toRoom(roomIndex + 1)
      case 'ArrowLeft':
        return toRoom(roomIndex - 1)
      case 'Home':
        return move(0)
      case 'End':
        return move(totalSlots - 1)
      case 'Escape':
        e.preventDefault()
        setAnchor(null)
        setCursor(null)
        announce('Selection cleared')
        return
      case 'Enter':
      case ' ': {
        e.preventDefault()
        const room = data.rooms[roomIndex]
        if (!room) return
        const at = slotToDate(current).getTime()
        // Enter on an existing booking opens it; on free space it books.
        const existing = room.busy.find(
          b => new Date(b.startsAt).getTime() <= at && new Date(b.endsAt).getTime() > at,
        )
        if (existing) return onOpenBooking(existing.bookingId)
        commitSelection(roomIndex, anchor?.roomIndex === roomIndex ? anchor.slot : current, current)
        return
      }
      default:
    }
  }

  const slotFromPointer = (e: React.PointerEvent, el: HTMLElement): number => {
    const rect = el.getBoundingClientRect()
    const ratio = (e.clientY - rect.top) / rect.height
    return Math.max(0, Math.min(totalSlots - 1, Math.floor(ratio * totalSlots)))
  }

  const nowMinutes = useNowMinutes(timezone)
  /*
   * A timestamp that refreshes with the minute tick above, so a meeting
   * starts reading as finished the minute it ends rather than whenever the
   * page next happens to re-render.
   */
  const now = Date.now()
  /*
   * "Free now" only means something on today's grid. On any other day the
   * header shows the room's facts and no live status, rather than a status
   * that is true of a moment the viewer is not looking at.
   */
  const isToday = data.date === dateInZone(new Date(now), timezone)
  const nowVisible = isToday && nowMinutes >= dayStart && nowMinutes <= dayEnd
  const nowPercent = ((nowMinutes - dayStart) / (dayEnd - dayStart)) * 100

  if (data.rooms.length === 0) return null

  return (
    <section
      className={single ? `${s.wrapper} ${s.wrapperSingle}` : s.wrapper}
      aria-label="Day schedule"
    >
      <div ref={liveRef} className="visually-hidden" role="status" aria-live="polite" />

      <div className={s.scroller}>
        <div
          ref={gridRef}
          className={s.grid}
          style={
            {
              '--slots': totalSlots,
              '--rooms': data.rooms.length,
              '--hours': (dayEnd - dayStart) / 60,
              // Where the first whole hour falls, so the hour lines meet the labels.
              '--hour-fraction': (Math.ceil(dayStart / 60) * 60 - dayStart) / 60,
            } as React.CSSProperties
          }
        >
          {/* Time axis: hour labels down the left, in the page's own zone. */}
          {!single && (
            <div className={s.axisCorner}>
              <span className={s.zoneLabel}>{shortZone(timezone)}</span>
            </div>
          )}
          <div className={s.axis} style={{ gridRow: single ? 1 : 2 }}>
            {hourMarks.map(m => (
              <span
                key={m}
                className={s.axisMark}
                style={{ top: `${((m - dayStart) / (dayEnd - dayStart)) * 100}%` }}
              >
                {String(Math.floor(m / 60)).padStart(2, '0')}:00
              </span>
            ))}
          </div>

          {data.rooms.map((room, roomIndex) => (
            <RoomColumn
              key={room.roomId}
              room={room}
              roomIndex={roomIndex}
              single={single}
              trackRef={el => {
                trackRefs.current[roomIndex] = el
              }}
              draft={draft && draft.roomId === room.roomId ? draft : null}
              dayStart={dayStart}
              dayEnd={dayEnd}
              now={now}
              status={isToday ? roomStatus(room, now, timezone) : null}
              timezone={timezone}
              totalSlots={totalSlots}
              selection={selection?.roomIndex === roomIndex ? selection : null}
              cursor={cursor?.roomIndex === roomIndex ? cursor.slot : null}
              onKeyDown={e => onRoomKeyDown(e, roomIndex)}
              onPointerDown={(e, el) => {
                if (e.button !== 0) return
                const slot = slotFromPointer(e, el)
                setAnchor({ roomIndex, slot })
                setCursor({ roomIndex, slot })
                setDragging(true)
              }}
              onPointerMove={(e, el) => {
                if (!dragging) return
                setCursor({ roomIndex, slot: slotFromPointer(e, el) })
              }}
              onOpenBooking={onOpenBooking}
            />
          ))}

          {nowVisible && (
            <div className={s.nowLayer} style={{ gridRow: single ? 1 : 2 }}>
              <div className={s.nowLine} style={{ top: `${nowPercent}%` }}>
                {/* The time, in the marker itself: the line says "now", this says when. */}
                <span className={s.nowTag} aria-hidden>
                  {labelForMinutes(nowMinutes)}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      <p className={s.legend}>
        <span className={s.legendItem}>
          <span className={`${s.legendSwatch} ${s.legendBooked}`} aria-hidden /> Booked
        </span>
        <span className={s.legendItem}>
          <span className={`${s.legendSwatch} ${s.legendMine}`} aria-hidden /> Yours
        </span>
        <span className={s.legendItem}>
          <span className={`${s.legendSwatch} ${s.legendPending}`} aria-hidden /> Awaiting approval
        </span>
        <span className={s.legendItem}>
          <span className={`${s.legendSwatch} ${s.legendPast}`} aria-hidden /> Finished
        </span>
        <span className={s.legendItem}>
          <span className={`${s.legendSwatch} ${s.legendClosed}`} aria-hidden /> Closed
        </span>
        <span className={s.legendItem}>Click or drag an empty area to book.</span>
      </p>
    </section>
  )
}

// ---------------------------------------------------------------------------

interface RoomColumnProps {
  room: RoomAvailability
  roomIndex: number
  single: boolean
  trackRef: (el: HTMLDivElement | null) => void
  draft: { start: Date; end: Date } | null
  dayStart: number
  dayEnd: number
  timezone: string
  /** Re-read each minute, so "finished" becomes true as the meeting ends. */
  now: number
  /** The room's live state; null when the grid is not showing today. */
  status: RoomStatus | null
  totalSlots: number
  selection: { from: number; to: number } | null
  cursor: number | null
  onKeyDown: (e: React.KeyboardEvent) => void
  onPointerDown: (e: React.PointerEvent, el: HTMLElement) => void
  onPointerMove: (e: React.PointerEvent, el: HTMLElement) => void
  onOpenBooking: (id: string) => void
}

function RoomColumn({
  room,
  roomIndex,
  single,
  trackRef,
  draft,
  dayStart,
  dayEnd,
  now,
  status,
  timezone,
  totalSlots,
  selection,
  cursor,
  onKeyDown,
  onPointerDown,
  onPointerMove,
  onOpenBooking,
}: RoomColumnProps) {
  const span = dayEnd - dayStart
  const pct = (iso: string) => ((minutesOf(iso, timezone) || 0) - dayStart) / span
  /** Length of a range as a fraction of the day (the block's HEIGHT). */
  const height = (a: string, b: string) => {
    const start = minutesOf(a, timezone)
    const endRaw = minutesOf(b, timezone)
    const end = endRaw === 0 ? 24 * 60 : endRaw
    return (end - start) / span
  }
  const column = roomIndex + 2
  const fraction = (d: Date) => ((minutesOf(d.toISOString(), timezone) || 0) - dayStart) / span

  return (
    <>
      {!single && (
        <div className={s.roomHeader} style={{ gridColumn: column, gridRow: 1 }}>
          <span className={s.roomName}>{room.name}</span>
          {/* Facts as words: "12 people · Screen · Video". The room's colour
              is only ever a tint on its bookings, never the way to tell. */}
          <span className={s.roomMeta} title={`${roomFacts(room)}${room.floor ? ` · ${room.floor}` : ''}`}>
            {roomFacts(room)}
          </span>
          {status && (
            <StatusPill tone={status.kind === 'free' ? 'success' : status.kind === 'busy' ? 'warning' : 'neutral'}>
              {status.label}
            </StatusPill>
          )}
        </div>
      )}

      {/*
        One focusable element per ROOM. The grid cells are not individually
        focusable, so Tab moves room to room and the arrow keys move within.
      */}
      <div
        ref={trackRef}
        className={s.track}
        style={{ gridColumn: single ? 2 : column, gridRow: single ? 1 : 2, '--room': room.colour } as React.CSSProperties}
        role="grid"
        tabIndex={0}
        aria-label={`${room.name}, ${room.capacity} seats. Use the up and down arrow keys to choose a time, Enter to book.`}
        onKeyDown={onKeyDown}
        onPointerDown={e => onPointerDown(e, e.currentTarget)}
        onPointerMove={e => onPointerMove(e, e.currentTarget)}
      >
        {/* Unbookable time is shaded, so closed periods read as unavailable
            rather than merely empty. */}
        {room.bookableWindows.map((w, i) => (
          <div
            key={i}
            className={s.bookable}
            style={{ top: `${pct(w.startsAt) * 100}%`, height: `${height(w.startsAt, w.endsAt) * 100}%` }}
          />
        ))}

        {room.closures.map(c => (
          <div
            key={c.id}
            className={s.closure}
            style={{ top: `${pct(c.startsAt) * 100}%`, height: `${height(c.startsAt, c.endsAt) * 100}%` }}
            title={c.reason}
          >
            <span className={s.blockTitle}>Closed — {c.reason}</span>
          </div>
        ))}

        {selection && (
          <div
            className={s.selection}
            style={{
              top: `${(selection.from / totalSlots) * 100}%`,
              height: `${((selection.to - selection.from + 1) / totalSlots) * 100}%`,
            }}
          />
        )}

        {cursor !== null && (
          <div
            className={s.cursor}
            style={{ top: `${(cursor / totalSlots) * 100}%`, height: `${(1 / totalSlots) * 100}%` }}
            aria-hidden
          />
        )}

        {/* The slot the open booking form is about: where the meeting WILL be. */}
        {draft && (
          <div
            className={s.draft}
            style={{
              top: `${fraction(draft.start) * 100}%`,
              height: `${((draft.end.getTime() - draft.start.getTime()) / 60_000 / span) * 100}%`,
            }}
            aria-hidden
          >
            <span className={s.blockTitle}>
              New booking
              {draft.end.getTime() - draft.start.getTime() <= 30 * 60_000 &&
                ` · ${timeInZone(draft.start, timezone)}`}
            </span>
            {draft.end.getTime() - draft.start.getTime() > 30 * 60_000 && (
              <span className={s.blockMeta}>
                {timeInZone(draft.start, timezone)} – {timeInZone(draft.end, timezone)}
              </span>
            )}
          </div>
        )}

        {room.busy.map(b => {
          /*
           * A meeting that has ended is not the same as one about to
           * start, and the grid drew them identically — last Tuesday's
           * standup looked exactly as live as tomorrow's. There is no
           * COMPLETED status to read: a booking is finished when its end
           * time has passed, derived rather than stored so that nothing
           * has to sweep the table to keep it true.
           */
          const hasEnded = new Date(b.endsAt).getTime() <= now

          const pending = b.status === 'PENDING_APPROVAL'
          const minutes = (new Date(b.endsAt).getTime() - new Date(b.startsAt).getTime()) / 60_000
          const compact = minutes <= 30

          const cls = [
            s.booking,
            compact ? s.bookingCompact : '',
            b.isMine ? s.bookingMine : '',
            b.status === 'PENDING_APPROVAL' ? s.bookingPending : '',
            hasEnded ? s.bookingPast : '',
          ]
            .filter(Boolean)
            .join(' ')

          return (
            <button
              key={b.bookingId}
              type="button"
              className={cls}
              style={{
                top: `${pct(b.startsAt) * 100}%`,
                height: `${height(b.startsAt, b.endsAt) * 100}%`,
              }}
              onPointerDown={e => e.stopPropagation()}
              onClick={() => onOpenBooking(b.bookingId)}
              aria-label={`${room.name}, ${timeInZone(new Date(b.startsAt), timezone)} to ${timeInZone(new Date(b.endsAt), timezone)}, ${b.title}${b.organizer ? `, ${b.organizer.fullName}` : ''}, ${hasEnded ? 'finished' : pending ? 'awaiting approval' : 'booked'}`}
            >
              {/* A clock beside a dashed outline: two cues that are not colour. */}
              <span className={s.blockTitle}>
                {pending && !hasEnded && <Clock size={12} className={s.pendingIcon} aria-hidden />}
                {b.title}
                {compact && ` · ${timeInZone(new Date(b.startsAt), timezone)}`}
              </span>
              {!compact && (
                <span className={s.blockMeta}>
                  {pending && !hasEnded
                    ? 'Awaiting approval'
                    : `${timeInZone(new Date(b.startsAt), timezone)} – ${timeInZone(new Date(b.endsAt), timezone)}${b.organizer ? ` · ${shortName(b.organizer.fullName)}` : ''}`}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </>
  )
}

/** "12 people · Screen · Video call". */
function roomFacts(room: RoomAvailability): string {
  return [`${room.capacity} ${room.capacity === 1 ? 'person' : 'people'}`, ...room.features.map(f => f.name)].join(' · ')
}

/** "Dawit Kebede" -> "Dawit K.", as the design abbreviates organizers. */
function shortName(full: string): string {
  const [first, ...rest] = full.trim().split(/\s+/)
  const last = rest[rest.length - 1]
  return last ? `${first} ${last[0]}.` : (first ?? '')
}

function labelForMinutes(total: number): string {
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** Current time in the grid zone, refreshed each minute for the now-line. */
function useNowMinutes(timeZone: string): number {
  const [minutes, setMinutes] = useState(() => currentMinutes(timeZone))
  useEffect(() => {
    const id = window.setInterval(() => setMinutes(currentMinutes(timeZone)), 60_000)
    return () => window.clearInterval(id)
  }, [timeZone])
  return minutes
}

function currentMinutes(timeZone: string): number {
  const [h, m] = timeInZone(new Date(), timeZone).split(':').map(Number)
  return h! * 60 + m!
}

function shortZone(timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'short' }).formatToParts(
      new Date(),
    )
    return parts.find(p => p.type === 'timeZoneName')?.value ?? timeZone
  } catch {
    return timeZone
  }
}
