/**
 * The day calendar (S-05): the landing page and the most-used screen.
 *
 * Desktop: rooms as columns, time down the page, a filter row, and the booking
 * form as a panel beside the grid. Phone: one room at a time, chosen from a
 * row of chips under a week strip, with a button to book the next free time.
 *
 * Specification: docs/07-ui-screens.md.
 */

import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { addLocalDays, dateInZone } from '@book-meeting-room/shared'

import { useDayAvailability, type RoomAvailability } from '../api/hooks.js'
import { usePermissions } from '../auth/AuthProvider.js'
import { BookingDialog, type DraftBooking } from '../components/booking/BookingDialog.js'
import { friendlyDate } from '../components/booking/groupByDay.js'
import { CalendarGrid, type SlotSelection } from '../components/calendar/CalendarGrid.js'
import { defaultEnd, earliestFreeSlot, nextFreeSlot } from '../components/calendar/freeSlot.js'
import {
  featureOptions,
  filterRooms,
  hasActiveFilters,
  LARGE_ROOM_SEATS,
  NO_FILTERS,
  roomStatus,
  type RoomFilters,
} from '../components/calendar/roomStatus.js'
import { useLocationScope } from '../hooks/useLocationScope.js'
import { useNow } from '../hooks/useNow.js'
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorNotice,
  Skeleton,
  useMediaQuery,
} from '../components/ui/index.js'
import { timeInZone } from '@book-meeting-room/shared'
import s from './calendar.module.css'

/** Features offered as chips before "More": the ones most rooms have. */
const VISIBLE_FEATURES = 3

