-- Two indexes leading with `endsAt`, found by reviewing query plans at volume
-- (140k bookings). See the comments on the Booking model in schema.prisma.
--
-- `bookings_roomId_endsAt_idx` is for the day view and the conflict pre-check,
-- which ask for `startsAt < dayEnd AND endsAt > dayStart`. Only the first
-- range predicate can bound an index scan, and `startsAt < dayEnd` is
-- open-ended backwards, so every calendar load was scanning the room's whole
-- history. Measured: 12.8ms and 1203 buffers, down to 0.5ms and 41.
--
-- `bookings_organizationId_endsAt_idx` is for the retention sweep. Its steady
-- state is finding nothing to delete, which without an index is a full table
-- scan every hour, forever.
--
-- NOTE FOR AN EXISTING DEPLOYMENT WITH DATA:
-- `CREATE INDEX` takes a lock that blocks writes to `bookings` for the
-- duration — bookings cannot be made while it builds. On a fresh install the
-- table is empty and this is instantaneous. On a populated one, either accept
-- a short write outage during a quiet window, or create the indexes by hand
-- with `CREATE INDEX CONCURRENTLY` first and then mark this migration applied
-- with `prisma migrate resolve --applied 20261019060444_booking_endsat_indexes`.
-- CONCURRENTLY cannot be used here because Prisma runs each migration inside a
-- transaction.

-- CreateIndex
CREATE INDEX "bookings_roomId_endsAt_idx" ON "bookings"("roomId", "endsAt");

-- CreateIndex
CREATE INDEX "bookings_organizationId_endsAt_idx" ON "bookings"("organizationId", "endsAt");
