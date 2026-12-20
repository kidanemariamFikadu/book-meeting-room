# 09 — Configuration & Deployment

## 1. Environment variables

Parsed and validated by Zod in `src/config.ts` at boot. **A missing or malformed required
variable stops the process immediately** with a readable message — the system never starts in a
half-configured state where, for example, email silently does not send.

### Required

| Variable | Example | Notes |
|----------|---------|-------|
| `NODE_ENV` | `production` | `development` \| `test` \| `production` |
| `PORT` | `3000` | |
| `APP_URL` | `https://rooms.acme.com` | Used to build every link in every email. Getting this wrong breaks all of them |
| `DATABASE_URL` | `postgresql://user:pass@host:5432/book_meeting_room` | `file:./dev.db` in development |
| `SESSION_SECRET` | 32+ random bytes, base64 | Rotating it logs everyone out |

### Email

| Variable | Default | Notes |
|----------|---------|-------|
| `MAIL_TRANSPORT` | `smtp` | `smtp` \| `console`. `console` is refused when `NODE_ENV=production` |
| `SMTP_HOST` | | Required when transport is `smtp` |
| `SMTP_PORT` | `587` | |
| `SMTP_SECURE` | `false` | `true` for port 465 implicit TLS |
| `SMTP_USER` / `SMTP_PASS` | | Omit both for an unauthenticated internal relay |
| `MAIL_FROM_NAME` | `Acme Rooms` | |
| `ORG_NAME` | `Acme Corp` | Optional. Shown under the sign-in form, served by the public `GET /api/v1/public` endpoint. Leave empty to show none |
| `MAIL_FROM_ADDRESS` | `rooms@acme.com` | Must be a domain with SPF/DKIM configured |
| `MAIL_REPLY_TO` | | Optional global fallback; booking mail sets the organizer instead |

### Calendar integration ([13](13-calendar-sync.md)) — **NOT IMPLEMENTED**

> **Milestone M4c was skipped (2026-10-18), so none of these settings do anything.** They are
> listed for whoever picks the feature up. **`CALENDAR_SYNC_ENABLED=true` refuses to start the
> server**, rather than booting and silently syncing nothing.
>
> Attendees still receive calendar invitations: see the `.ics` attachments in
> [06-email-notifications.md](06-email-notifications.md), which need no configuration.

| Variable | Default | Notes |
|----------|---------|-------|
| `CALENDAR_SYNC_ENABLED` | `false` | **Must stay `false`.** Setting it `true` aborts startup with "not implemented" |
| `CALENDAR_TOKEN_KEY` | | 32-byte base64 AES-256-GCM key. **Stored outside the database.** Losing it forces every user to reconnect |
| `CALENDAR_TOKEN_KEY_PREVIOUS` | | Second key during rotation, so tokens re-encrypt without reconnection |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | | From Google Cloud Console |
| `GOOGLE_REDIRECT_URI` | `${APP_URL}/api/v1/calendar/callback/google` | Must match the registered URI **exactly** |
| `MICROSOFT_CLIENT_ID` / `MICROSOFT_CLIENT_SECRET` | | From the Entra ID app registration |
| `MICROSOFT_TENANT_ID` | `common` | A specific tenant ID locks sign-in to your organization |
| `MICROSOFT_REDIRECT_URI` | `${APP_URL}/api/v1/calendar/callback/microsoft` | |
| `CALENDAR_WEBHOOK_BASE_URL` | `${APP_URL}` | Must be **publicly reachable over HTTPS** — providers will not deliver to localhost |
| `CALENDAR_SYNC_POLL_MS` | `10000` | Outbound sync worker |
| `CALENDAR_RECONCILE_HOURS` | `6` | Backstop sweep when a webhook is missed |

> **Local development (if the feature is ever built):** webhooks cannot reach `localhost`.
> Use a tunnel (`cloudflared`, `ngrok`) and set `CALENDAR_WEBHOOK_BASE_URL` to the tunnel URL,
> or leave `CALENDAR_SYNC_ENABLED=false` and work against the `.ics` path, which is both the
> default and, today, the only path.

### Recurrence ([12](12-recurrence.md))

| Variable | Default | Notes |
|----------|---------|-------|
| `RECURRENCE_HORIZON_DAYS` | `365` | How far ahead occurrences materialize |
| `RECURRENCE_MAX_OCCURRENCES` | `500` | Hard ceiling per series |

