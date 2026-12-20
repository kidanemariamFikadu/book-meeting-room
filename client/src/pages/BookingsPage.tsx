/**
 * My bookings (S-09), booking detail (S-08) and the room finder (S-06).
 */

import { ArrowLeft, Clock, MapPin, Plus, Repeat, Search, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import { dateInZone, formatForDisplay, timeInZone } from '@book-meeting-room/shared'

import {
  useBooking,
  useBookings,
  useEndBookingEarly,
  useFindRooms,
  useCreateBooking,
  type BookingDetail,
} from '../api/hooks.js'
import { useCurrentUser, usePermissions } from '../auth/AuthProvider.js'
import { StatusBadge } from '../components/booking/BookingDialog.js'
import { CancelDialog, MoveDialog } from '../components/booking/MoveDialog.js'
import { groupByDay } from '../components/booking/groupByDay.js'
import { useLocationScope } from '../hooks/useLocationScope.js'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNotice,
  Field,
  Input,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
  StatusPill,
  Tabs,
  tabPanelProps,
  useToast,
} from '../components/ui/index.js'
import s from './calendar.module.css'

// ---------------------------------------------------------------------------
// My bookings
// ---------------------------------------------------------------------------

type BookingTab = 'upcoming' | 'past' | 'repeating'

export function MyBookingsPage() {
  const [scope, setScope] = useState<'mine' | 'attending'>('mine')
  const [tab, setTab] = useState<BookingTab>('upcoming')
  const [acting, setActing] = useState<{ kind: 'move' | 'cancel'; booking: BookingDetail } | null>(null)
  const { data, isPending, error, refetch } = useBookings({ scope, status: 'all' })
  const me = useCurrentUser()
  const perms = usePermissions()

  const now = Date.now()
  const upcoming = (data ?? []).filter(b => new Date(b.endsAt).getTime() >= now)
  const past = (data ?? []).filter(b => new Date(b.endsAt).getTime() < now).reverse()
  const repeating = useMemo(() => groupSeries(upcoming), [upcoming])

  if (error) {
    return <ErrorNotice title="Could not load your bookings" error={error} onRetry={() => void refetch()} />
  }

  const list = tab === 'upcoming' ? upcoming : past.slice(0, 25)

  return (
    <>
      <header className={s.header}>
        <div className={s.headerText}>
          <h1 className={s.title}>My bookings</h1>
        </div>
        <Segmented
          label="Whose bookings"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'mine', label: 'Organized by me' },
            { value: 'attending', label: 'I am invited' },
          ]}
        />
        <Link to="/">
          <Button variant="primary">
            <Plus size={16} aria-hidden /> New booking
          </Button>
        </Link>
      </header>

      <Tabs
        label="My bookings"
        idPrefix="my-bookings"
        value={tab}
        onChange={id => setTab(id as BookingTab)}
        tabs={[
          { id: 'upcoming', label: 'Upcoming', count: upcoming.length },
          { id: 'past', label: 'Past' },
          { id: 'repeating', label: 'Repeating', count: repeating.length },
        ]}
      />
      <div {...tabPanelProps('my-bookings', tab)}>
        {isPending && <Skeleton rows={4} />}

        {!isPending && tab !== 'repeating' && list.length === 0 && (
          <Card>
            <EmptyState
              title={tab === 'upcoming' ? 'Nothing coming up' : 'Nothing in the past yet'}
              description={
                scope === 'mine'
                  ? 'Bookings you make will appear here, with everything you need to change or cancel them.'
                  : 'Meetings other people invite you to will appear here.'
              }
              action={
                <Link to="/">
                  <Button variant="primary">Find a room</Button>
                </Link>
              }
            />
          </Card>
        )}

        {tab !== 'repeating' && list.length > 0 && (
          <DayGroups
            bookings={list}
            now={now}
            muted={tab === 'past'}
            canAct={tab === 'upcoming'}
            meId={me.id}
            administers={perms.administers}
            onAct={(kind, booking) => setActing({ kind, booking })}
          />
        )}

        {tab === 'repeating' && !isPending && repeating.length === 0 && (
          <Card>
            <EmptyState
              title="Nothing repeats yet"
              description="Choose Repeat when you book a room, and the whole series is listed here."
            />
          </Card>
        )}

        {tab === 'repeating' && repeating.length > 0 && (
          <div className={s.list}>
            {repeating.map(r => (
              <SeriesRow key={r.seriesId} series={r} />
            ))}
          </div>
        )}

        {tab === 'upcoming' && !isPending && upcoming.length > 0 && (
          <div className={s.endCard}>
            <strong>That is everything coming up.</strong>
            <span>Need a room for another day? Pick a free slot on the calendar.</span>
            <Link to="/">Open the calendar</Link>
          </div>
        )}
      </div>

      {acting?.kind === 'move' && (
        <MoveDialog booking={acting.booking} onClose={() => setActing(null)} onMoved={() => setActing(null)} />
      )}
      {acting?.kind === 'cancel' && (
        <CancelDialog
          booking={acting.booking}
          isOwn={acting.booking.organizer.id === me.id}
          isAdmin={perms.administers(acting.booking.room.location.id)}
          onClose={() => setActing(null)}
          onCancelled={() => setActing(null)}
        />
      )}
    </>
  )
}