export function CalendarPage() {
  const navigate = useNavigate()
  const perms = usePermissions()
  const { selected, isLoading: locationsLoading } = useLocationScope()
  const [params, setParams] = useSearchParams()

  const timezone = selected?.timezone ?? 'UTC'
  const today = dateInZone(new Date(), timezone)
  const date = params.get('date') ?? today

  const { data, isPending, error, refetch } = useDayAvailability(date, selected?.id)
  const [draft, setDraft] = useState<DraftBooking | null>(null)

  /*
   * Beside a desktop calendar the booking form is a panel; on a phone it is a
   * sheet. Same component and the same accessible name either way. The
   * breakpoint matches the one that swaps the sidebar for the tab bar.
   */
  const phone = useMediaQuery('(max-width: 900px)')
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const docked = draft !== null && !phone

  /*
   * Filters narrow the rooms shown; they never change the data. The booking
   * dialog still gets every room, so a person can switch to one the filter hid.
   */
  const [filters, setFilters] = useState<RoomFilters>(NO_FILTERS)
  const [moreFeatures, setMoreFeatures] = useState(false)
  const now = useNow()
  const isToday = date === today
  const shown = useMemo(
    () => (data ? filterRooms(data.rooms, filters, now, data.timezone) : []),
    [data, filters, now],
  )
  const features = useMemo(() => (data ? featureOptions(data.rooms) : []), [data])
  const filtering = hasActiveFilters(filters)
  const toggleFeature = (id: string) =>
    setFilters(f => ({
      ...f,
      featureIds: f.featureIds.includes(id) ? f.featureIds.filter(x => x !== id) : [...f.featureIds, id],
    }))

  // Phone: one room at a time. Falls back to the first when the chosen one is filtered out.
  const [phoneRoomId, setPhoneRoomId] = useState<string | null>(null)
  const phoneRoom = shown.find(r => r.roomId === phoneRoomId) ?? shown[0]

  const setDate = (next: string) => {
    const p = new URLSearchParams(params)
    p.set('date', next)
    setParams(p, { replace: true })
  }

  const openDraft = (room: RoomAvailability, start: Date, end: Date) => {
    setDraft({
      roomId: room.roomId,
      roomName: room.name,
      start,
      end,
      timezone: data!.timezone,
      /*
       * Carried into the dialog so it can say the slot will have to wait.
       * Without it the button read "Book" and the result was a pending
       * request — the one moment the person could have chosen a different
       * room instead, and they were not told.
       */
      requiresApproval: room.requiresApproval,
      notifyAttendees: data!.notifyAttendees,
      allowExternalAttendees: data!.allowExternalAttendees,
    })
  }

  const onSelect = (sel: SlotSelection) => {
    const room = data?.rooms.find(r => r.roomId === sel.roomId)
    if (!room) return
    /*
     * A single click (one slot) books an hour, as the design does, stopping
     * short of the next booking or the end of the day. Dragging chooses its
     * own length, so anything longer than a slot is taken as given.
     */
    const clicked = sel.end.getTime() - sel.start.getTime() <= 15 * 60_000
    openDraft(room, sel.start, clicked ? defaultEnd(room, sel.start) : sel.end)
  }

  // "New booking" and the phone button: the soonest free hour, never in the past.
  const bookable = date >= today
  const fromMs = isToday ? now : 0
  const desktopSlot = data && bookable ? earliestFreeSlot(shown, fromMs) : null
  const phoneSlot = phoneRoom && bookable ? nextFreeSlot(phoneRoom, fromMs) : null

  if (locationsLoading) return <Skeleton rows={6} />

  if (!selected) {
    return (
      <Card>
        <EmptyState
          title="No locations yet"
          description={
            perms.isOwner
              ? 'Add a location and its rooms, and the calendar will fill in.'
              : 'Ask your office admin to set up the locations and rooms.'
          }
          action={
            perms.isOwner && (
              <Link to="/admin/locations">
                <Button variant="primary">Add a location</Button>
              </Link>
            )
          }
        />
      </Card>
    )
  }

  const roomCount = data
    ? filtering
      ? `${shown.length} of ${data.rooms.length} rooms`
      : `${data.rooms.length} ${data.rooms.length === 1 ? 'room' : 'rooms'}`
    : 'rooms'
  const visibleFeatures = moreFeatures ? features : features.slice(0, VISIBLE_FEATURES)

  return (
    <>
      <header className={s.header}>
        <div className={s.headerText}>
          <h1 className={s.title}>{friendlyDate(date, today)}</h1>
          <p className={s.subtitle}>
            {selected.name} · {roomCount} · all times {selected.timezone}
          </p>
        </div>

        <div className={s.nav} role="group" aria-label="Choose the day">
          <button
            type="button"
            className={s.navButton}
            onClick={() => setDate(addLocalDays(date, -1))}
            aria-label="Previous day"
          >
            <ChevronLeft size={16} aria-hidden />
          </button>
          <button
            type="button"
            className={s.todayButton}
            onClick={() => setDate(today)}
            disabled={date === today}
          >
            Today
          </button>
          <button
            type="button"
            className={s.navButton}
            onClick={() => setDate(addLocalDays(date, 1))}
            aria-label="Next day"
          >
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>

        <input
          type="date"
          className={s.datePicker}
          value={date}
          onChange={e => e.target.value && setDate(e.target.value)}
          aria-label="Choose a date"
        />

        {!phone && (
          <Button
            variant="primary"
            disabled={!desktopSlot}
            title={desktopSlot ? undefined : 'No free time left on this day'}
            onClick={() => desktopSlot && openDraft(desktopSlot.room, desktopSlot.start, desktopSlot.end)}
          >
            <Plus size={16} aria-hidden /> New booking
          </Button>
        )}
      </header>

      {phone && data && <DayStrip date={date} today={today} onSelect={setDate} />}

      {data && data.rooms.length > 0 && !phone && (
        <div className={s.filters} role="group" aria-label="Filter rooms">
          <Chip selected={!filtering} onClick={() => setFilters(NO_FILTERS)}>
            All rooms
          </Chip>
          <Chip selected={filters.large} onClick={() => setFilters(f => ({ ...f, large: !f.large }))}>
            {LARGE_ROOM_SEATS}+ people
          </Chip>
          {visibleFeatures.map(f => (
            <Chip key={f.id} selected={filters.featureIds.includes(f.id)} onClick={() => toggleFeature(f.id)}>
              {f.name}
            </Chip>
          ))}
          {features.length > VISIBLE_FEATURES && (
            <Chip selected={moreFeatures} onClick={() => setMoreFeatures(v => !v)}>
              {moreFeatures ? 'Fewer' : `${features.length - VISIBLE_FEATURES} more`}
            </Chip>
          )}
          {isToday && (
            <Chip selected={filters.freeNow} onClick={() => setFilters(f => ({ ...f, freeNow: !f.freeNow }))}>
              Free now
            </Chip>
          )}
        </div>
      )}

      {phone && data && shown.length > 0 && (
        <div className={s.roomChips} role="group" aria-label="Room">
          {shown.map(r => (
            <Chip
              key={r.roomId}
              touch
              selected={r.roomId === phoneRoom?.roomId}
              onClick={() => setPhoneRoomId(r.roomId)}
            >
              {r.name}
            </Chip>
          ))}
        </div>
      )}

      {error && (
        <ErrorNotice title="Could not load the calendar" error={error} onRetry={() => void refetch()} />
      )}

      {isPending && <Skeleton rows={6} />}

      {data && data.rooms.length === 0 && !isPending && (
        <Card>
          <EmptyState
            title="No rooms at this location"
            description={
              perms.isAdmin
                ? 'Add a room and it will appear on this grid straight away.'
                : 'Ask your office admin to add the meeting rooms here.'
            }
            action={
              perms.isAdmin && (
                <Link to="/admin/rooms/new">
                  <Button variant="primary">Add a room</Button>
                </Link>
              )
            }
          />
        </Card>
      )}

      <div className={docked ? s.layoutDocked : s.layout}>
        <div className={s.main}>
          {data && data.rooms.length > 0 && shown.length === 0 && (
            <Card>
              <EmptyState
                title="No rooms match these filters"
                description="Try removing one, or clear them to see every room."
                action={<Button onClick={() => setFilters(NO_FILTERS)}>Clear filters</Button>}
              />
            </Card>
          )}

          {phone && data && phoneRoom && (
            <PhoneRoomBanner room={phoneRoom} now={now} timezone={data.timezone} isToday={isToday} />
          )}

          {data && shown.length > 0 && (
            <CalendarGrid
              data={{ ...data, rooms: phone && phoneRoom ? [phoneRoom] : shown }}
              single={phone}
              draft={draft ? { roomId: draft.roomId, start: draft.start, end: draft.end } : null}
              onSelect={onSelect}
              onOpenBooking={id => navigate(`/bookings/${id}`)}
            />
          )}
        </div>

        {docked && <aside ref={setSlot} className={s.dock} aria-label="New booking" />}
      </div>

      {phone && phoneSlot && phoneRoom && !draft && (
        <button
          type="button"
          className={s.fab}
          onClick={() => openDraft(phoneRoom, phoneSlot.start, phoneSlot.end)}
        >
          <Plus size={20} aria-hidden /> Book {timeInZone(phoneSlot.start, timezone)}
        </button>
      )}

      {draft && data && (phone || slot) && (
        <BookingDialog
          draft={draft}
          rooms={data.rooms}
          mode={phone ? 'sheet' : 'panel'}
          container={slot}
          onClose={() => setDraft(null)}
          onBooked={id => {
            setDraft(null)
            navigate(`/bookings/${id}`)
          }}
          onSeriesCreated={seriesId => {
            setDraft(null)
            navigate(`/series/${seriesId}`)
          }}
        />
      )}
    </>
  )
}