### Optional

| Variable | Default | Notes |
|----------|---------|-------|
| `TZ` | `UTC` | **Leave as UTC.** Display zones come from the data, not the host clock |
| `LOG_LEVEL` | `info` | `debug` \| `info` \| `warn` \| `error` |
| `OUTBOX_POLL_MS` | `15000` | |
| `REMINDER_POLL_MS` | `60000` | |
| `WORKERS_ENABLED` | `true` | Set `false` on extra instances to keep workers single-instance (A6) |
| `TRUST_PROXY` | `1` | Hops to trust for the client IP behind a load balancer |
| `RATE_LIMIT_DISABLED` | `false` | Test use only; refused in production |
| `METRICS_TOKEN` | | Bearer token for `GET /metrics`. Unset, only a signed-in owner can read it. At least 32 random characters |

### Retention and housekeeping

The cleanup worker runs **hourly** (with the other workers, so `WORKERS_ENABLED=false`
disables it too). It does two different jobs:

**Housekeeping** — fixed schedules, not configurable, because nothing would miss these rows:

| Removed | After |
|---------|-------|
| Expired sessions | Immediately once expired |
| Expired auth tokens (invites, password resets) | Immediately once expired |
| Consumed auth tokens | 7 days, so a second click on a reset link still says "already used" rather than "no such token" |
| `SENT` / `FAILED` / `CANCELLED` email rows | 30 days, matching log retention ([08](08-security.md) §8) |

`QUEUED` and `SENDING` rows are **never** swept at any age: the first is work not yet done,
the second may be in flight in another process.

**Retention** — per organization, from `bookingRetentionMonths` (default **24**, decision D8):

- Bookings are selected by **`endsAt`**, not `startsAt` or `createdAt`, so a long or
  rescheduled meeting does not age out early and a meeting booked two years ahead is never
  deleted before it happens.
- Deleting a booking also deletes **its attendee rows** — the external addresses are the
  third-party personal data the boundary exists to remove ([08](08-security.md) §9) — and
  **its email rows regardless of age**, since the payload holds the title and organizer.
- A series is deleted once it is `ENDED` or `CANCELLED` *and* has no occurrences left. An
  `ACTIVE` series is never swept: it is legitimately empty between horizon rolls.
- **`bookingRetentionMonths = 0` disables retention** for that organization.

The **audit log is never swept.** It records who did what, holds no meeting content, and is
deliberately kept longer than the data it describes ([08](08-security.md) §8). If you need it
pruned, do so as a deliberate, separate operation.

> Deletion has no undo. The rules above are pinned by `server/tests/cleanup.test.ts`, which
> tests what must **survive** a pass as carefully as what must go.

### A note on client-side configuration

The React client needs **no environment variables**. It calls `/api/v1/...` relatively, on its
own origin, so there is no API base URL to configure and no build-time branching between
environments. Anything prefixed `VITE_` is **embedded in the JavaScript bundle and publicly
readable** — no secret ever goes there. The one exception is `VITE_DEV_MAILBOX=true`, set only
in development to expose S-21.

`.env.example` ships with every name present and dummy values, so a new developer can copy it
and be running in a minute.

## 2. Local development

```bash
git clone <repo> && cd book-meeting-room
npm install                   # installs all three workspaces: shared, server, client
cp .env.example .env          # defaults use SQLite and the console mailer
npx prisma migrate dev        # create the database and apply migrations
npm run seed                  # demo org, rooms, users, bookings
npm run dev                   # API on :3000, Vite on :5173 — open http://localhost:5173
```

In development there are **two processes**: Express on `:3000` and the Vite dev server on
`:5173`. Vite proxies `/api` to `:3000`, so the browser sees a single origin and session
cookies behave exactly as they will in production. In production there is **one** process
serving both on one port.

Sign in as `owner@acme.test`, `admin@acme.test` or `alice@acme.test`, password
`Password123!`. **No SMTP credentials are needed** — every email the system would send appears
at `http://localhost:5173/dev/emails`, fully rendered, including its `.ics`.

### Scripts