/** One entry per series, from the occurrences already loaded: no endpoint lists series. */
function groupSeries(upcoming: BookingDetail[]) {
  const bySeries = new Map<string, BookingDetail[]>()
  for (const b of upcoming) {
    if (!b.seriesId || b.status === 'CANCELLED' || b.status === 'REJECTED') continue
    bySeries.set(b.seriesId, [...(bySeries.get(b.seriesId) ?? []), b])
  }
  return [...bySeries.entries()].map(([seriesId, items]) => ({
    seriesId,
    next: items[0]!,
    remaining: items.length,
  }))
}

function SeriesRow({ series }: { series: { seriesId: string; next: BookingDetail; remaining: number } }) {
  const b = series.next
  const tz = b.room.location.timezone
  return (
    <div className={s.row}>
      <Link to={`/series/${series.seriesId}`} className={s.rowLink}>
        <span className={s.rowSwatch} style={{ background: b.room.colour }} aria-hidden />
        <span className={s.rowMain}>
          <span className={s.rowTitle}>
            {b.title}
            <span className={s.rowRepeat}>
              <Repeat size={12} aria-hidden />
              <span className="visually-hidden">Repeating meeting</span>
            </span>
          </span>
          <span className={s.rowMeta}>
            {b.room.name} · {b.room.location.name} · next{' '}
            {formatForDisplay(new Date(b.startsAt), tz, { withDate: true })}
            {series.remaining > 1 ? ` · ${series.remaining} coming up` : ''}
          </span>
        </span>
      </Link>
      <span className={s.rowActions}>
        <Link to={`/series/${series.seriesId}`} className={s.rowAction}>
          Edit series
        </Link>
      </span>
    </div>
  )
}

/** Rows under a heading per day, so "what is on Thursday" reads at a glance. */
function DayGroups({
  bookings,
  now,
  muted = false,
  canAct = false,
  meId,
  administers,
  onAct,
}: {
  bookings: BookingDetail[]
  now: number
  muted?: boolean
  canAct?: boolean
  meId: string
  administers: (locationId: string) => boolean
  onAct: (kind: 'move' | 'cancel', booking: BookingDetail) => void
}) {
  return (
    <>
      {groupByDay(bookings, now).map(group => (
        <div key={group.date} className={s.dayGroup}>
          <h2 className={s.dayHeading}>{group.heading}</h2>
          <div className={s.list}>
            {group.items.map(b => (
              <BookingRow
                key={b.id}
                booking={b}
                muted={muted}
                actions={canAct ? rowActions(b, meId, administers(b.room.location.id), now) : null}
                onAct={onAct}
              />
            ))}
          </div>
        </div>
      ))}
    </>
  )
}

/**
 * What this person may do to this booking from the list. Mirrors the detail
 * page (and the shared permission matrix, which the server enforces anyway):
 * nothing for a finished, cancelled or in-progress meeting.
 */
function rowActions(b: BookingDetail, meId: string, isAdmin: boolean, now: number) {
  const ended = new Date(b.endsAt).getTime() <= now
  const started = new Date(b.startsAt).getTime() <= now
  const terminal = b.status === 'CANCELLED' || b.status === 'REJECTED'
  const mine = b.organizer.id === meId
  if (terminal || ended) return null
  return {
    move: isAdmin,
    cancel: !started && (mine || isAdmin),
    withdraw: b.status === 'PENDING_APPROVAL' && mine,
    series: b.seriesId,
  }
}

