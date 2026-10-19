/**
 * Load test, against a running server.
 *
 *   npm run build && npm start                 # in one terminal
 *   npm run load-test                          # in another
 *   LOAD_URL=https://staging.example.com npm run load-test
 *
 * Measures the three things that would actually hurt in production:
 *
 *   1. The DAY VIEW under read load. It is the hottest query in the product —
 *      every calendar load, every date change — and the index review showed
 *      it is the one that degrades with data volume.
 *   2. CONTENTION on a single slot. The no-overlap guarantee is the core
 *      promise of this application, and a load test is the only place it is
 *      exercised against a real HTTP stack rather than in-process.
 *   3. SUSTAINED write load, so the exclusion constraint and the audit and
 *      outbox writes are measured together rather than in isolation.
 *
 * Deliberately has no dependencies. autocannon and k6 are better tools, but
 * this needs to run on a machine that has just been handed the repository,
 * and a load test nobody can run tells you nothing.
 *
 * NOT for production. It creates bookings and leaves them behind. Point it at
 * a development or staging instance; it refuses an https:// URL by default
 * for exactly that reason.
 *
 * Specification: docs/10-testing.md, NFR-1 and NFR-2.
 */

const BASE = process.env.LOAD_URL ?? 'http://localhost:3000'
const EMAIL = process.env.LOAD_EMAIL ?? 'alice@acme.test'
const PASSWORD = process.env.LOAD_PASSWORD ?? 'Password123!'

/** Targets from NFR-1/NFR-2, so the script can say pass or fail itself. */
const TARGET_P95_READ_MS = 300
const TARGET_P95_WRITE_MS = 1000

interface Timing {
  ms: number
  status: number
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return Math.round(sorted[Math.max(0, i)]! * 10) / 10
}

/**
 * Rate limiting makes a load test from one machine meaningless.
 *
 * The limiter is per-IP and generous for a person (300/min), but a load
 * generator is one IP making thousands, so it trips immediately and
 * everything after that measures the limiter's rejection path. That is the
 * limiter working correctly — and a completely uninformative measurement.
 *
 * So 429s are reported as their own category, and if they dominate the run
 * says the result is invalid and what to do about it, rather than printing a
 * confident FAIL about latency it never measured.
 */
const RATE_LIMITED_THRESHOLD = 0.05

function rateLimitWarning(timings: Timing[]): boolean {
  const limited = timings.filter(t => t.status === 429).length
  if (limited / Math.max(1, timings.length) <= RATE_LIMITED_THRESHOLD) return false

  console.log(
    `\n  ${limited} of ${timings.length} requests were RATE LIMITED (429).\n` +
      '  This measurement is not valid: past the limit you are timing the\n' +
      '  limiter, not the application. The limiter is per-IP and a load\n' +
      '  generator is one IP.\n\n' +
      '  Re-run the server with the limiter off, in development only:\n' +
      '    RATE_LIMIT_DISABLED=true npm start\n' +
      '  (It is refused outright when NODE_ENV=production.)\n',
  )
  return true
}

function summarise(label: string, timings: Timing[], targetP95?: number): boolean {
  // Latency is measured over SERVED requests only. Including a 429 — which
  // is rejected before any work happens — would flatter the numbers.
  const served = timings.filter(t => t.status !== 429)
  const durations = served.map(t => t.ms).sort((a, b) => a - b)
  const ok = timings.filter(t => t.status >= 200 && t.status < 300).length
  const limited = timings.filter(t => t.status === 429).length
  const failed = timings.length - ok - limited
  const p95 = percentile(durations, 95)

  const byStatus = new Map<number, number>()
  for (const t of timings) byStatus.set(t.status, (byStatus.get(t.status) ?? 0) + 1)

  console.log(`\n${label}`)
  console.log(
    `  requests   ${timings.length}  (${ok} ok, ${failed} failed` +
      `${limited ? `, ${limited} rate limited` : ''})`,
  )
  console.log(
    `  latency    p50 ${percentile(durations, 50)}ms   ` +
      `p95 ${p95}ms   p99 ${percentile(durations, 99)}ms   ` +
      `max ${percentile(durations, 100)}ms` +
      `${limited ? '   (served requests only)' : ''}`,
  )
  console.log(
    `  statuses   ${[...byStatus.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([s, n]) => `${s}×${n}`)
      .join('  ')}`,
  )

  const invalid = rateLimitWarning(timings)
  if (targetP95 === undefined) return !invalid
  if (invalid) {
    console.log(`  target     p95 <= ${targetP95}ms  NOT MEASURED`)
    return false
  }

  const within = p95 <= targetP95
  console.log(`  target     p95 <= ${targetP95}ms  ${within ? 'PASS' : 'FAIL'}`)
  return within
}