| Script | Does |
|--------|------|
| `npm run dev` | `concurrently`: `dev:server` + `dev:client` |
| `npm run dev:server` | `tsx watch` on `server/`, workers running |
| `npm run dev:client` | `vite` dev server with the `/api` proxy |
| `npm run build` | `build:shared` → `build:client` → `build:server` → `build:email` |
| `npm run build:shared` | `tsc` the shared workspace (must run first — both others import it) |
| `npm run build:client` | `vite build` → `client/dist` |
| `npm run build:server` | `tsc` the server workspace → `server/dist` |
| `npm run build:email` | Compile MJML templates to HTML |
| `npm start` | `node server/dist/index.js` — one process, API + bundle |
| `npm run typecheck` | `tsc --noEmit` across all three workspaces |
| `npm test` | Unit, integration and component tests |
| `npm run test:e2e` | Playwright against a built app |
| `npm run lint` / `npm run format` | ESLint (incl. boundary rules) / Prettier |
| `npm run seed` / `npm run seed:reset` | Seed / wipe and reseed |
| `npm run db:studio` | Prisma Studio |
| `npm run bootstrap-owner` | **Production**: interactively create the first owner account |

Build order matters: `shared/` compiles first because both `client/` and `server/` import its
types and Zod schemas.

### Prod-like local run

`docker compose up` starts PostgreSQL 16 and [Mailpit](https://mailpit.axllent.org/) (an SMTP
server with a web inbox at `:8025`). Point `DATABASE_URL` at the container and
`SMTP_HOST=localhost SMTP_PORT=1025` to exercise the **real** SMTP path, the real exclusion
constraint, and real `.ics` delivery before going anywhere near production.

## 3. Deployment

### Container

The real `Dockerfile` at the repository root supersedes the sketch that used to sit here. It
has five stages: `deps`, `build`, `prod-deps`, `migrate` and `runtime` — `runtime` last, so a
bare `docker build .` produces the server image.

```bash
docker build -t book-meeting-room .                              # the app
docker build --target migrate -t book-meeting-room-migrate .     # the migration job
```

Or the whole stack — PostgreSQL, the migration job, the app and a Caddy reverse proxy that
obtains and renews the TLS certificate automatically:

```bash
cp .env.docker.example .env.docker     # set DOMAIN, APP_URL, POSTGRES_PASSWORD, SESSION_SECRET, SMTP_*
npm run docker:prod:up                 # build + start; migrations run before the app starts
npm run docker:prod:bootstrap          # once: create the organization and first owner (interactive)
npm run docker:prod:logs               # follow the app log
sh scripts/backup.sh                   # compressed pg_dump into ./backups (run it from cron)
```

Only Caddy publishes ports (80, 443). The app and PostgreSQL are reachable on the compose
network only, and `/metrics` is blocked at the proxy. Setting `DOMAIN=localhost` and
`APP_URL=https://localhost` rehearses the whole stack on one machine with a local certificate.
The compose file reads `.env.docker`, not `.env`, so the development file is never picked up.

**One image contains both halves of the monolith.** The built React bundle ships *inside* the
server image: no separate web host, no CDN to configure, and no chance of the client and API
being on mismatched versions.

Four things in that Dockerfile are not decoration, and each was learned by the build failing:

| | Why |
|---|---|
| `binaryTargets` pinned in `schema.prisma`, and `openssl` installed in the **build** stage | Prisma picks its query engine by sniffing the platform at generate time. The slim base image has OpenSSL 3 but not the `openssl` package, so Prisma generated an engine for `debian-openssl-1.1.x`. The image started, connected to nothing, and died with "could not locate the Query Engine" — a failure that only appears when you actually run the image |
| `npm ci --omit=dev --omit=peer`, scoped to the `server` and `shared` workspaces | `@prisma/client` declares the Prisma **CLI** as an optional *peer* dependency, and npm installs optional peers by default — dragging in `effect`, `typescript` and `fast-check`. The client workspace's dependencies are build-time only here: React and Radix are compiled into `client/dist`, and the server never imports them |
| The generated Prisma client copied from the `build` stage | So the runtime image never needs the CLI that generates it |
| `tini` as the entrypoint | Without a real init, PID 1 swallows `SIGTERM` and `docker stop` kills the process instead of letting in-flight requests drain. Verified: shutdown completes in ~1s with exit 0 |

**Migrations are a separate job**, not something the server does on boot. With several
instances starting at once you would get concurrent migrations, and a migration that needs
rolling back wants a human watching rather than a restart loop. In the compose file the app
declares `depends_on: migrate: condition: service_completed_successfully`, so it does not
start if migrations fail.

