/**
 * Creating a booking (S-07), and recovering from a clash (BR-C4).
 *
 * The conflict panel is the point of this component. A 409 is never a dead
 * end: the server returns the nearest free times in the same room and other
 * rooms free at that moment, and each is one click away. The user never
 * retypes anything.
 */

import { AlertTriangle, Check } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { formatInZone, timeInZone } from '@book-meeting-room/shared'

import { ApiError } from '../../api/client.js'
import { useAuth } from '../../auth/AuthProvider.js'
import {
  useCreateBooking,
  useCreateSeries,
  usePreviewSeries,
  useUsers,
  type FreeRoom,
} from '../../api/hooks.js'
import {
  Button,
  Checkbox,
  Chip,
  ErrorNotice,
  Field,
  Input,
  Modal,
  Select,
  StatusPill,
  Textarea,
  useToast,
} from '../ui/index.js'
import { GuestField, type Guest } from './GuestField.js'
import {
  RecurrenceEditor,
  SeriesPreviewDialog,
  defaultRule,
  type RecurrenceValue,
  type SeriesPreviewData,
} from './RecurrenceEditor.js'
import s from './booking.module.css'

export interface DraftBooking {
  roomId: string
  roomName: string
  start: Date
  end: Date
  timezone: string
  requiresApproval?: boolean
  /** Whether anyone but the organizer is emailed (D6). */
  notifyAttendees?: boolean
  /** Whether people from outside the organization may be added at all. */
  allowExternalAttendees?: boolean
}

interface Conflict {
  id: string
  startsAt: string
  endsAt: string
  title?: string
  organizer?: string
}

interface Suggestions {
  sameRoom: Array<{ startsAt: string; endsAt: string }>
  otherRooms: FreeRoom[]
}

/** Lengths offered as one tap. Anything else is reachable through the time fields. */
const LENGTHS: Array<{ minutes: number; label: string }> = [
  { minutes: 30, label: '30 min' },
  { minutes: 60, label: '1 hour' },
  { minutes: 90, label: '1.5 hours' },
  { minutes: 120, label: '2 hours' },
]