/** The week around the chosen day, Sunday to Saturday, one tap each (phone). */
function DayStrip({
  date,
  today,
  onSelect,
}: {
  date: string
  today: string
  onSelect: (date: string) => void
}) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  const first = addLocalDays(date, -weekday)
  const days = Array.from({ length: 7 }, (_, i) => addLocalDays(first, i))
  const fmt = (d: string, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))

  return (
    <div className={s.dayStrip} role="group" aria-label="Week">
      <button
        type="button"
        className={s.stripArrow}
        onClick={() => onSelect(addLocalDays(date, -7))}
        aria-label="Previous week"
      >
        <ChevronLeft size={16} aria-hidden />
      </button>
      {days.map(d => (
        <button
          key={d}
          type="button"
          className={d === date ? `${s.stripDay} ${s.stripDayOn}` : s.stripDay}
          aria-pressed={d === date}
          aria-label={fmt(d, { weekday: 'long', day: 'numeric', month: 'long' }) + (d === today ? ', today' : '')}
          onClick={() => onSelect(d)}
        >
          <span className={s.stripWeekday}>{fmt(d, { weekday: 'short' })}</span>
          <span className={s.stripNumber}>{fmt(d, { day: 'numeric' })}</span>
        </button>
      ))}
      <button
        type="button"
        className={s.stripArrow}
        onClick={() => onSelect(addLocalDays(date, 7))}
        aria-label="Next week"
      >
        <ChevronRight size={16} aria-hidden />
      </button>
    </div>
  )
}

/** "Zanzibar is free now", with the room's facts, above the phone timeline. */
function PhoneRoomBanner({
  room,
  now,
  timezone,
  isToday,
}: {
  room: RoomAvailability
  now: number
  timezone: string
  isToday: boolean
}) {
  const status = isToday ? roomStatus(room, now, timezone) : null
  const facts = [`${room.capacity} ${room.capacity === 1 ? 'person' : 'people'}`, ...room.features.map(f => f.name)]
  const free = status?.kind === 'free'
  return (
    <p className={free ? s.banner : `${s.banner} ${s.bannerPlain}`}>
      <span className={s.bannerStatus}>{status ? `${room.name}: ${status.label}` : room.name}</span>
      <span className={s.bannerFacts}>{facts.join(' · ')}</span>
    </p>
  )
}