/** A signed-in client, carrying its cookie and CSRF token. */
interface Client {
  cookie: string
  csrf: string
}

async function signIn(): Promise<Client> {
  const res = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  })
  if (!res.ok) {
    throw new Error(
      `Could not sign in as ${EMAIL} (${res.status}). ` +
        'Seed the database first, or set LOAD_EMAIL and LOAD_PASSWORD.',
    )
  }

  const cookie = (res.headers.getSetCookie?.() ?? [])
    .map(c => c.split(';')[0])
    .join('; ')

  const csrfRes = await fetch(`${BASE}/api/v1/auth/csrf`, { headers: { cookie } })
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string }

  return { cookie, csrf: csrfToken }
}

async function timed(fn: () => Promise<Response>): Promise<Timing> {
  const started = process.hrtime.bigint()
  try {
    const res = await fn()
    // The body must be drained, or the connection is held open and the next
    // request queues behind it — which would measure the wrong thing.
    await res.arrayBuffer()
    return { ms: Number(process.hrtime.bigint() - started) / 1e6, status: res.status }
  } catch {
    return { ms: Number(process.hrtime.bigint() - started) / 1e6, status: 0 }
  }
}

/** Runs `total` tasks with at most `concurrency` in flight. */
async function pool<T>(total: number, concurrency: number, task: (i: number) => Promise<T>): Promise<T[]> {
  const results: T[] = []
  let next = 0
  const workers = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (true) {
      const i = next++
      if (i >= total) return
      results.push(await task(i))
    }
  })
  await Promise.all(workers)
  return results
}

function dayOffset(days: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * The nth weekday from now, skipping Saturday and Sunday.
 *
 * A date that lands on a weekend is refused with 422 by the business-days
 * rule, which is the rule working — but it measures nothing, and reads as a
 * failure of the thing under test. Everything written here has to land on a
 * day the rooms are actually open.
 */
function weekdayOffset(n: number): string {
  const d = new Date()
  let remaining = n
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() + 1)
    const day = d.getUTCDay()
    if (day !== 0 && day !== 6) remaining--
  }
  // The starting day may itself be a weekend when n is 0.
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