```bash
docker run --rm -e DATABASE_URL=... book-meeting-room-migrate
```

**The runtime image is deliberately minimal**: no source, no compilers, no `.env`, no test
tooling. It runs as the unprivileged `node` user, and the compose file adds
`read_only: true`, a `tmpfs` for `/tmp`, and `no-new-privileges`. The application holds no
state — everything durable is in PostgreSQL — so a read-only root filesystem costs nothing.

> **Known: the image is larger than it should be** (~837 MB reported, ~528 MB on disk). Over
> 190 MB of that is Prisma's engines and generated client. Reducing it further means either
> Prisma's smaller engine distribution or a distroless base, neither of which was worth
> blocking the deployment on. It is a size problem, not a correctness one.

**Static asset serving** (`server/src/static.ts`): `/assets/*` is served with
`Cache-Control: public, max-age=31536000, immutable` because Vite content-hashes every
filename; `index.html` is served `no-cache`; and any path that is neither `/api/*` nor an
existing file falls back to `index.html` so that deep links such as `/bookings/abc` survive a
hard refresh.

### Deploying to a server

A single Linux host running the Compose stack: PostgreSQL, the migration job, the app (API and
built React site in one container) and Caddy, which terminates TLS. Only Caddy publishes ports.

**Before you start**

- A server with Docker and the Compose plugin; 1 vCPU and 512 MB RAM or more (see Sizing).
- A domain (for example `rooms.example.com`) with a DNS A record pointing at the server. Caddy
  needs it to obtain the certificate.
- Ports 80 and 443 open, in the host firewall and in any cloud security group.
- Real SMTP credentials. The app refuses to start with the console mailer in production.

**First deployment**

1. Get the code onto the server (use a deploy key or token if the repository is private):

   ```bash
   git clone https://github.com/kidanemariamFikadu/book-meeting-room.git
   cd book-meeting-room
   ```

2. Create the configuration. `.env.docker` is git-ignored and never copied into an image:

   ```bash
   cp .env.docker.example .env.docker
   nano .env.docker
   ```

   | Variable | Value |
   |---|---|
   | `DOMAIN` | Public hostname, e.g. `rooms.example.com` |
   | `APP_URL` | `https://` plus the same hostname. Every email link is built from it |
   | `POSTGRES_PASSWORD` | `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"` |
   | `SESSION_SECRET` | `openssl rand -base64 32`. Placeholder-looking values are refused |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM_ADDRESS` | From your mail provider |
   | `METRICS_TOKEN` | Optional, at least 32 characters |

3. Build and start. Migrations run before the app starts, and the app does not start if they fail:

   ```bash
   docker compose --env-file .env.docker -f docker-compose.prod.yml up -d --build
   ```

   The first build takes several minutes. With npm installed, `npm run docker:prod:up` does the same.

4. Create the organization and its first owner, once. The script prompts for the organization
   name, timezone, your name, email and a password, and refuses to run again once an owner exists:

   ```bash
   docker compose --env-file .env.docker -f docker-compose.prod.yml exec app node scripts/bootstrap-owner.ts
   ```

   (`npm run docker:prod:bootstrap` is the shortcut.)

5. Open `https://<your domain>`, sign in as the owner, then add a location and rooms.
   Check the stack with `docker compose --env-file .env.docker -f docker-compose.prod.yml ps` and
   follow the app log with `... logs -f app`.

**Updating**

```bash
git pull
docker compose --env-file .env.docker -f docker-compose.prod.yml up -d --build
```

New migrations are applied automatically before the new app container starts.

**Backups.** Schedule `scripts/backup.sh` from the host's cron and copy `backups/` off the server:

```
0 2 * * * cd /srv/book-meeting-room && sh scripts/backup.sh
```

Restore steps are in section 4. Do not delete the `caddy_data` volume: it holds the certificates,
and re-issuing them can hit Let's Encrypt rate limits.

**Not covered.** This stack assumes one host. A managed PostgreSQL, a load balancer or a second
app container needs changes to the compose file (see `WORKERS_ENABLED` in it for running more
than one app instance). The Let's Encrypt issuance and real SMTP delivery have not been exercised
from this repository; rehearse with `DOMAIN=localhost` first (section 7).

