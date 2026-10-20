# 08 — Security & Privacy

## 1. What this system holds

| Data | Sensitivity | Handling |
|------|-------------|----------|
| Names and work email addresses | Low–moderate (personal data) | Visible to authenticated staff only |
| Password hashes | High | Argon2id; never logged, never returned by any endpoint |
| Session identifiers | High | `HttpOnly`, `Secure`, `SameSite=Lax`; server-side storage |
| Invite and reset tokens | High | Stored hashed; single use; short-lived |
| Meeting titles and descriptions | Moderate — can reveal reorganizations, deals, dismissals | Private-booking flag (BR-P3); never exposed to unauthenticated requests |
| External attendee addresses | Moderate (third-party personal data) | Visible to organizer, attendees and admins only |
| Audit log | Moderate | Admin only; append-only |
| **OAuth calendar tokens** | **Highest in the system** | AES-256-GCM encrypted at rest with a key held separately from the database; never logged; revoked at the provider on disconnect or deactivation ([13 §8](13-calendar-sync.md#8-security)) |
| Attendee RSVP responses | Moderate | Visible to organizer, attendees and admins |

The meeting-title point is worth stating plainly to stakeholders: a room booking system is a
quiet map of what an organization is doing. "Exit interview — J. Smith" in a title that the
whole company can read is a real incident. Hence BR-P3 and the per-booking privacy flag.

## 2. Authentication

| Control | Decision |
|---------|----------|
| Password hashing | Argon2id, memory 19 MiB, iterations 2, parallelism 1 (OWASP minimum), tuned upward if the host allows |
| Password policy | Minimum 12 characters; checked against a common-password list; **no composition rules and no forced rotation** — both are known to produce weaker passwords |
| Login throttling | 5 failures per email per 15 min, 20 per IP per 15 min (FR-1.4) |
| User enumeration | Login, forgot-password and invite-acceptance return identical responses and comparable timings for existing and non-existing accounts. A dummy Argon2 verification runs when no user is found, so the response time does not leak existence |
| Session cookie | `HttpOnly`, `Secure`, `SameSite=Lax`, `__Host-` prefix, no `Domain` attribute |
| Session lifetime | 12 h idle, 30 d absolute |
| Session fixation | Identifier rotated on login and on privilege change |
| Session invalidation | All of a user's sessions are destroyed on password change, password reset, role change and deactivation |
| Token storage | Invite and reset tokens are 256-bit random, compared in constant time, stored as SHA-256, single use, expiring in 72 h and 1 h |
| Multi-factor | Not in v1. Noted as the first security item in the post-v1 backlog |

## 3. Authorization

Enforced in `shared/permissions.ts` — **one file, one function per action**, so the rules can
be read and tested in isolation rather than inferred from scattered `if` statements.

```ts
can(actor, 'booking:cancel', booking) → boolean
```

Because it lives in `shared/`, the **same function** decides what the React UI renders and what
the Express endpoint allows. They cannot disagree. But note the asymmetry that matters:

> **The client's use of `can()` is cosmetic. The server's use of it is the control.**
> A user can edit the JavaScript bundle in their own browser; they cannot edit the server. Every
> endpoint calls `can()` itself, on the server, against the session user — never trusting that
> the client already checked. Test T-60 sweeps every admin endpoint as an employee and expects
> 403 from each.

Three rules that are never broken:

1. **Every query is scoped by `organization_id`**, taken from the session, never from the
   request. A crafted ID for another organization returns 404, not 403 — existence itself is
   not disclosed.
2. **Ownership is verified against the database**, never against a hidden form field. A request
   claiming `organizerId` is ignored unless the caller is an admin.
3. **The UI hiding a control is a convenience, not a control.** Every endpoint re-checks.
4. **Redaction happens on the server.** A private booking the viewer may not see is never sent
   to the browser with its title and then hidden by a component — the API returns "Busy" and
   `organizer: null` (BR-P3, T-111). Data the client should not have must not reach the client.

### 4. Authorization matrix

| Action | Employee | Admin | Owner |
|--------|:--------:|:-----:|:-----:|
| View rooms and availability | ✅ | ✅ | ✅ |
| View own bookings | ✅ | ✅ | ✅ |
| View others' booking details | ✅¹ | ✅ | ✅ |
| Create a booking for self | ✅ | ✅ | ✅ |
| Create a booking for another user | ❌ | ✅ | ✅ |
| Edit own future booking | ✅ | ✅ | ✅ |
| Edit another user's booking | ❌ | ✅ | ✅ |
| Cancel own future booking | ✅ | ✅ | ✅ |
| Cancel another user's booking | ❌ | ✅²⁴ | ✅² |
| Move any booking | ❌ | ✅²⁴ | ✅² |
| Move or cancel **one occurrence** of a series | ❌ | ✅²⁴ | ✅² |
| Edit or cancel an **entire series** | Own only | ✅²⁴ | ✅² |
| Reassign organizer | ❌ | ✅²⁴ | ✅² |
| Create, edit, deactivate **locations** | ❌ | ❌ | ✅ |
| Grant location-scoped admin | ❌ | ❌ | ✅ |
| Connect / disconnect **own** calendar | ✅ | ✅ | ✅ |
| View another user's calendar connection status | ❌ | ✅ (health only, no tokens) | ✅ |
| Map a room to a provider resource | ❌ | ✅⁴ | ✅ |
| Modify a past booking | ❌ | ❌ | ❌ |
| Create, edit, deactivate rooms | ❌ | ✅ | ✅ |
| Manage closures, features, locations | ❌ | ✅ | ✅ |
| View audit log and email log | ❌ | ✅ | ✅ |
| Resend a failed email | ❌ | ✅ | ✅ |
| View utilization reports | ❌ | ✅ | ✅ |
| Invite, deactivate users | ❌ | ❌ | ✅ |
| Change roles | ❌ | ❌ | ✅³ |
| Change organization settings | ❌ | ❌ | ✅ |

¹ Subject to BR-P3: private bookings show as "Busy" to uninvolved employees.
² Requires a written reason, which is emailed to the organizer and stored in the audit log.
³ Cannot change own role; the last owner cannot be demoted (BR-U6, BR-U7).
⁴ **Location-scoped admins only within their assigned locations** (BR-L1, BR-L2). An admin with
no location grants is organization-wide, which keeps the single-site case unchanged.

## 5. Web application controls

| Threat | Control |
|--------|---------|
| **CSRF** | Double-submit token on every state-changing request, plus `SameSite=Lax`. The token is per-session and rotated on login |
| **XSS** | React escapes everything it renders. `dangerouslySetInnerHTML` is banned outright by an ESLint rule with no exceptions — there is no case in this product that needs it. A strict Content-Security-Policy with no `unsafe-inline` and no `unsafe-eval`, which Vite's built output satisfies. **Email templates are the separate risk** and are escaped server-side (see the two rows below) |
| **XSS via browser storage** | There is nothing to steal: the session is an `HttpOnly` cookie, and no token, credential or personal data is written to `localStorage` or `sessionStorage` |
| **SQL injection** | Prisma parameterizes everything. Raw SQL appears only in the overlap-constraint migration, which contains no user input |
| **Clickjacking** | `frame-ancestors 'none'` and `X-Frame-Options: DENY` |
| **MIME sniffing** | `X-Content-Type-Options: nosniff` |
| **Transport** | HTTPS enforced; HSTS with a 1-year max-age once the certificate is stable |
| **Open redirect** | Post-login redirect targets are validated against an allowlist of internal paths |
| **Mass assignment** | Zod schemas use `.strict()`; unknown keys are rejected rather than ignored |
| **IDOR** | Every fetch-by-ID is scoped by organization and then permission-checked (section 3) |
| **Email header injection** | Recipient names and subjects are sanitized of CR/LF before reaching nodemailer |
| **HTML injection in emails** | All template variables — especially the free-text cancellation reason — are HTML-escaped. The reason is user input that an admin types and the organizer reads; it is not trusted |
| **ICS injection** | `.ics` field values are escaped per RFC 5545 (commas, semicolons, backslashes, newlines) |
| **Denial of service** | Rate limits per IP, per session and per action; a 100 KB body limit; a 31-day cap on availability range queries |
| **OAuth token theft** | Encrypted at rest with a key outside the database; minimum scopes; redacted from logs by a tested Pino serializer; revoked at the provider on disconnect ([13 §8](13-calendar-sync.md#8-security)) |
| **Forged webhooks** | Validate Google's channel token and Microsoft's `clientState`; rate-limit and size-cap the endpoints; **never act on the payload** — always re-read state from the provider API (T-151, T-152) |
| **OAuth redirect manipulation** | Exact-match registered redirect URIs; PKCE; `state` bound to the session |
| **Sync loop / runaway writes** | Three independent defences ([13 §5](13-calendar-sync.md#loop-prevention)), each tested separately |
| **Recurrence resource exhaustion** | 500-occurrence and 365-day ceilings enforced server-side before any write (T-132) |
| **Cross-location privilege escalation** | Every admin action re-checks location scope server-side; the move dialog never lists out-of-scope rooms (T-161, T-162) |
| **Dependency risk** | `npm audit` in CI failing on high severity; Dependabot; lockfile committed |
| **Secrets** | Only from environment variables, validated at boot. `.env` is git-ignored; `.env.example` holds names and dummy values only |

## 6. Logging and privacy in logs

- Structured JSON (Pino) with a request ID, user ID, route, status and duration.
- **Never logged:** passwords, password hashes, session identifiers, invite or reset tokens,
  full email bodies.
- Email addresses in logs are partially masked (`a***e@acme.com`) outside the admin email log.
- Full stack traces go to logs only; the user sees a generic message plus the request ID.
- Default log retention 30 days; audit rows are kept far longer and are the record of record.

## 7. Data protection

| Topic | Position |
|-------|----------|
| **Lawful basis** | Legitimate interest of the employer in managing its facilities. Document this if the organization is in a GDPR jurisdiction |
| **Minimization** | Only name, work email, role and timezone are stored about a person. No phone number, no photo, no personal address |
| **Retention** | Bookings 24 months then archived (D8); audit longer; sessions and tokens swept nightly |
| **Subject access** | An owner can export everything the system holds about one user from the admin screens; the audit log covers the rest |
| **Erasure** | A user can be anonymized — name replaced with "Former employee", email tombstoned — while bookings and audit rows survive for operational integrity. Hard deletion of a user with bookings is not offered |
| **External attendees** | Their addresses are third-party personal data. They are stored only on the booking they relate to, and removed with it at the retention boundary |
| **Transfers** | Email passes through whatever relay the organization chooses. Worth confirming where that relay is hosted if there are data-residency requirements |
| **Third-party processing** | With calendar sync enabled, **meeting titles, descriptions and attendee lists are sent to Google or Microsoft**. For most organizations that data already lives there, but it must be stated in the privacy notice, and it is a new processor relationship if your calendars are hosted elsewhere |
| **Cross-border** | Multi-location means staff data may be processed across jurisdictions. Relevant if any location is in the EU/UK and the deployment is not |

## 8. Pre-launch security checklist

- [ ] `.env` is not committed; secrets come only from the environment
- [ ] `SESSION_SECRET` is at least 32 random bytes and unique to this installation
- [ ] HTTPS enforced; HSTS enabled; certificate auto-renewal verified
- [x] CSP active with no `unsafe-inline`; verified with no console violations
      Verified against the running production image: `script-src` and `style-src` are both `'self'`, with no `unsafe-inline`.
- [x] Seed script confirmed to refuse to run with `NODE_ENV=production`
      Verified: `prisma/seed.ts` exits when `NODE_ENV=production`.
- [ ] Default demo accounts absent from the production database
- [x] First owner account created through a one-time bootstrap command, not a seeded password
      `npm run bootstrap-owner` creates the organization and its first owner interactively.
      It refuses once an owner exists, so it cannot quietly mint a second one — which is
      exactly what an attacker with shell access would want. The password is typed, never
      passed as an argument, which would land in shell history, the process list and CI logs.
- [ ] Rate limits verified live, not just in tests
- [x] `npm audit --omit=dev` clean at high and critical
      Verified: **0 high or critical**. Getting there needed nodemailer 6 → 10 (four high
      advisories) and an `overrides` pin of `deepmerge-ts`, reached through the Prisma CLI.

      **One accepted exception, 2 moderate:** `exceljs` depends on `uuid@8`, which carries
      GHSA-w5hq-g745-h8pq — *"missing buffer bounds check in v3/v5/v6 when `buf` is provided"*.
      exceljs calls `v4()` and never passes `buf`, so the vulnerable code path is not
      reachable from here. An `overrides` pin to uuid 11 was attempted and npm did not apply it
      to the nested copy; exceljs itself works fine against uuid 11, so the pin is worth
      retrying when npm resolves it. Re-check this if exceljs ever starts generating v3/v5/v6
      identifiers.
- [ ] Database backups running, and a restore **actually rehearsed** on a scratch host
- [ ] SPF, DKIM and DMARC configured and verified for the sending domain
- [x] Error pages leak no stack traces in production
      Verified against the running production image: errors return `{code, message, requestId}` and nothing more.
- [x] `/dev/emails` and the seed route are disabled outside development
      Verified: `/api/v1/dev/emails` throws NotFound when `config.isProduction`.
- [x] The production client bundle contains no secrets — grep `client/dist` for any `VITE_`
      value that should not be public
      Verified: no `VITE_` strings anywhere in `client/dist`.
- [x] Source maps either not shipped to production, or shipped deliberately and knowingly
      Decided: `sourcemap: 'hidden'` in `client/vite.config.ts`. The maps are built, so a
      production stack trace can be symbolicated from the artifact, but nothing points a
      browser at them and no visitor is handed the client source.
- [x] SPA fallback does not shadow `/api` — an unknown `/api/*` path returns a JSON 404, not
      `index.html`
      Verified against the running production image: `/api/v1/nope` returns a JSON 404.
- [x] An authenticated employee account verified unable to reach any admin endpoint directly by URL
      Covered by end-to-end journey E-10 in `e2e/booking.spec.ts`, and re-checked against the production image: an unauthenticated `/api/v1/admin/users` returns 401.
- [ ] Logs confirmed free of credentials and tokens

## 9. Known limitations of v1

Stated openly so nobody is surprised.

1. **No MFA.** A phished password is full access at that user's level.
2. **No SSO.** One more password for staff to manage; account offboarding is manual.
3. **Admins can read every non-private meeting title.** This is inherent to the move-and-cancel
   capability — you cannot relocate a meeting you cannot see. The audit log is the compensating
   control, and admins should be told their access is logged.
4. **Single-instance assumption.** Running two instances without adding job leases risks
   duplicate reminder emails ([02](02-architecture.md#6-background-workers)).
5. **No anti-automation on login beyond rate limiting.** No CAPTCHA. Acceptable for an internal
   system that is not exposed to the public internet; reconsider if it is.

## 10. Security sweep, 2026-10-20

A deliberate pass over the whole surface rather than the area last worked on, done
after the private-meeting and bulk-invite work. Recorded in full — including what
was examined and found sound, because next time the useful question is not "what
was wrong" but "what has already been looked at, and on what reasoning".

### 10.1 Fixed

**The bulk invite had no meaningful rate limit.** It inherited only the general
API ceiling of 300 requests a minute, and one request invites up to 500 people —
so an owner session could emit a hundred and fifty thousand real invitation
emails in a minute, by malice or by a retry loop. Either way the mail provider
sees an organization sending spam, and a sending reputation takes weeks to
rebuild. There is now an `importLimiter` at 6 requests a minute per user on all
three import endpoints. Preview is included because parsing a two-megabyte
spreadsheet is itself the expensive half of the request.

**The template endpoint had no permission check.** `preview` and `commit` both
check `user:invite`; `buildTemplate` did not, on the reasoning that a blank form
discloses nothing. The form is not blank — it is pre-filled with the
organization's location names, and an employee has no use for the invitation
form at all. Three entry points to one capability should not give two answers
about who may use it; the odd one out is how a gap of this kind is found later
rather than now.

**The development mailbox was open to any signed-in user.** `GET /dev/emails`
returns every message the console mailer captured, for everybody — and
invitations and password resets go through the mailer *directly* rather than
being queued, so their one-time links are in that list and nowhere else. On a
shared development or staging box, any employee could read the owner's reset
link and take the account. Now `ADMIN`, matching the admin screen that is its
only consumer. It remains refused outright in production, which is what confines
the residual exposure — an admin reading an owner's link — to a box running the
console mailer at all.

**CSRF exemptions were matched as prefixes.** Every entry in the exempt list was
tested with `startsWith`, which quietly extends each one to anything sharing its
opening characters: a later `/api/v1/auth/login-with-sso` would have inherited
the exemption without anybody choosing that. Nothing in the app matched by
accident — but the next route added is not covered by that reassurance. The four
auth paths are now exact matches; only the webhook entry is a prefix, which is
what it is for.

### 10.2 Examined and sound

- **Password storage.** Argon2id at the OWASP floor (19 MiB, t=2, p=1), with a
  dummy verification on the no-such-user path so login timing does not reveal
  whether an address is registered.
- **Reset and invitation tokens.** Stored as SHA-256 hashes, compared in
  constant time, single-use, and consumed when a new one of the same purpose is
  issued.
- **Session cookies.** `httpOnly`, `sameSite=lax` (deliberately not `strict`, or
  the cookie is dropped when a user arrives from an emailed invitation link),
  `secure` and the `__Host-` name prefix whenever `APP_URL` is HTTPS, idle
  timeout, rotated on login, stored in PostgreSQL rather than in memory.
- **Headers.** A real CSP with `script-src 'self'` and no inline-script
  allowance — which is why the pre-paint theme script is a served file and not
  an inline one — plus `object-src 'none'`, `frame-ancestors 'none'`, and HSTS
  in production.
- **Organization scoping.** Every service lookup by id is scoped to the actor's
  organization; the bare `update({ where: { id } })` calls each follow an
  org-scoped read.
- **SQL.** One raw query in the whole codebase (`OutboxWorker.claimBatch`), via
  `Prisma.sql` with a constant interpolation.
- **Email rendering.** Every value is escaped at the point of interpolation, so
  a meeting title, a guest name, a rejection reason and a cancellation reason
  cannot carry markup into somebody's inbox.
- **Client-side injection.** No `dangerouslySetInnerHTML`, no `innerHTML`, no
  `eval` anywhere in the client.
- **Production configuration guards.** The server refuses to boot in production
  with rate limiting disabled, with the console mailer, over plaintext HTTP
  (except loopback, which is how the end-to-end suite exercises the real
  static-serving path), or with a placeholder session secret. These were
  previously untested; they are now covered, because a guard that only fires on
  the day of the deployment is a guard nobody has seen work.
- **Dropped security work.** No un-awaited audit writes or session operations —
  a security event lost to a floating promise would be invisible by definition.

### 10.3 Considered and dismissed, with the reasoning

**Formula injection in the generated spreadsheet.** The template writes the
organization's location names into cells, and a location named `=HYPERLINK(...)`
is the classic CSV-injection payload. It does not apply here: the template is
written as `.xlsx`, where a cell's type is explicit in the file, and a string
value is emitted as a string cell that Excel never re-evaluates as a formula.
ExcelJS only produces a formula for `{ formula: ... }`. The app has no CSV
*export* anywhere — CSV is only ever read — so there is no untyped format for a
payload to reach. If a CSV export is ever added, this becomes live again, and
the fix is to prefix any cell beginning `=`, `+`, `-` or `@` with an apostrophe.

**`uuid` advisory GHSA-w5hq-g745-h8pq, reached through exceljs.** Moderate, and
not exploitable here: the missing bounds check applies to v3/v5/v6 when a `buf`
argument is supplied, and exceljs calls `uuidv4()` with no arguments, in one
place, for a conditional-formatting id. `npm audit fix --force` proposes
exceljs@3.4.0 — a downgrade across two major versions, to get a patch for a code
path nothing calls. Not taken. Revisit when exceljs updates its own dependency.

**Decompression bombs in an uploaded spreadsheet.** An `.xlsx` is a zip, so the
2 MB upload ceiling is a ceiling on the *compressed* size; ExcelJS loads the
whole sheet into memory before the row cap is applied. Accepted: the endpoint is
owner-only and now limited to six requests a minute, which bounds the damage to
something a restart recovers from. If the import is ever opened to admins, this
wants a decompressed-size guard rather than a compressed one.

**Worker-trigger endpoints are not organization-scoped.** `POST
/approvals/run-expiry`, `POST /series/roll-horizon` and `POST /emails/flush` are
admin-gated but operate across all organizations. Correct under assumption A1
(one organization per installation) and left alone deliberately: they are
maintenance triggers for a global worker, and scoping them would mean scoping
the worker. **Before any multi-tenant deployment, these three are the first
thing to fix** — they are the only places where an admin's reach is not bounded
by their organization.

### 10.4 Standing constraint discovered during the sweep

**Invitation and password-reset emails must never be routed through the outbox.**
They are sent directly today, and that is load-bearing rather than incidental:
`GET /admin/emails/:id` returns a queued message's rendered body to any admin,
so queueing an invitation would hand every admin the owner's one-time
invitation and reset links — a straightforward admin-to-owner escalation. There
was an open suggestion to move invitations onto the outbox for retry behaviour.
It must not be done without first restricting body access on that endpoint, or
excluding auth templates from it.

### 10.5 Also found, not security

`npm run lint` has never run: `eslint` and `typescript-eslint` are installed and
the script is advertised, but there is no `eslint.config.js` anywhere, and
ESLint 9 requires one. So no lint rule has ever been enforced on this
codebase — including `no-floating-promises`, which is the one that catches
dropped security work of the kind checked by hand above. Two type errors had
also accumulated behind it and are fixed here (a wrong prop name in the room
editor, and `minWorkers`, which Vitest 5 removed). Setting up a lint config is
its own piece of work, not part of this sweep.