async function main(): Promise<void> {
  if (BASE.startsWith('https://') && !process.env.LOAD_ALLOW_HTTPS) {
    throw new Error(
      `Refusing to load-test ${BASE}: it looks like a real deployment, and this script ` +
        'creates bookings and leaves them behind. Set LOAD_ALLOW_HTTPS=1 if you mean it.',
    )
  }

  console.log(`Target: ${BASE}`)
  const client = await signIn()

  const locRes = await fetch(`${BASE}/api/v1/locations`, { headers: { cookie: client.cookie } })
  const locations = ((await locRes.json()) as { data: Array<{ id: string; name: string }> }).data
  const location = locations[0]
  if (!location) throw new Error('No locations. Seed the database first.')

  const roomsRes = await fetch(`${BASE}/api/v1/rooms?locationId=${location.id}`, {
    headers: { cookie: client.cookie },
  })
  const rooms = ((await roomsRes.json()) as { data: Array<{ id: string; name: string }> }).data
  const room = rooms[0]
  if (!room) throw new Error('No rooms. Seed the database first.')

  console.log(`Location: ${location.name}   Room: ${room.name}`)

  let allPassed = true

  // ---- 1. The day view ----------------------------------------------------
  //
  // Measured TWICE, because one number cannot answer both questions.
  //
  // Sequentially, it says how long the query itself takes — which is what
  // NFR-1's latency target is about, and what a single user experiences.
  // Concurrently, it says how the service behaves at a peak, where the figure
  // is dominated by queueing through a finite connection pool rather than by
  // the query.
  //
  // Reporting only the concurrent number makes a perfectly healthy service
  // look as though it missed its target; reporting only the sequential one
  // hides the throughput ceiling entirely.
  const dayView = (i: number) =>
    timed(() =>
      fetch(`${BASE}/api/v1/availability?date=${dayOffset(i % 30)}&locationId=${location.id}`, {
        headers: { cookie: client.cookie },
      }),
    )

  const BASELINE_READS = Number(process.env.LOAD_BASELINE_READS ?? 60)
  const baseline = await pool(BASELINE_READS, 1, dayView)
  allPassed =
    summarise(
      `Day view, one at a time — ${BASELINE_READS} requests, 30 different dates`,
      baseline,
      TARGET_P95_READ_MS,
    ) && allPassed

  const READS = Number(process.env.LOAD_READS ?? 500)
  const READ_CONCURRENCY = Number(process.env.LOAD_READ_CONCURRENCY ?? 25)
  const reads = await pool(READS, READ_CONCURRENCY, dayView)
  // No target: this measures the queue, not the query. What matters is that
  // nothing fails and the tail stays usable.
  summarise(`Day view, ${READ_CONCURRENCY} concurrent — ${READS} requests`, reads)
  console.log('  note       no target: at this concurrency the figure is queueing, not query cost')

  // ---- 2. Contention on one slot -----------------------------------------
  //
  // The core promise: exactly one booking may exist for a room and time. The
  // database decides it, so the only acceptable outcome is one 201 and the
  // rest 409 — never two 201s, and never a 500, which would mean the
  // constraint violation escaped as an unhandled error.
  const CONTENDERS = Number(process.env.LOAD_CONTENDERS ?? 25)

  /*
   * A fresh slot each run.
   *
   * This script creates bookings and leaves them behind, so a fixed slot is
   * taken by the time you run it twice — and the second run reports zero
   * winners and looks like a failure of the guarantee it is testing.
   *
   * The date stays inside the 90-day advance window (BR-V5) and the hour
   * inside ordinary bookable hours, so a miss is a real result and not the
   * rules refusing an impossible time.
   */
  const runSeed = Math.floor(Date.now() / 1000)
  const contestedDate = weekdayOffset(28 + (runSeed % 10))
  /*
   * 06:00–12:00 UTC. The seeded rooms open 08:00–18:00 in their LOCAL zone,
   * and Head Office is UTC+3, so this range sits inside the window with room
   * to spare either side. A load test is not the place to be clever about
   * timezones — it just has to pick a time the rules allow.
   */
  const contestedHour = 6 + (Math.floor(runSeed / 10) % 6)
  const pad2 = (n: number) => String(n).padStart(2, '0')

  const contention = await pool(CONTENDERS, CONTENDERS, i =>
    timed(() =>
      fetch(`${BASE}/api/v1/bookings`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: client.cookie,
          'x-csrf-token': client.csrf,
        },
        body: JSON.stringify({
          roomId: room.id,
          title: `Contender ${i}`,
          startsAt: `${contestedDate}T${pad2(contestedHour)}:00:00.000Z`,
          endsAt: `${contestedDate}T${pad2(contestedHour)}:30:00.000Z`,
        }),
      }),
    ),
  )
  summarise(`Contention — ${CONTENDERS} simultaneous attempts on ONE slot`, contention)

  const created = contention.filter(t => t.status === 201).length
  const conflicts = contention.filter(t => t.status === 409).length
  const errors = contention.filter(t => t.status >= 500 || t.status === 0).length
  const limited = contention.filter(t => t.status === 429).length

  console.log(`  winners    ${created} (must be exactly 1)`)
  console.log(`  conflicts  ${conflicts}`)
  console.log(`  errors     ${errors} (must be 0 — a 500 means the constraint escaped)`)

  if (limited > 0 && created === 0) {
    // Everything was rejected before reaching the booking logic, so the
    // guarantee was never put to the test. Saying FAIL here would be a lie.
    allPassed = false
    console.log('  verdict    NOT MEASURED — every attempt was rate limited')
  } else if (created === 0 && conflicts === contention.length) {
    /*
     * Every attempt lost to a booking that already existed, so there was
     * never a race to win. Almost always a previous run of this script,
     * whose bookings it does not clean up.
     */
    allPassed = false
    console.log(
      `  verdict    NOT MEASURED — ${contestedDate} ${pad2(contestedHour)}:00 was already ` +
        'booked.\n             Cancel it, or re-run (each run picks a different slot).',
    )
  } else if (created !== 1 || errors !== 0) {
    allPassed = false
    console.log('  verdict    FAIL — the no-overlap guarantee did not hold under load')
  } else {
    console.log('  verdict    PASS')
  }

  // ---- 3. Sustained writes ------------------------------------------------
  //
  // Distinct slots, so this measures the write path rather than the conflict
  // path: the constraint, the audit row and the outbox row together.
  const WRITES = Number(process.env.LOAD_WRITES ?? 100)
  const WRITE_CONCURRENCY = Number(process.env.LOAD_WRITE_CONCURRENCY ?? 10)
  /*
   * Spread across several weekdays rather than packed into one.
   *
   * A day only holds so many slots: twenty-four 15-minute bookings fill the
   * 06:00–12:00 UTC window this script uses, and everything past that is
   * refused with 422 for being outside bookable hours. Packing 100 writes
   * into one day meant 72 of them measured the rule rather than the write
   * path — which is the rule working, and a useless measurement.
   */
  const SLOTS_PER_DAY = 24
  const writeDayBase = 2 + (runSeed % 20)

  const writes = await pool(WRITES, WRITE_CONCURRENCY, i => {
    const dayIndex = Math.floor(i / SLOTS_PER_DAY)
    const slotIndex = i % SLOTS_PER_DAY
    const writeDate = weekdayOffset(writeDayBase + dayIndex)

    const minutes = 6 * 60 + slotIndex * 15
    const pad = (n: number) => String(n).padStart(2, '0')
    const start = `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
    const end = `${pad(Math.floor((minutes + 15) / 60))}:${pad((minutes + 15) % 60)}`

    return timed(() =>
      fetch(`${BASE}/api/v1/bookings`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: client.cookie,
          'x-csrf-token': client.csrf,
        },
        body: JSON.stringify({
          roomId: room.id,
          title: `Load ${runSeed}-${i}`,
          startsAt: `${writeDate}T${start}:00.000Z`,
          endsAt: `${writeDate}T${end}:00.000Z`,
        }),
      }),
    )
  })
  allPassed =
    summarise(
      `Writes — ${WRITES} bookings, ${WRITE_CONCURRENCY} concurrent, distinct slots`,
      writes,
      TARGET_P95_WRITE_MS,
    ) && allPassed

  console.log(
    '\n  Note: 422 here means a slot fell outside the room bookable hours, which is the\n' +
      '  rule working. Only 5xx and 0 (no response) are failures of the system.\n',
  )

  console.log(allPassed ? 'All targets met.\n' : 'One or more targets missed — see above.\n')
  if (!allPassed) process.exitCode = 1
}

main().catch((err: unknown) => {
  console.error(`\n${err instanceof Error ? err.message : String(err)}\n`)
  process.exitCode = 1
})
