# 17 — UI upgrade plan

Status: **proposed, not started** · Reference design: the "Book Meeting Room: UI upgrade sample"
canvas (calendar, My bookings, Approvals, Sign in, mobile calendar, mobile booking sheet).

This plan turns that sample into work. It starts with what the sample gets wrong about the real
app, because several things in it cannot be built as drawn.

## 1. Goal and non-goals

**Goal.** A more modern, easier-to-scan interface using the existing brand (green `#1E8238`,
amber `#F3A712`, navy sidebar): clearer room status, a booking panel that does not hide the
calendar, friendlier lists, and a proper phone experience.

**Non-goals.** No change to business rules, the API contract, permissions or the data model. No new
product features unless §3 says so and you approve it.

## 2. What the sample got wrong

Found by reading the code before planning. Each needs a decision or a correction.

| In the sample | In the app | Resolution |
|---|---|---|
| Rooms as **columns**, time running down | The grid is a **horizontal timeline**: rooms are rows, time runs across (`CalendarGrid.tsx` positions blocks with `left` / `width`) | **Decision D1** below |
| A **Week** toggle | There is no week view. The page is day-only | Drop the toggle from v1, or build week view as its own feature. Plan assumes **drop** |
| Approval badges "Outside usual hours", "Longer than 3 hours", "Whole day" | Approval is a **per-room flag** (`requiresApproval`). The app does not record why | Show "This room needs approval" only. Do not invent reasons |
| "Note to requester (optional)" beside both buttons | BR-A4: approving needs no reason, but **rejecting requires 3–500 characters**, quoted to the requester | Reason field appears on Decline and is required there |
| Title area "9 free slots left today" | Not available from any endpoint | Drop. Use room count and "Free now" only |
| Inline `style="…"` throughout | CSP is `style-src 'self'` | Rebuild in CSS modules and tokens (§4, constraint C1) |
| Mobile: one room at a time with chips | `docs/07` §1.6 specifies a **stacked per-room list** on narrow screens | **Decision D2** below |

## 3. Decisions needed before Phase 3

**D1: calendar orientation.** Options:
- **A. Keep rooms-as-rows (horizontal timeline) and restyle it.** Smallest change, scales to 50
  rooms (assumption A1) because rooms stack down the page. Loses the sample's look.
- **B. Rebuild as rooms-as-columns (vertical time).** Matches the sample and Google Calendar's
  resource view. Rewrites `CalendarGrid.tsx` (481 lines) and its CSS (356), the keyboard model, the
  drag-to-select, the now-line, and most of the calendar e2e tests. Needs a horizontal scroll with a
  sticky room header past about 6 rooms.
- **Recommendation: A first.** Ship Phases 1, 2, 4, 5, 6 on the current orientation, then decide on B
  with real screens in hand. Nothing in the other phases depends on B.

**D2: mobile calendar.** The spec's stacked per-room list versus the sample's room chips + a single
timeline. Recommendation: the **stacked list** with each room's status pill on top, because it needs
no new interaction and matches the spec. The sample's chip pattern is the alternative.

**D3: booking panel semantics.** On desktop the booking form becomes a side panel rather than a
modal. Recommendation: keep `role="dialog"` with `aria-modal="false"`, the same accessible name, and
Escape-to-close, so most of the ~30 e2e dialog assertions keep working. On phones it stays a
true modal bottom sheet.

## 4. Constraints that shape the work

- **C1 CSP.** `style-src 'self'`: no `style` attributes in served HTML. React writing `element.style`
  through props is allowed and the grid already relies on it (`e2e/csp.spec.ts` pins this). New styling
  goes in CSS modules; only genuinely dynamic values (block position and size) use style props.
- **C2 Tokens.** Every colour, space and radius resolves to a token in `tokens.css`, with dark mode as
  a redefinition of the same names. The sample's one-off values must become tokens first.
- **C3 Contrast.** WCAG AA is enforced by axe in e2e, in **both** themes (`accessibility.spec.ts`).
  `#F3A712` is a fill only, never text on light backgrounds (`tokens.css` documents the ratios).