function BookingRow({
  booking,
  muted = false,
  actions,
  onAct,
}: {
  booking: BookingDetail
  muted?: boolean
  actions: ReturnType<typeof rowActions>
  onAct: (kind: 'move' | 'cancel', booking: BookingDetail) => void
}) {
  const tz = booking.room.location.timezone

  /*
   * A meeting that has ended reads "Finished", not "Confirmed".
   *
   * The status alone could not say it: there is no COMPLETED status, by
   * design, because a booking being over is derived from its end time and
   * nothing should have to sweep the table to keep a stored flag true.
   */
  const hasEnded = new Date(booking.endsAt).getTime() <= Date.now()
  const isTerminal = booking.status === 'CANCELLED' || booking.status === 'REJECTED'
  const guests = booking.attendees.length

  return (
    <div className={muted ? `${s.row} ${s.rowMuted}` : s.row}>
      <Link to={`/bookings/${booking.id}`} className={s.rowLink}>
        {/* The day is in the heading above; the row carries the time. */}
        <span className={s.rowTime}>
          <span className={s.rowTimeStart}>{timeInZone(new Date(booking.startsAt), tz)}</span>
          <span className={s.rowMeta}>to {timeInZone(new Date(booking.endsAt), tz)}</span>
        </span>
        <span className={s.rowSwatch} style={{ background: booking.room.colour }} aria-hidden />
        <span className={s.rowMain}>
          <span className={s.rowTitle}>
            {booking.title}
            {booking.seriesId && (
              <span className={s.rowRepeat}>
                <Repeat size={12} aria-hidden />
                <span className="visually-hidden">Repeating meeting</span>
              </span>
            )}
          </span>
          <span className={s.rowMeta}>
            {booking.room.name} · {booking.room.location.name}
            {guests > 0 ? ` · ${guests} ${guests === 1 ? 'guest' : 'guests'}` : ''}
          </span>
        </span>
        {/* A cancelled meeting is cancelled, whenever it was: the status still
            leads. "Finished" only replaces a status that would otherwise read
            as though the meeting were still ahead. */}
        {hasEnded && !isTerminal ? (
          <StatusPill tone="neutral">Finished</StatusPill>
        ) : (
          <StatusBadge status={booking.status} />
        )}
      </Link>

      {actions && (
        <span className={s.rowActions}>
          {actions.move && (
            <button type="button" className={s.rowAction} onClick={() => onAct('move', booking)}>
              Move
            </button>
          )}
          {actions.cancel && (
            <button
              type="button"
              className={s.rowActionDanger}
              onClick={() => onAct('cancel', booking)}
            >
              {actions.withdraw ? 'Withdraw' : 'Cancel'}
            </button>
          )}
          {actions.series && (
            <Link to={`/series/${actions.series}`} className={s.rowAction}>
              Edit series
            </Link>
          )}
        </span>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Booking detail
// ---------------------------------------------------------------------------

export function BookingDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const me = useCurrentUser()
  const perms = usePermissions()
  const toast = useToast()

  const { data: booking, isPending, error } = useBooking(id)
  const endEarly = useEndBookingEarly()

  const [moving, setMoving] = useState(false)
  const [cancelling, setCancelling] = useState(false)

  if (isPending) return <Skeleton rows={5} />
  if (error || !booking) return <ErrorNotice title="Could not load that booking" error={error} />

  const tz = booking.room.location.timezone
  const start = new Date(booking.startsAt)
  const end = new Date(booking.endsAt)
  const now = Date.now()

  const isOrganizer = booking.organizer.id === me.id
  const isAdmin = perms.administers(booking.room.location.id)
  const hasEnded = end.getTime() <= now
  const inProgress = start.getTime() <= now && !hasEnded
  const isTerminal = booking.status === 'CANCELLED' || booking.status === 'REJECTED'

  // Mirrors the shared permission matrix. The server enforces all of this
  // independently; this only decides what to render.
  const canCancel = !isTerminal && !hasEnded && !inProgress && (isOrganizer || isAdmin)
  const canEndEarly = !isTerminal && inProgress && (isOrganizer || isAdmin)
  const canMove = !isTerminal && !hasEnded && isAdmin

  // The viewer's own zone, shown alongside the room's when they differ — a
  // time without its zone is how people dial in an hour late.
  const viewerZone = me.timezone ?? me.homeLocation?.timezone ?? tz
  const showBothZones = viewerZone !== tz

  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => navigate(-1)}>
        <ArrowLeft size={14} aria-hidden /> Back
      </Button>

      <PageHeader
        title={booking.title}
        actions={
          <>
            {canEndEarly && (
              <Button
                onClick={async () => {
                  await endEarly.mutateAsync(booking.id)
                  toast.show('Ended — the room is free for the rest of the slot')
                }}
                loading={endEarly.isPending}
              >
                End now and release the room
              </Button>
            )}
            {canCancel && <Button onClick={() => setCancelling(true)}>Cancel booking</Button>}
            {canMove && (
              <Button variant="primary" onClick={() => setMoving(true)}>
                Move
              </Button>
            )}
          </>
        }
      />

      <Card>
        <div className={s.detailHead}>
          <StatusBadge status={booking.status} />
          {hasEnded && <StatusPill tone="neutral">Finished</StatusPill>}
          {inProgress && <StatusPill tone="warning">In progress</StatusPill>}
          {booking.seriesId && (
            <Link to={`/series/${booking.seriesId}`} className={s.seriesLink}>
              <Repeat size={12} aria-hidden />
              {booking.isException ? 'Changed occurrence of a series' : 'Part of a series'}
            </Link>
          )}
        </div>

        {/* An occurrence that diverges from its rule is worth saying out loud:
            otherwise the detail page looks inconsistent with the series. */}
        {booking.isException && (
          <p className={s.footnote}>
            This date differs from the rest of the series. A later change to the whole series will
            leave it as it is.
          </p>
        )}

        <dl className={s.detailGrid}>
          <div>
            <dt>
              <MapPin size={13} aria-hidden /> Room
            </dt>
            <dd>
              {booking.room.name}
              {booking.room.floor ? `, ${booking.room.floor}` : ''}
              <span className={s.detailSub}>
                {booking.room.location.name}
                {booking.room.location.address ? ` — ${booking.room.location.address}` : ''}
              </span>
            </dd>
          </div>

          <div>
            <dt>
              <Clock size={13} aria-hidden /> When
            </dt>
            <dd>
              {formatForDisplay(start, tz, { withDate: true })} – {timeInZone(end, tz)}
              {showBothZones && (
                <span className={s.detailSub}>
                  {timeInZone(start, viewerZone)} – {timeInZone(end, viewerZone)} your time
                </span>
              )}
            </dd>
          </div>

          <div>
            <dt>
              <Users size={13} aria-hidden /> Organizer
            </dt>
            <dd>
              {booking.organizer.fullName}
              {isOrganizer && <span className={s.detailSub}>That is you</span>}
            </dd>
          </div>

          {booking.attendees.length > 0 && (
            <div>
              <dt>Attendees</dt>
              <dd>{booking.attendees.map(a => a.displayName ?? a.email).join(', ')}</dd>
            </div>
          )}
        </dl>

        {booking.description && <p className={s.description}>{booking.description}</p>}

        {booking.cancellationReason && (
          <div className={s.reason}>
            <strong>Reason given:</strong>
            <blockquote>{booking.cancellationReason}</blockquote>
          </div>
        )}

        {hasEnded && !isTerminal && (
          <p className={s.footnote}>
            This meeting has finished. Past bookings cannot be changed by anyone, which keeps the
            record of what actually happened intact.
          </p>
        )}
      </Card>

      {moving && (
        <MoveDialog booking={booking} onClose={() => setMoving(false)} onMoved={() => setMoving(false)} />
      )}
      {cancelling && (
        <CancelDialog
          booking={booking}
          isOwn={isOrganizer}
          isAdmin={isAdmin}
          onClose={() => setCancelling(false)}
          onCancelled={() => setCancelling(false)}
        />
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// Room finder
// ---------------------------------------------------------------------------

export function FindRoomPage() {
  const navigate = useNavigate()
  const toast = useToast()
  const { selected, locations } = useLocationScope()
  const create = useCreateBooking()

  const tz = selected?.timezone ?? 'UTC'
  const [date, setDate] = useState(() => dateInZone(new Date(), tz))
  const [time, setTime] = useState('09:00')
  const [duration, setDuration] = useState(60)
  const [capacity, setCapacity] = useState(1)
  const [allLocations, setAllLocations] = useState(false)
  const [query, setQuery] = useState<{ startsAt: string; endsAt: string } | null>(null)

  const { data: rooms, isPending } = useFindRooms(
    query
      ? {
          ...query,
          locationId: selected?.id,
          minCapacity: capacity > 1 ? capacity : undefined,
          allLocations,
        }
      : null,
  )

  function search() {
    // Built from a plain local date and time; the server interprets it in the
    // room's own zone, which is the only place that decision belongs.
    const [h, m] = time.split(':').map(Number)
    const base = new Date(`${date}T00:00:00Z`)
    const startsAt = new Date(base.getTime() + (h! * 60 + m!) * 60_000 - tzOffsetMinutes(base, tz) * 60_000)
    setQuery({
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + duration * 60_000).toISOString(),
    })
  }

  return (
    <>
      <PageHeader title="Find a room" description="Search by when you need it and how many people." />

      <Card>
        <div className={s.finder}>
          <Field label="Date">
            <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
          </Field>
          <Field label="From">
            <Input type="time" step={900} value={time} onChange={e => setTime(e.target.value)} />
          </Field>
          <Field label="For">
            <Select value={duration} onChange={e => setDuration(Number(e.target.value))}>
              <option value={30}>30 minutes</option>
              <option value={60}>1 hour</option>
              <option value={90}>1.5 hours</option>
              <option value={120}>2 hours</option>
              <option value={240}>4 hours</option>
            </Select>
          </Field>
          <Field label="People">
            <Input
              type="number"
              min={1}
              value={capacity}
              onChange={e => setCapacity(Number(e.target.value))}
            />
          </Field>
          <Button variant="primary" onClick={search}>
            <Search size={15} aria-hidden /> Search
          </Button>
        </div>

        {locations.length > 1 && (
          <label className={s.allLocations}>
            <input
              type="checkbox"
              checked={allLocations}
              onChange={e => setAllLocations(e.target.checked)}
            />
            Search every location, not just {selected?.name}
          </label>
        )}
      </Card>

      {query && isPending && <Skeleton rows={3} />}

      {query && !isPending && (rooms ?? []).length === 0 && (
        <Card>
          <EmptyState
            title="Nothing free then"
            description="Every room is either booked or outside its bookable hours at that time. Try a different time, or widen the search to other locations."
          />
        </Card>
      )}

      {(rooms ?? []).length > 0 && (
        <section className={s.section}>
          <h2 className={s.sectionTitle}>
            {rooms!.length} {rooms!.length === 1 ? 'room is' : 'rooms are'} free
            <span className={s.sectionHint}>Smallest first, so a pair does not take the boardroom</span>
          </h2>

          <div className={s.list}>
            {rooms!.map(room => (
              <div key={room.roomId} className={s.row}>
                <span className={s.rowSwatch} style={{ background: room.colour }} aria-hidden />
                <span className={s.rowMain}>
                  <span className={s.rowTitle}>
                    {room.name}
                    {room.requiresApproval && (
                      <>
                        {' '}
                        <Badge tone="pending">needs approval</Badge>
                      </>
                    )}
                  </span>
                  <span className={s.rowMeta}>
                    {room.capacity} seats
                    {room.floor ? ` · ${room.floor}` : ''} · {room.locationName}
                    {room.features.length > 0 ? ` · ${room.features.map(f => f.name).join(', ')}` : ''}
                  </span>
                </span>
                <Button
                  variant="primary"
                  size="sm"
                  loading={create.isPending}
                  onClick={async () => {
                    if (!query) return
                    try {
                      const result = await create.mutateAsync({
                        roomId: room.roomId,
                        title: 'Meeting',
                        startsAt: query.startsAt,
                        endsAt: query.endsAt,
                      })
                      toast.show(`${room.name} booked`)
                      navigate(`/bookings/${result.data.id}`)
                    } catch (err) {
                      toast.show(
                        err instanceof Error ? err.message : 'Could not book that room',
                        'error',
                      )
                    }
                  }}
                >
                  Book {time}
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  )
}

/** Offset of a zone at an instant, in minutes east of UTC. */
function tzOffsetMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(instant)
  const get = (t: string) => Number(parts.find(p => p.type === t)?.value ?? '0')
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'))
  return Math.round((asUtc - instant.getTime()) / 60_000)
}