export function BookingDialog({
  draft,
  onClose,
  onBooked,
  onSeriesCreated,
  rooms,
  mode = 'dialog',
  container,
}: {
  draft: DraftBooking
  onClose: () => void
  onBooked: (id: string) => void
  onSeriesCreated?: (seriesId: string) => void
  /** Side panel on a desktop calendar, bottom sheet on a phone; see `Modal`. */
  mode?: 'dialog' | 'panel' | 'sheet'
  container?: HTMLElement | null
  /*
   * The whole day view for each room, not just its name: the availability
   * line below needs the bookable windows and the busy blocks to say anything
   * true. See `availability`.
   */
  rooms: Array<{
    roomId: string
    name: string
    /** Whether a booking here waits for an admin. Falls back to the draft's room. */
    requiresApproval?: boolean
    bookableWindows: Array<{ startsAt: string; endsAt: string }>
    busy: Array<{ startsAt: string; endsAt: string }>
  }>
}) {
  const toast = useToast()
  const { user } = useAuth()
  const create = useCreateBooking()
  const { data: directory } = useUsers()

  const [roomId, setRoomId] = useState(draft.roomId)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [isPrivate, setIsPrivate] = useState(false)
  const [attendees, setAttendees] = useState<Guest[]>([])
  const [showMore, setShowMore] = useState(false)
  const [start, setStart] = useState(draft.start)
  const [end, setEnd] = useState(draft.end)

  const [recurrence, setRecurrence] = useState<RecurrenceValue>(() => ({
    enabled: false,
    rule: defaultRule(formatInZone(draft.start, draft.timezone).slice(0, 10)),
  }))
  const [seriesPreview, setSeriesPreview] = useState<SeriesPreviewData | null>(null)

  const previewSeries = usePreviewSeries()
  const createSeries = useCreateSeries()

  const [conflicts, setConflicts] = useState<Conflict[] | null>(null)
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [timeError, setTimeError] = useState<string | null>(null)

  // A fresh draft (a new drag on the grid) clears any previous clash.
  useEffect(() => {
    setRoomId(draft.roomId)
    setStart(draft.start)
    setEnd(draft.end)
    setConflicts(null)
    setSuggestions(null)
    setError(null)
  }, [draft])

  const durationMinutes = Math.round((end.getTime() - start.getTime()) / 60_000)
  const roomName = rooms.find(r => r.roomId === roomId)?.name ?? draft.roomName
  /*
   * Of the room chosen NOW, not the one clicked. Switching rooms in the
   * list used to leave the first room's approval note (and button) in place.
   */
  const requiresApproval =
    rooms.find(r => r.roomId === roomId)?.requiresApproval ?? draft.requiresApproval ?? false
  const endInput = useRef<HTMLInputElement>(null)
  const presetLength = LENGTHS.some(l => l.minutes === durationMinutes)

  const timeLabel = useMemo(
    () =>
      `${timeInZone(start, draft.timezone)} – ${timeInZone(end, draft.timezone)}`,
    [start, end, draft.timezone],
  )

  /*
   * The hint states what the guests will RECEIVE, because that is the part
   * nobody can see. The previous field claimed "in this version only you
   * receive the email" whatever the setting said, which stopped being true
   * the moment attendee email was turned on.
   */
  const guestHint =
    draft.notifyAttendees === false
      ? 'Added to the meeting, but only you are emailed — an owner can change that in Settings.'
      : 'Everyone added is emailed an invitation with a calendar attachment.'

  const startLocal = formatInZone(start, draft.timezone)

  /**
   * Whether the chosen range is actually bookable, as far as the client knows.
   *
   * The line used to read "<room> looks free at <time>" whenever no conflict
   * had come back from the server — but conflicts only arrive after a failed
   * submit, so before the first attempt it asserted availability it had never
   * checked. It would cheerfully claim 07:00 was free in a room that opens at
   * 08:00, and the server would then refuse the booking.
   *
   * This is advisory only: the authoritative answer is the exclusion
   * constraint (BR-T2), which is why a clash can still come back as a 409.
   * But it must not be WRONG, and it must not promise what the server will
   * reject.
   */
  const availability = useMemo((): { ok: boolean; message: string } => {
    const room = rooms.find(r => r.roomId === roomId)
    const from = start.getTime()
    const to = end.getTime()

    if (to <= from) return { ok: false, message: 'The end time is before the start time' }

    // Unknown room: say nothing rather than guess.
    if (!room) return { ok: true, message: `${roomName} may be free at ${timeLabel}` }

    // Half-open intervals throughout, matching BR-T2: a meeting ending at
    // 10:00 does not occupy 10:00.
    const inHours = room.bookableWindows.some(
      w => from >= new Date(w.startsAt).getTime() && to <= new Date(w.endsAt).getTime(),
    )
    if (!inHours) {
      return { ok: false, message: `${roomName} is not open for the whole of ${timeLabel}` }
    }

    const clash = room.busy.find(
      b => from < new Date(b.endsAt).getTime() && to > new Date(b.startsAt).getTime(),
    )
    if (clash) {
      return {
        ok: false,
        message: `${roomName} is already booked from ${timeInZone(new Date(clash.startsAt), draft.timezone)} to ${timeInZone(new Date(clash.endsAt), draft.timezone)}`,
      }
    }

    if (from < Date.now()) return { ok: false, message: 'That start time has already passed' }

    return { ok: true, message: `${roomName} is free at ${timeLabel}` }
  }, [rooms, roomId, roomName, start, end, timeLabel, draft.timezone])

  /** Everything the series endpoints need, derived once. */
  const seriesBody = () => ({
    roomId,
    startsAtLocal: startLocal,
    durationMinutes,
    timezone: draft.timezone,
    recurrence: recurrence.rule,
  })

  async function submit() {
    setError(null)
    setFieldError(null)
    setTimeError(null)

    if (title.trim().length === 0) {
      setFieldError('Please give the meeting a title')
      return
    }

    /*
     * A recurring booking is previewed before anything is written, because
     * some dates in a long series will clash and the user must see which.
     * Creating first and reporting afterwards is how a series quietly misses
     * three weeks (docs/12 section 4).
     */
    if (recurrence.enabled) {
      try {
        setSeriesPreview(await previewSeries.mutateAsync(seriesBody()))
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not check those dates')
      }
      return
    }

    try {
      const result = await create.mutateAsync({
        roomId,
        title: title.trim(),
        description: description.trim() || undefined,
        isPrivate,
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        /*
         * `displayName` is OMITTED when there is no name, not sent as null.
         * The schema accepts a string or nothing; null is neither, and
         * sending it failed the entire booking with "Expected string,
         * received null" — an error about a field the person never filled in.
         */
        attendees: attendees.map(g =>
          g.userId
            ? { userId: g.userId }
            : { email: g.email, ...(g.displayName ? { displayName: g.displayName } : {}) },
        ),
      })
      toast.show(
        result.data.status === 'PENDING_APPROVAL'
          ? 'Request sent — you will hear back once it is approved'
          : `${roomName} booked`,
      )
      onBooked(result.data.id)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflicts((err.details as { conflicts?: Conflict[] })?.conflicts ?? [])
        setSuggestions((err.details as { suggestions?: Suggestions })?.suggestions ?? null)
        return
      }
      if (err instanceof ApiError && err.status === 422) {
        /*
         * Route the message to the field it is actually about.
         *
         * A rule violation — in the past, outside bookable hours, too long —
         * concerns the TIME. Attaching it to the title, as this previously
         * did, left the user staring at "that start time is in the past"
         * underneath their meeting name.
         */
        const fields = Object.entries(err.fields)
        if (fields.length > 0) {
          for (const [field, message] of fields) {
            if (field === 'title') setFieldError(message)
            else setTimeError(message)
          }
        } else {
          setTimeError(err.message)
        }
        return
      }
      setError(err instanceof Error ? err.message : 'Could not create that booking')
    }
  }

  /** Re-books at a suggested time without the user retyping anything. */
  function takeSuggestion(next: { startsAt: string; endsAt: string }, nextRoomId?: string) {
    setStart(new Date(next.startsAt))
    setEnd(new Date(next.endsAt))
    if (nextRoomId) setRoomId(nextRoomId)
    setConflicts(null)
    setSuggestions(null)
  }

  return (
    <Modal
      open
      onOpenChange={open => !open && onClose()}
      title="New booking"
      mode={mode}
      container={container}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={create.isPending || previewSeries.isPending}
            onClick={() => void submit()}
          >
            {recurrence.enabled
              ? 'Check the dates'
              : requiresApproval
                ? 'Request booking'
                : 'Confirm booking'}
          </Button>
        </>
      }
    >
      {error && <ErrorNotice title="Could not book" error={new Error(error)} />}

      {conflicts && (
        <div className={s.conflict} role="alert">
          <p className={s.conflictHead}>
            <AlertTriangle size={15} aria-hidden /> {roomName} is already booked
          </p>
          {conflicts.map(c => (
            <p key={c.id} className={s.conflictItem}>
              {timeInZone(new Date(c.startsAt), draft.timezone)}–
              {timeInZone(new Date(c.endsAt), draft.timezone)} · {c.title ?? 'Busy'}
              {c.organizer ? ` — ${c.organizer}` : ''}
            </p>
          ))}

          {(suggestions?.sameRoom.length || suggestions?.otherRooms.length) && (
            <div className={s.suggestions}>
              <p className={s.suggestHead}>Try instead:</p>

              {suggestions.sameRoom.length > 0 && (
                <div className={s.suggestRow}>
                  <span className={s.suggestLabel}>Same room</span>
                  {suggestions.sameRoom.map(alt => (
                    <Button key={alt.startsAt} size="sm" onClick={() => takeSuggestion(alt)}>
                      {timeInZone(new Date(alt.startsAt), draft.timezone)}–
                      {timeInZone(new Date(alt.endsAt), draft.timezone)}
                    </Button>
                  ))}
                </div>
              )}

              {suggestions.otherRooms.length > 0 && (
                <div className={s.suggestRow}>
                  <span className={s.suggestLabel}>Other rooms at {timeLabel}</span>
                  {suggestions.otherRooms.map(r => (
                    <Button
                      key={r.roomId}
                      size="sm"
                      onClick={() =>
                        takeSuggestion(
                          { startsAt: start.toISOString(), endsAt: end.toISOString() },
                          r.roomId,
                        )
                      }
                    >
                      {r.name} ({r.capacity})
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <Field label="Title" required error={fieldError ?? undefined}>
        <Input
          autoFocus
          value={title}
          onChange={e => setTitle(e.target.value)}
          placeholder="Design review"
        />
      </Field>

      <div className={s.twoCol}>
        <Field label="Room" required>
          <Select value={roomId} onChange={e => setRoomId(e.target.value)}>
            {rooms.map(r => (
              <option key={r.roomId} value={r.roomId}>
                {r.name}
              </option>
            ))}
          </Select>
        </Field>

        <div className={s.lengthField}>
          <span className={s.lengthLabel} id="length-label">
            Length
          </span>
          <div className={s.lengthChips} role="group" aria-labelledby="length-label">
            {LENGTHS.map(l => (
              <Chip
                key={l.minutes}
                touch
                selected={durationMinutes === l.minutes}
                onClick={() => {
                  setEnd(new Date(start.getTime() + l.minutes * 60_000))
                  setTimeError(null)
                }}
              >
                {l.label}
              </Chip>
            ))}
            {/* Not a preset: selected when the times below make some other length. */}
            <Chip touch selected={!presetLength} onClick={() => endInput.current?.focus()}>
              Custom
            </Chip>
          </div>
        </div>

        <Field
          label="When"
          error={timeError ?? undefined}
          hint={`${formatInZone(start, draft.timezone).slice(0, 10)} · ${durationMinutes} minutes`}
        >
          <div className={s.timeRow}>
            <Input
              type="time"
              value={timeInZone(start, draft.timezone)}
              onChange={e => {
                /*
                 * Moving the start DRAGS the end with it, preserving the
                 * duration. Without this, clicking a 10:30 slot and typing
                 * 14:00 leaves the end at 10:45 and the user is told their end
                 * time is before their start — which is their own doing only in
                 * the most literal sense.
                 */
                const nextStart = withTime(start, e.target.value, draft.timezone)
                const duration = end.getTime() - start.getTime()
                setStart(nextStart)
                setEnd(new Date(nextStart.getTime() + duration))
                setTimeError(null)
              }}
            />
            <span className={s.to}>to</span>
            <Input
              ref={endInput}
              type="time"
              value={timeInZone(end, draft.timezone)}
              onChange={e => {
                setEnd(withTime(end, e.target.value, draft.timezone))
                setTimeError(null)
              }}
            />
          </div>
        </Field>
      </div>

      {!conflicts && (
        <p className={availability.ok ? s.availability : s.availabilityWarn}>
          {availability.ok ? (
            <Check size={14} aria-hidden />
          ) : (
            <AlertTriangle size={14} aria-hidden />
          )}{' '}
          {availability.message}
        </p>
      )}

      {/* Said either way: not having to wonder is the point. */}
      <p className={s.approvalNote}>
        {requiresApproval
          ? 'This room needs approval. Your request holds the slot and stays pending until it is approved.'
          : 'No approval needed. The booking is confirmed straight away.'}
      </p>

      <RecurrenceEditor
        value={recurrence}
        startLocalDate={startLocal.slice(0, 10)}
        startLocalTime={startLocal.slice(11, 16)}
        onChange={setRecurrence}
      />

      <button type="button" className={s.disclosure} onClick={() => setShowMore(v => !v)}>
        {showMore ? 'Hide' : 'Add'} attendees, description and options
      </button>

      {showMore && (
        <div className={s.more}>
          <Field label="Description">
            <Textarea
              rows={2}
              value={description}
              onChange={e => setDescription(e.target.value)}
            />
          </Field>

          <Field label="Guests" hint={guestHint}>
            <GuestField
              value={attendees}
              onChange={setAttendees}
              directory={directory ?? []}
              allowExternal={draft.allowExternalAttendees ?? true}
              organizerEmail={user?.email ?? ''}
            />
          </Field>

          <Checkbox
            label="Private booking"
            description="Others see only Busy instead of the title. Admins can still see it, because they need to in order to move it."
            checked={isPrivate}
            onChange={e => setIsPrivate(e.target.checked)}
          />
        </div>
      )}

      {seriesPreview && (
        <SeriesPreviewDialog
          preview={seriesPreview}
          roomName={roomName}
          loading={createSeries.isPending}
          onClose={() => setSeriesPreview(null)}
          onConfirm={async strategy => {
            if (strategy === 'FAIL') {
              // "Change the dates" takes them back to the form rather than
              // attempting a create that is certain to be refused.
              setSeriesPreview(null)
              return
            }
            try {
              const result = await createSeries.mutateAsync({
                ...seriesBody(),
                title: title.trim(),
                description: description.trim() || undefined,
                isPrivate,
                conflictStrategy: 'SKIP',
              })
              toast.show(
                result.skipped.length > 0
                  ? `${result.created} meetings booked, ${result.skipped.length} dates skipped`
                  : `${result.created} meetings booked`,
              )
              setSeriesPreview(null)
              onSeriesCreated?.(result.seriesId)
              onClose()
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Could not create the series')
              setSeriesPreview(null)
            }
          }}
        />
      )}
    </Modal>
  )
}

/**
 * Replaces the wall-clock time while keeping the date, in the room's zone.
 *
 * Done by shifting from the existing instant rather than reconstructing a date,
 * so it stays correct when the browser zone differs from the room's.
 */
function withTime(current: Date, hhmm: string, timeZone: string): Date {
  const [h, m] = hhmm.split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return current
  const [curH, curM] = timeInZone(current, timeZone).split(':').map(Number)
  const deltaMinutes = h! * 60 + m! - (curH! * 60 + curM!)
  return new Date(current.getTime() + deltaMinutes * 60_000)
}

export function StatusBadge({ status }: { status: string }) {
  switch (status) {
    case 'CONFIRMED':
      return <StatusPill tone="success">Confirmed</StatusPill>
    case 'PENDING_APPROVAL':
      return <StatusPill tone="pending">Awaiting approval</StatusPill>
    case 'CANCELLED':
      return <StatusPill tone="neutral">Cancelled</StatusPill>
    case 'REJECTED':
      return <StatusPill tone="danger">Rejected</StatusPill>
    case 'ENDED_EARLY':
      return <StatusPill tone="warning">Ended early</StatusPill>
    default:
      return <StatusPill tone="neutral">{status}</StatusPill>
  }
}