- **C4 Spec.** `docs/07-ui-screens.md` is the spec. Type is "three sizes plus a caption"; the sample
  adds a 22 px page title and 13 px controls. Update the doc in the same PR as the code.
- **C5 Tests.** 89 e2e tests and 5 client unit tests must stay green. Many select by role and
  accessible name, so keep names stable; change a name only with its test.
- **C6 Reduced motion.** Any transition honours `prefers-reduced-motion` (already global).

## 5. Phases

Sizes are rough developer-days for one person including tests. Each phase is one pull request and
leaves the app releasable.

### Phase 0: groundwork (0.5 d)
- Save the sample as the reference: export the canvas to PNG into `docs/design/` (small, reviewable).
- Capture baseline screenshots of today's screens so each phase can be compared.
- Add a short "UI upgrade" section to `docs/07-ui-screens.md` listing the decisions D1–D3 once made.

### Phase 1: tokens and primitives (2 d)
Files: `styles/tokens.css`, `components/ui/ui.module.css`, `components/ui/index.tsx`,
`client/tests/tokens.test.ts`.
- Add tokens: `--radius-xl` (16), `--text-xl` (page title), larger control height (42/44), elevated
  panel shadow, status-pill colours (already present; add any missing dark values).
- New primitives: `Chip` (filter/length), `Segmented` (Day/Week-style toggle, reusable for any 2–3
  way choice), `StatusPill`, `Avatar` (initials), `TabList`. Restyle `Button`, `Card`, `Badge`,
  `Input`, `Modal` to the new radii and heights without changing their props.
- Tests: extend the token test (every new token defined in light and dark); axe in both themes.
- Risk: restyling shared primitives touches every screen. Mitigation: props unchanged; compare against
  Phase 0 screenshots.

### Phase 2: app shell and navigation (2 d)

> **Built, with one deviation.** The user card was **not** moved to the bottom of the sidebar. The
> account menu stays in the top bar: on a phone the sidebar is an off-screen drawer, and the test
> helper and real users both need the account menu reachable without opening it. Everything else
> below shipped. The Approvals count (not in the original list) was added because the sample showed it.
Files: `components/layout/AppShell.tsx`, `AppShell.module.css`.
- Sidebar: brand mark, rounded active pill, grouped "Admin" heading, user card pinned at the bottom.
  Keep it dark in both themes (existing rule).
- Phones (≤ 900 px): add a **bottom tab bar** (Calendar, Bookings, Approvals, Account) alongside the
  existing drawer, which keeps Admin and the location switcher. Hide Approvals when the user cannot
  approve.
- Tests: update `mobile.spec.ts` ("navigation collapses into a menu") and tap-target-size checks
  (≥ 44 px) for the tab bar.

### Phase 3: calendar page (3 d with D1 = A, +5–7 d more for B)
**Status: built** on `feat/ui-phase-3`. Deviations from the list below: the pending block shows a
clock icon plus a dashed outline, and its accessible name ends "awaiting approval" (the visible
words would not fit a one-hour block); the status pill and "Free now" appear for today only, since
"free now" is meaningless on another date; the filters are client-side over the day's data, so the
booking dialog still receives every room. Logic is in `components/calendar/roomStatus.ts`
(unit-tested against fixed times) and `e2e/calendar-rooms.spec.ts`.
Files: `pages/CalendarPage.tsx`, `calendar.module.css`, `components/calendar/CalendarGrid.*`,
`hooks/useLocationScope.ts`.
- Header: large date title with location and room count, Today + arrows as one group.
- Filter chips: "Free now", capacity (e.g. 6+), features (the API already filters by capacity and
  features).
- Room header per row: name, capacity, features as icons **with text available to screen readers**,
  and a status pill computed client-side from today's bookings ("Free now", "Free from 10:00",
  "In use until 11:00"). No backend change.
