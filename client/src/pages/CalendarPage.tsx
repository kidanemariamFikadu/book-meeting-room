/**
 * The day calendar (S-05) — the landing page and the most-used screen.
 *
 * Specification: docs/07-ui-screens.md.
 */

import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { addLocalDays, dateInZone } from '@book-meeting-room/shared'

import { useDayAvailability } from '../api/hooks.js'
import { usePermissions } from '../auth/AuthProvider.js'
import { BookingDialog, type DraftBooking } from '../components/booking/BookingDialog.js'
import { CalendarGrid, type SlotSelection } from '../components/calendar/CalendarGrid.js'
import {
  featureOptions,
  filterRooms,
  hasActiveFilters,
  LARGE_ROOM_SEATS,
  NO_FILTERS,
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
  PageHeader,
  Skeleton,
  useMediaQuery,
} from '../components/ui/index.js'
import s from './calendar.module.css'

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
   * Filters narrow the rows; they never change the data. The booking dialog
   * still gets every room, so a person can switch to a room the filter hid.
   */
  const [filters, setFilters] = useState<RoomFilters>(NO_FILTERS)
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
      featureIds: f.featureIds.includes(id)
        ? f.featureIds.filter(x => x !== id)
        : [...f.featureIds, id],
    }))

  const setDate = (next: string) => {
    const p = new URLSearchParams(params)
    p.set('date', next)
    setParams(p, { replace: true })
  }

  const onSelect = (sel: SlotSelection) => {
    const room = data?.rooms.find(r => r.roomId === sel.roomId)
    if (!room) return
    setDraft({
      roomId: sel.roomId,
      roomName: room.name,
      start: sel.start,
      end: sel.end,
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

  return (
    <>
      <PageHeader
        title={friendlyDate(date, today)}
        description={`${selected.name} · ${
          data
            ? filtering
              ? `${shown.length} of ${data.rooms.length} rooms`
              : `${data.rooms.length} ${data.rooms.length === 1 ? 'room' : 'rooms'}`
            : 'rooms'
        } · all times ${selected.timezone}`}
        actions={
          <Link to="/find">
            <Button>
              <Search size={15} aria-hidden /> Find a room
            </Button>
          </Link>
        }
      />

      <div className={docked ? s.layoutDocked : s.layout}>
        <div className={s.main}>
          <div className={s.toolbar}>
            <div className={s.nav}>
              <Button
                size="sm"
                onClick={() => setDate(addLocalDays(date, -1))}
                aria-label="Previous day"
              >
                <ChevronLeft size={15} aria-hidden />
              </Button>
              <Button size="sm" onClick={() => setDate(today)} disabled={date === today}>
                Today
              </Button>
              <Button
                size="sm"
                onClick={() => setDate(addLocalDays(date, 1))}
                aria-label="Next day"
              >
                <ChevronRight size={15} aria-hidden />
              </Button>
            </div>

            <input
              type="date"
              className={s.datePicker}
              value={date}
              onChange={e => e.target.value && setDate(e.target.value)}
              aria-label="Choose a date"
            />
          </div>

          {data && data.rooms.length > 0 && (
            <div className={s.filters} role="group" aria-label="Filter rooms">
              {isToday && (
                <Chip
                  selected={filters.freeNow}
                  onClick={() => setFilters(f => ({ ...f, freeNow: !f.freeNow }))}
                >
                  Free now
                </Chip>
              )}
              <Chip
                selected={filters.large}
                onClick={() => setFilters(f => ({ ...f, large: !f.large }))}
              >
                {LARGE_ROOM_SEATS}+ people
              </Chip>
              {features.map(f => (
                <Chip
                  key={f.id}
                  selected={filters.featureIds.includes(f.id)}
                  onClick={() => toggleFeature(f.id)}
                >
                  {f.name}
                </Chip>
              ))}
              {filtering && (
                <Button size="sm" variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
                  Clear filters
                </Button>
              )}
            </div>
          )}

          {error && (
            <ErrorNotice
              title="Could not load the calendar"
              error={error}
              onRetry={() => void refetch()}
            />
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

          {data && data.rooms.length > 0 && shown.length === 0 && (
            <Card>
              <EmptyState
                title="No rooms match these filters"
                description="Try removing one, or clear them to see every room."
                action={<Button onClick={() => setFilters(NO_FILTERS)}>Clear filters</Button>}
              />
            </Card>
          )}

          {data && shown.length > 0 && (
            <CalendarGrid
              data={{ ...data, rooms: shown }}
              onSelect={onSelect}
              onOpenBooking={id => navigate(`/bookings/${id}`)}
            />
          )}
        </div>

        {docked && <aside ref={setSlot} className={s.dock} aria-label="New booking" />}
      </div>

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

/** "Today", "Tomorrow", or a full date — friendlier than a bare ISO string. */
function friendlyDate(date: string, today: string): string {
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
