# Book Meeting Room — Guide for the Office Admin

This is for whoever looks after the meeting rooms. It assumes no technical knowledge and
covers the things you will actually do, in roughly the order you will first need them.

If you only read one page, read [Moving and cancelling someone else's
meeting](#moving-and-cancelling-someone-elses-meeting) and
[What Book Meeting Room does not do](#what-book-meeting-room-does-not-do).

---

## Contents

1. [Who can do what](#1-who-can-do-what)
2. [Signing in](#2-signing-in)
3. [Booking a room](#3-booking-a-room)
4. [Moving and cancelling someone else's meeting](#moving-and-cancelling-someone-elses-meeting)
5. [Approving requests](#5-approving-requests)
6. [Closing a room for maintenance](#6-closing-a-room-for-maintenance)
7. [Adding and changing rooms](#7-adding-and-changing-rooms)
8. [Inviting people](#8-inviting-people)
9. [Locations and settings](#9-locations-and-settings)
10. [Checking an email was sent](#10-checking-an-email-was-sent)
11. [What Book Meeting Room does not do](#what-book-meeting-room-does-not-do)
12. [If something looks wrong](#12-if-something-looks-wrong)

---

## 1. Who can do what

There are three kinds of account.

| | Can do |
|---|---|
| **Employee** | Book a room. Change or cancel **their own** bookings. See everyone's bookings on the calendar. |
| **Admin** | Everything an employee can, plus: move and cancel **anyone's** booking, add and change rooms, close rooms, approve requests, see the email log. |
| **Owner** | Everything an admin can, plus: invite people and change their roles, add and remove locations, change organization-wide settings. |

An admin can be limited to **particular locations**. An admin for London sees meetings in Addis
Ababa — they need to, to find a free room — but cannot move or cancel them. An admin with no
locations attached can administer all of them.

You always have at least one owner, and Book Meeting Room will not let you remove the last one. If it
did, nobody could administer anything.

---

## 2. Signing in

Go to the address your IT contact gave you and sign in with your work email and your password.

**You were never sent a password.** You were sent an invitation link, and you chose your own
password when you opened it. Nobody — including IT — can see it.

- **Forgotten it?** Use *Forgot password* on the sign-in page. You get an email with a link.
- **Locked out?** Five wrong passwords in a row locks the account for a short while. Wait, or
  reset the password. This is deliberate: it is what stops someone guessing their way in.
- **Invitation expired?** Ask an owner to invite you again. The new link cancels the old one.

---

## 3. Booking a room

The calendar is the home screen. Each row is a room, and time runs left to right.

1. **Click an empty stretch** in the row for the room you want. You can also drag across
   several slots to book a longer meeting.
2. Give it a **title**. This is what colleagues see on the calendar, so "Interviews" is kinder
   than "Interview — J. Smith".
3. Check the times, then **Confirm booking** (or **Request booking**, for a room that needs approval).

A few things worth knowing:

- **The times are the room's local times.** A room in London shows London time even if you are
  in Addis Ababa. The grid says which zone it is using, under the date.
- **Grey areas are closed** — outside the room's hours, a holiday, or a maintenance closure.
  You cannot book into them, and if you try, you are told why.
- **Someone beat you to it?** You get the clash shown with the nearest free times in that
  room and other rooms free at the same moment. One click takes the alternative; you never
  retype anything.
- **Private meetings.** Open *Add attendees, description and options* and tick **Private booking**.
  Colleagues then see "Busy" instead of your title. Admins still see the title, because they
  need it to move the meeting sensibly.
- **Repeating meetings.** Tick *Repeat this meeting*. You will be shown every date it will
  land on before anything is created, including any that clash, so you can skip those.

### Finding a room when you do not care which

Use **Find a room**. Say when and for how many people, and it lists what is free, smallest
first — so a meeting for two does not take the boardroom.

---

## Moving and cancelling someone else's meeting

This is the part of the job that needs care, so it is the part Book Meeting Room is strictest about.

**You must give a reason, and the reason is sent to the organizer, word for word.**

The reason is not paperwork. Somebody is going to arrive at a room and find their meeting
moved, and the difference between a good day and a bad one is whether the email said
*"Moved to Room C — the boardroom is needed for the board meeting"* or just *"Your meeting
was moved"*.

### To move a meeting

1. Open the meeting, from the calendar or from **Find a room**.
2. **Move**, choose the new room or time.
3. Type the reason. The button stays greyed out until you have.
4. **Move booking**.

The organizer is emailed with the before and after and your reason. Their calendar entry
updates in place — they do not get a second, duplicate invitation.

### To cancel a meeting

Same shape: open it, **Cancel booking**, give a reason, confirm. The slot is free immediately
for anyone else to book.

### What you cannot do

- **Move a meeting into an occupied room.** You are shown the clash instead. Two meetings can
  never hold the same room at the same time — this is enforced by the database itself, not
  just by the screens, so it cannot be worked around.
- **Cancel a meeting that has already finished.** The past is a record, not a plan.
- **Act on another location's rooms**, if you are a location-scoped admin.

> **Your own meetings need no reason.** The reason is only required when you are acting on
> somebody else's booking.

---

## 5. Approving requests

Some rooms — a boardroom, a training room — can be set to need approval. When someone requests
one, it appears under **Admin → Pending approvals**, most urgent first.

- **The slot is held while it waits.** Nobody can book over a pending request, so you are never
  approving something that has quietly been taken.
- **Requests expire**, by default after 24 hours, and sooner if the meeting is nearly due. An
  expired request frees the room and the requester is told. This is what makes holding the slot
  safe to do at all — one forgotten request cannot sterilise your best room.
- You will be **nudged once**, halfway through the window, if nobody has acted.

Three choices on each request:

| | |
|---|---|
| **Approve** | Confirms it. The organizer gets a confirmation and their calendar invitation. |
| **Approve in another room** | Approve and move in one step, when the room they asked for will not do but another will. |
| **Reject…** | Needs a reason, which is sent to them verbatim. The slot frees at once. |

You cannot approve your own request, whatever your role. Somebody else has to.

> An admin booking an approval-required room is **confirmed straight away** — asking yourself
> for permission is theatre.

---

## 6. Closing a room for maintenance

A closure takes a room out of service for a period: decorating, a broken projector, a private
event. It is not a booking — nobody organizes it and nobody is invited.

**Admin → Rooms → Edit** on the room, then the **Closures** section at the bottom.

Give the dates and times, and a **reason**. The reason is shown to anyone who tries to book
during the closure, which is the whole point: *"Air conditioning repair"* answers the question
before they come and ask you.

Two things to expect:

- **If anything is already booked in that period, the closure is refused** and you are told how
  many bookings. Move or cancel them first. Book Meeting Room will not silently cancel meetings for you —
  that would be a very unwelcome surprise for the people in them.
- **Closures cannot overlap** each other in the same room.

Remove a closure with **Remove** beside it, and the room is bookable again immediately.

---

## 7. Adding and changing rooms

**Admin → Rooms**. The list is grouped by location.

### Adding a room

**Add room**, then fill in:

- **Room name** and **Location** — the location decides the timezone the room's times mean.
- **Seats**, used by *Find a room* to suggest the smallest room that fits.
- **Floor** and **Description** — optional, shown when booking.
- **Calendar colour**, to tell rooms apart on the grid. Always shown next to the name, never
  on its own, so it is not the only way to tell them apart.
- **Features** — projector, whiteboard, video conference. People filter by these.
- **Hours** — leave blank and the room follows its location's hours, which follow the
  organization's. Set them only when this room differs.
- **Needs approval** — and optionally who approves it.

A new room appears on the calendar immediately.

### Deactivating versus deleting

**Deactivate** is almost always what you want. The room leaves the calendar and the room
finder, nobody can book it again, and all its history stays. You can turn it back on at any
time.

If the room still has future bookings you are **shown how many and asked again**. Deactivating
does not cancel them — somebody still has to move those meetings.

**Delete** is only possible for a room that has never been booked. Once a room has history,
deleting it would leave records pointing at nothing, so Book Meeting Room refuses and points you at
deactivation instead.

---

## 8. Inviting people

Owners only. **Admin → Users → Invite someone**.

You give a name, an email and a role. **You never set anyone's password** — they get an
invitation link and choose their own.

- **Resend** an invitation if it was missed. The new link cancels the old one.
- **Deactivate** someone who has left. They cannot sign in, and any open session of theirs
  stops working immediately. Their bookings stay, so the record of what happened is intact.
- Changing someone to **Admin** lets them move and cancel anyone's meetings. Attach locations
  if they should only administer some sites.

---

## 9. Locations and settings

Owners only.

**Admin → Locations** — your sites. Each has its own **timezone**, working hours, working days
and public holidays. A location's holidays close every room there for the day, which is what
stops a repeating meeting landing in a shut building.

**Admin → Organization settings** — the defaults everything else inherits: working hours,
shortest and longest meeting, how far ahead people may book, how long before a meeting the
reminder goes out, how long bookings are kept.

Settings work in three layers: **organization → location → room**, each overriding the one
before. Anywhere a value is being inherited rather than set here, the field is blank and reads
*inherited* — so an empty box means "whatever the level above says", not "nothing". Fill it in
only when this room or site genuinely differs.

---

## 10. Checking an email was sent

**Admin → Email log**. Every message Book Meeting Room has tried to send, who it went to, and whether
it arrived.

If something shows as failed, there is a **Resend** button. If a lot of things are failing,
that is for IT — the sending account or the mail server will be the cause, not Book Meeting Room.

---

## What Book Meeting Room does not do

Worth knowing before somebody asks you.

- **Attendees are not emailed.** Only the **organizer** gets email from Book Meeting Room. Invite
  attendees however you normally would — the organizer's confirmation includes a calendar
  attachment they can forward. This is a deliberate setting and can be turned on later.
- **It does not read your calendar.** Book Meeting Room sends calendar attachments, so a booking appears
  in Outlook, Google Calendar or Apple Calendar, and a move or cancellation updates that same
  entry rather than adding another. But it does not look the other way: if someone accepts or
  declines in their own calendar, Book Meeting Room does not know, and if they move the meeting in their
  own calendar the room booking does not move with it. **The room booking in Book Meeting Room is the
  authority on who has the room.**
- **It does not manage anything but rooms.** No catering, no equipment bookings, no visitors,
  no desks.
- **It will not double-book a room**, ever, by any route. That one is a promise.

---

## 12. If something looks wrong

| What you see | What it usually means |
|---|---|
| "That time is outside this room's bookable hours" | The room's hours, or its location's. Check **Edit** on the room. |
| "This room is closed during this time" | A maintenance closure. The reason is in the message. |
| A room has vanished from the calendar | Someone deactivated it. **Admin → Rooms** shows inactive rooms too. |
| Somebody says they got no confirmation | Check **Admin → Email log** for their address before assuming it was not sent. |
| A repeating meeting has fewer dates than expected | Clashes and holidays were skipped. The confirmation email lists the skipped dates. |
| Everything is slow, or you cannot sign in at all | This one is for IT, not for you. |

**Nothing you can do in Book Meeting Room is unrecorded.** Every move, cancellation, approval and room
change is written to an audit log with who did it, when, and the reason they gave. That is
there to protect you as much as anyone: if somebody asks why their meeting moved, there is an
answer.

---

*For how Book Meeting Room is installed, configured and backed up, see
[09-configuration.md](09-configuration.md) — that one is written for IT.*