### Start sequence

1. `prisma migrate deploy` applies pending migrations.
2. Configuration is validated; the process exits non-zero on any problem.
3. The database connection is verified.
4. The HTTP listener starts.
5. The workers start if `WORKERS_ENABLED` is true.
6. `/readyz` begins reporting ready.

### Shutdown

On `SIGTERM`: stop accepting connections, let in-flight requests finish (15 s grace), let the
current outbox batch complete, disconnect Prisma, exit. The atomic outbox claim means a
worker killed mid-batch leaves rows in `SENDING`, which are returned to `QUEUED` after 10
minutes — no mail is lost and none is sent twice.

### Reverse proxy

The production compose stack includes Caddy (`deploy/Caddyfile`), which terminates TLS and
sets the forwarding headers itself, with `TRUST_PROXY=1` to match. If you use your own proxy
instead (nginx, a cloud load balancer), it must send `X-Forwarded-For`, `X-Forwarded-Proto` and
`Host`, and `TRUST_PROXY` must equal the number of proxy hops, or the rate limiter will see every
request as coming from the proxy.

### Sizing

For assumption A1 (≤ 500 users, ≤ 50 rooms): 1 vCPU and 512 MB of RAM for the app, plus a small
managed PostgreSQL instance. This is a modest workload; the database will be idle most of the
day.

### Query plans at volume

Reviewed against **140,000 bookings** (roughly three years for eight rooms), by loading
synthetic rows and reading `EXPLAIN (ANALYZE, BUFFERS)`. Two findings, both now fixed by
migration `20261019060444_booking_endsat_indexes`:

| Query | Before | After |
|-------|--------|-------|
| Day view (every calendar load) | 12.8 ms, 1203 buffers | **0.5 ms, 41 buffers** |
| Retention sweep, steady state | full table scan, hourly | **index scan, 4 buffers** |

The cause is worth remembering, because it is easy to reintroduce. Overlap queries ask for
`startsAt < dayEnd AND endsAt > dayStart`. **Only the first range predicate can bound an
index scan**, and `startsAt < dayEnd` is open-ended backwards — so on an index led by
`startsAt` the scan covered the room's entire history and filtered the result. Leading with
`endsAt` bounds it to current and future bookings, which is the small end of the table.

The retention sweep's steady state is finding *nothing* to delete, once a pass has caught up.
Without an index on `endsAt` that is a full table scan every hour, forever — the cost of a
sweep that does nothing was higher than one that does something.

These were measured on a disposable copy of the data; the synthetic rows were removed
afterwards. Re-run the exercise if the access patterns change, and keep
`pg_stat_user_indexes.idx_scan` in mind: an index with no scans is paying write cost for
nothing.

## 4. Backup and restore

| Item | Policy |
|------|--------|
| Database | Nightly `pg_dump` at 02:00, 30 daily retained, plus a monthly kept for 12 months |
| Storage | Off the application host — object storage or a different machine |
| Encryption | Encrypted at rest; the key is not stored alongside the backup |
| Uploads (room photos) | Backed up with the same schedule |
| **Restore rehearsal** | **Quarterly, restoring to a scratch host and signing in.** A backup that has never been restored is a hypothesis, not a backup |
| RPO / RTO | 24 h / 4 h — appropriate for an internal scheduling tool, but confirm it suits you |

Restore drill:

```bash
createdb book_meeting_room_restore_test
pg_restore -d book_meeting_room_restore_test backup-2026-11-04.dump
DATABASE_URL=postgresql://…/book_meeting_room_restore_test npm start
# sign in, open the calendar, open a booking, confirm history is present
```

## 5. Operational runbook