- Booking blocks: soft tint with dark text; **pending approval** as a dashed outline plus the words
  "Awaiting approval" (never colour alone, NFR-5); amber now-marker with its time.
- Skip the Week toggle (see §2).
- Tests: `booking.spec.ts`, `journeys.spec.ts`, `accessibility.spec.ts`, `csp.spec.ts` (selector
  `[class*="bookable"]` may need updating), plus new tests for the status pills (free, in use, free
  later) using a fixed clock.

### Phase 4: booking panel and sheet (3–4 d)
**Status: built** on `feat/ui-phase-4`. `Modal` gained `mode` (`dialog` | `panel` | `sheet`) and a
`container`; `BookingDialog` keeps its logic and conflict handling untouched. Deviations: the guests,
private toggle and description stay behind the existing "Add attendees…" disclosure (the guest tests
rely on it); "Custom" focuses the end-time field rather than opening a new control; the approval note
no longer promises "within 24 hours", which nothing in the system enforces. Also fixed: the approval
note and button followed the room that was clicked, not the one later chosen in the list.
Files: `components/booking/BookingDialog.tsx` (565 lines), `booking.module.css`, `MoveDialog.tsx`,
`GuestField.tsx`, `RecurrenceEditor.tsx`.
- Desktop: render beside the calendar as a panel (D3: non-modal dialog). Selecting a slot opens it;
  the calendar stays interactive. Escape closes, focus moves in on open and returns on close.
- Phone: bottom sheet, modal, drag handle decorative only, a visible Close button (44 px), sticky
  full-width "Confirm booking".