| Symptom | First checks | Likely fix |
|---------|--------------|------------|
| A user got the meeting **twice** in their calendar | Whether the organizer is connected; whether an `.ics` was also sent for that booking | A `useNativeInvites` bug — the single most important thing to get right ([06 §1b](06-email-notifications.md#1b-when-book-meeting-room-does-not-send-email)) |
| Calendar changes stopped flowing in | `calendar_connections.webhook_expires_at`; renewal worker logs | Expired channel. The 6-hourly reconcile should have caught it — check that worker is running |
| A user says their calendar edit "didn't work" | Whether they received `calendar_change_rejected` | Working as designed: the room was taken and Book Meeting Room reverted it ([13 §7](13-calendar-sync.md#7-conflict-resolution-who-wins)) |
| Everyone needs to reconnect their calendar | Whether `CALENDAR_TOKEN_KEY` changed | Restore the previous key, or set it as `CALENDAR_TOKEN_KEY_PREVIOUS` |
| A recurring series is missing future dates | `booking_series.horizon_until`; `SeriesHorizonWorker` logs | The horizon worker is not running, or the series hit the 500-occurrence ceiling |
| A standup shifted by an hour after a clock change | Whether the series stores `dtstart_local` + duration, or a UTC start | A recurrence DST bug — T-120/T-121 should have caught it |
| A location admin cannot act on a booking | `user_location_access` rows; the room's location | Working as designed (BR-L1), or the grant is missing |
| Nobody receives email | `/admin/emails` for `FAILED` rows and `last_error`; `MAIL_TRANSPORT`; SMTP credentials; relay reachability | Fix credentials and use Resend on the failed rows |
| Email is slow | Oldest `QUEUED` age; worker logs; `WORKERS_ENABLED` | Confirm exactly one instance has workers enabled |
| Email lands in spam | SPF, DKIM, DMARC records; sending domain matches `MAIL_FROM_ADDRESS` | Fix DNS; warm the domain gradually |
| "Room already booked" when it looks free | Compare the viewer's timezone with the room's; look for a cancelled-but-visible stale page | Usually a stale page — reload. If genuinely wrong, it is a bug; capture the request ID |
| Times are off by an hour | Host `TZ`; the location's timezone; whether a DST transition just occurred | `TZ` must be `UTC`; fix the location zone |
| Users logged out unexpectedly | Whether `SESSION_SECRET` changed; session table size; recent deploy | Keep the secret stable across deploys |
| Login locked out | `users.locked_until` | Wait 15 minutes, or an owner clears the lock |
| Migration fails on deploy | Migration log; whether a previous deploy half-applied | Restore the pre-migration backup, fix the migration, redeploy |
| High CPU | Slow query log; availability queries over wide ranges | Confirm the indexes in [03](03-data-model.md#5-indexes) exist |

### Monitoring

| Signal | Alert when |
|--------|-----------|
| `/healthz` | Fails twice in a row |
| `/readyz` | Fails for 2 minutes |
| Oldest `QUEUED` outbox row | Older than 5 minutes |
| `FAILED` outbox rows | Any in the last hour |
| HTTP 5xx rate | Above 1% over 5 minutes |
| p95 latency | Above 1 s over 10 minutes |
| Disk | Above 80% |

Every signal above the disk row is served by **`GET /metrics`**, as JSON:

```bash
curl -H "Authorization: Bearer $METRICS_TOKEN" https://rooms.example.com/metrics
```

```json
{ "status": "degraded",
  "concerns": ["oldest queued email 612s old"],
  "uptimeSeconds": 84230,
  "memory": { "rssMb": 118, "heapUsedMb": 61 },
  "http": { "windowSeconds": 300, "requests": 412, "errorRate5xx": 0, "p95Ms": 86 },
  "outbox": { "queued": 3, "sending": 0, "failedLastHour": 0, "oldestQueuedAgeSeconds": 612 } }
```

`status` is `ok` or `degraded`, and `concerns` **names** what is wrong rather than leaving
"degraded" to be investigated from scratch. It is there for a simple uptime checker that can
only read one field; **alert on the numbers**, because a threshold compiled into the
application is one you cannot tune without a deployment.

**Not public.** A monitor authenticates with `METRICS_TOKEN`; a signed-in owner can also read
it. Anyone else gets **404, not 403** — a 403 confirms the endpoint is there, and it reports
when the system is struggling, which is precisely when to push at it.

Two deliberate limits, stated rather than discovered:

- **The HTTP window lives in memory** and resets with the process. It answers "is it healthy
  now", not "what happened on Tuesday". There is no time-series store behind it.
- **Scheduled reminders do not count as a stuck queue.** They sit `QUEUED` on purpose with a
  future `scheduledAt`; including them would show a permanently unhealthy queue and train
  whoever is on call to ignore the alert. `oldestQueuedAgeSeconds` counts only messages
  already due.

This is deliberately **not** a Prometheus client. For one process serving one organization
(A1), a dependency bringing its own registry, exposition format and histogram implementation
is a great deal of machinery to answer six questions. Replace it the day there is a second
process to aggregate across.

## 6. First-run checklist for a new organization

> **Start the IT dependencies early.** Google Workspace app approval and Microsoft tenant admin
> consent have **lead times measured in days or weeks**, and Google may require app
> verification. Begin these during M2, not at launch — they are the most likely cause of a
> slipped date ([13 §6](13-calendar-sync.md#admin-consent)).

1. Deploy with configuration set; confirm `/healthz` and `/readyz`.
2. `npm run bootstrap-owner` to create the first owner account interactively — no seeded
   passwords in production.
3. Sign in; set organization name, timezone, business hours and reminder lead time.
4. Create **locations** — name, address, timezone, country, working days — then room features,
   then rooms. Assign location admins if you run more than one site.
5. Add each location's holiday calendar before anyone books a recurring meeting.
5. Send a test invitation to yourself; confirm the email arrives, looks right, and the link works.
6. Make a test booking; confirm the confirmation email and that the `.ics` opens correctly in
   the organization's calendar client.
7. Move the test booking as an admin; confirm the move email shows before and after, and that
   the calendar entry **updates rather than duplicating**.
8. Cancel it; confirm the cancellation email and that the entry leaves the calendar.
9. Invite the real staff in batches, not all at once — a bad `APP_URL` discovered after 300
   invitations is a bad morning.
10. Confirm backups ran and rehearse one restore.
11. **Calendar sync, last and gradually.** Leave `CALENDAR_SYNC_ENABLED=false` through initial
    rollout so everyone is on the proven `.ics` path. Then enable it and connect **your own**
    calendar first; verify a booking appears, a move updates it in place rather than
    duplicating, and a cancellation removes it. Then a handful of volunteers. Then everyone.
    It can be switched off at any point without anyone losing the ability to book a room.

## 7. Rehearsing the deployment locally

Run the production configuration on your own machine before running it on a
server. It takes a few minutes and it exercises the parts that only exist in
production mode — the boot guards, the static file serving, the real SMTP
transport, and `migrate deploy` against an empty database.

It does **not** touch your development database. The rehearsal gets its own.

```bash
# 1. A throwaway database, separate from the dev one.
docker exec book-meeting-room-postgres psql -U book_meeting_room -d postgres \
  -c "DROP DATABASE IF EXISTS book_meeting_room_prod;" \
  -c "CREATE DATABASE book_meeting_room_prod OWNER book_meeting_room;"

# 2. .env.production — gitignored, so the secret stays local.
#    See the template committed as part of this section's work; the essentials
#    are NODE_ENV=production, a real random SESSION_SECRET, MAIL_TRANSPORT=smtp
#    pointed at Mailpit, DATABASE_URL on book_meeting_room_prod, and PORT=3200 so it
#    does not collide with the dev server (3000) or the e2e suite (3100).

# 3. Build, then create the schema from nothing.
npm run build
npm run db:deploy:prod

# 4. The first owner. Interactive, by design.
npm run bootstrap-owner:prod

# 5. Serve it.
npm run start:prod        # http://localhost:3200
```

Mail goes to Mailpit at <http://localhost:8025>, which is where you read the
invitations the app sends.

### What the rehearsal is actually for

Prove the guards fire. Each of these must refuse to boot, and it is worth
watching them do it once rather than trusting that they would:

```bash
RATE_LIMIT_DISABLED=true  node --env-file=.env.production server/dist/index.js
MAIL_TRANSPORT=console    node --env-file=.env.production server/dist/index.js
APP_URL=http://rooms.example.com node --env-file=.env.production server/dist/index.js
SESSION_SECRET=change-me-to-32-random-bytes-base64 node --env-file=.env.production server/dist/index.js
```

Then confirm what production adds: `curl -sI http://localhost:3200/` should
show `Strict-Transport-Security` (absent in development), and a `style-src`
with no `'unsafe-inline'` (present in development, for Vite).

### Where it differs from a real deployment

The rehearsal runs on `http://localhost`, which the `APP_URL` guard permits
precisely so this is possible. A real deployment is HTTPS, and that is the one
thing this procedure cannot prove for you — along with the backup rehearsal and
the SPF/DKIM/DMARC records, which need the real domain
([08](08-security.md#8-pre-launch-security-checklist)).