- Content: title, **length chips** (30 min / 1 h / 1.5 h / 2 h, plus a custom option so any valid
  length remains reachable), guest tags, repeat row opening the existing recurrence editor, private
  toggle, and a note stating whether this room needs approval ("No approval needed" or "This room
  needs approval. It stays pending until approved").
- Button copy: "Confirm booking", or "Request booking" when approval is required.
- Conflicts keep BR-C4 behaviour (always offer a way forward). Do not weaken validation messages.
- Tests: update dialog-based e2e only where the container changed; add a phone-viewport test for the
  sheet; keep the recurrence and guest tests unchanged.

### Phase 5: My bookings and Approvals (2–3 d)
**Status: built** on `feat/ui-phase-5`. Deviations, each for a reason: there is **no Repeating tab**,
because no endpoint lists a user's series (it would need a backend change), so repeating rows are
marked with an icon instead; Move / Cancel / Withdraw / Edit series stay on the booking and series
pages, since a row is a link and a button inside a link is invalid; the **Approvals detail panel is
not built**, because each card already shows everything the panel would, and the queue's actions and
e2e are unchanged. `StatusBadge` is now a pill everywhere.
Files: `pages/BookingsPage.tsx` (519 lines), `SeriesPage.tsx`, `pages/admin/ApprovalsPage.tsx`.
- My bookings: Upcoming / Past / Repeating tabs, rows grouped by day with a time column, status pill,
  and Move / Cancel / Withdraw / Edit series actions. Empty state with a link to the calendar.
- Approvals: list plus detail panel. **Decline requires a reason (3–500 characters, BR-A4)**; Approve
  needs none. Keep BR-A8 behaviour (an admin does not queue behind themselves).
- Tests: `approvals.spec.ts`, `past-bookings.spec.ts`, `journeys.spec.ts`.

### Phase 6: sign-in and finishing (1–1.5 d)
**Status: built** on `feat/ui-phase-6`. The split layout lives in `CentredLayout`, so sign in, forgot
password, reset password and accept invitation all share it, with the form now inside a `main`
landmark. The brand is one element placed by the grid in both layouts (the product name must appear
once, `branding.spec.ts`), and the pitch lines make only claims the product keeps. The brand panel
uses `--color-accent` with `--color-on-fill`, so it inverts correctly in dark mode. Reduced motion
was already global (`tokens.css`). The admin screens needed nothing beyond the shared primitives.
Files: `pages/auth/LoginPage.tsx`, `AcceptInvitePage.tsx`, `auth.module.css`, plus the admin screens
for consistency (Rooms, People, Settings, Email log) which only inherit the new primitives.
- Split layout: brand panel on the left (hidden under about 900 px), form on the right.
- Page titles keep the "<Organization> - Book Meeting" format (`branding.spec.ts` guards the old name).
- Final pass: dark mode on every screen, reduced motion, 200 % zoom, keyboard-only walkthrough.

**Total with D1 = A: about 13–15 developer-days.** With D1 = B add 5–7.

## 6. Testing strategy

- Per phase: `npm run typecheck`, `npm run lint`, `npm test`, and the full `npm run test:e2e`.
- Accessibility: axe on every changed screen in light **and** dark (extend `accessibility.spec.ts`
  for the panel, sheet, Approvals and tab bar).
- Mobile project (Pixel 7, 390 px): sheet, tab bar, status pills, no horizontal page scroll.
- Visual: compare against Phase 0 screenshots by eye; no screenshot-diff tooling is added.
- Known flake: the earlier mobile drawer-stacking test was fixed by polling. New tests that sample
  layout during a transition must poll too.

## 7. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Restyled shared primitives change every screen at once | Wide regressions | Phase 1 keeps props identical; screenshots; e2e on every PR |
| Side panel changes focus and keyboard behaviour | Accessibility regressions, broken e2e | D3, explicit focus tests, axe |
| Free-now pills use the browser clock | Wrong status near midnight or across time zones | Compute in the **location's** time zone (the grid already does); tests with a fixed clock |
| Mockup details leak in as features (Week, approval reasons) | Scope creep, fake data | §2 table; reviewers check against it |
| Orientation change (D1 = B) | Large rewrite, long review | Do it last, behind its own PR, only if A looks insufficient |

## 8. Out of scope (separate work if wanted)

Week view; approval reasons; any new admin screens; visual-regression tooling; a rebrand; changing
the colour palette; the no-JavaScript display views (`docs/07` §8), which are server-rendered and
unaffected.

## 9. Acceptance checklist

- [ ] D1, D2, D3 recorded in `docs/07-ui-screens.md`
- [ ] No inline styles in served HTML; `csp.spec.ts` green
- [ ] Every new colour and size is a token, with a dark value
- [ ] axe clean in light and dark on every changed screen
- [ ] Touch targets ≥ 44 px on phones; no horizontal page scroll at 390 px
- [ ] Status is never colour alone; pending is words plus a dashed outline
- [ ] Decline requires a reason; approve does not
- [ ] All unit and e2e tests pass; `docs/07-ui-screens.md` matches what shipped

## 9. Outcome: full match to the mockups (branch `feat/ui-match-design`)

After Phase 6 the built screens still differed from the mockups, so the remaining gap was closed.

- **D1 is now B.** `CalendarGrid` is rooms-as-columns with time running down, a sticky room header
  (name, "12 people · Screen · Video", status pill), a horizontal now line, a draft block while the
  booking panel is open, and a single-room view on phones (week strip, room chips, "Book HH:MM" button).
  Keyboard contract: Up/Down move through time, Left/Right switch room, Shift+Up/Down extend.
- A single click books an hour (clipped to the opening window and the next booking); drags keep their length.
- **Shell:** the desktop top bar is gone; the sidebar carries the brand, location switcher, grouped nav
  (Admin, You) and a user card. The phone keeps its top bar and tab bar.
- **Booking panel/sheet:** room-first heading, length chips, "Change room or time" disclosure,
  Private meeting switch, approval banner, "Confirm booking" / "Request booking".
- **My bookings:** Upcoming / Past / Repeating tabs, day groups, row actions (Move, Cancel or Withdraw,
  Edit series). **Approvals:** request list plus a sticky detail panel.
- **Deliberately not built:** Week view, "free slots left" figures, the approval-reason pills, and the
  optional note on approve. A decline still needs a reason of 3 to 500 characters (BR-A4).
