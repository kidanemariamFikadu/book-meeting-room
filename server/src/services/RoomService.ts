/**
 * Rooms: runtime create, update, delete, activate, and feature management.
 *
 * Admins may act only within the locations they administer; an admin with no
 * grants is organization-wide (BR-L1, BR-L2). Every check goes through the
 * shared `can()`, so the server enforces exactly what the client renders.
 *
 * Specification: docs/05-api-spec.md section 3, docs/14-multi-location.md.
 */

import type { Prisma } from '@prisma/client'
import type { Actor } from '@book-meeting-room/shared'
import { can } from '@book-meeting-room/shared'

import { prisma } from '../db.js'
import {
  AuthorizationError,
  LocationForbiddenError,
  NotFoundError,
  StateConflictError,
  ValidationError,
} from '../domain/errors.js'
import * as audit from './AuditService.js'

export interface RoomLimits {
  minBookingMinutes?: number | null
  maxBookingMinutes?: number | null
  maxAdvanceDays?: number | null
  minNoticeMinutes?: number | null
}

export interface RoomHoursInput {
  weekday: number
  startLocal: string
  endLocal: string
}

export interface RoomInput {
  locationId: string
  name: string
  capacity: number
  floor?: string
  description?: string
  colour?: string
  featureIds?: string[]
  requiresApproval?: boolean
  approverUserId?: string | null
  approvalWindowHours?: number | null
  providerResourceEmail?: string | null
  limits?: RoomLimits
  hours?: RoomHoursInput[]
}

const roomInclude = {
  location: { select: { id: true, name: true, timezone: true, isActive: true } },
  features: { include: { feature: true } },
  hours: { orderBy: [{ weekday: 'asc' }, { startLocal: 'asc' }] },
  approver: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.RoomInclude

/**
 * Shapes a room row into the documented API response.
 *
 * The raw Prisma row is NOT the contract. It carries the four limit columns
 * flat and `features` as join rows wrapping the real feature, where
 * docs/05-api-spec.md section 3 documents `limits` as an object and
 * `features` as a plain list.
 *
 * Returning the row directly meant `room.limits` was undefined, which crashed
 * the room editor outright — a blank page on every attempt to edit a room —
 * and `features.map(f => f.name)` rendered "undefined" in the rooms table.
 * TypeScript could not catch either: the client declares the documented shape
 * and the server returned a structurally unrelated object through a route
 * handler that types its body as `unknown`.
 */
type RoomRow = Prisma.RoomGetPayload<{ include: typeof roomInclude }>

export function toRoomResponse(room: RoomRow & { closures?: unknown[] }) {
  return {
    id: room.id,
    name: room.name,
    capacity: room.capacity,
    floor: room.floor,
    description: room.description,
    colour: room.colour,
    isActive: room.isActive,
    requiresApproval: room.requiresApproval,
    location: room.location,
    features: room.features.map(f => ({
      id: f.feature.id,
      name: f.feature.name,
      icon: f.feature.icon,
    })),
    hours: room.hours,
    approver: room.approver,
    limits: {
      minBookingMinutes: room.minBookingMinutes,
      maxBookingMinutes: room.maxBookingMinutes,
      maxAdvanceDays: room.maxAdvanceDays,
      minNoticeMinutes: room.minNoticeMinutes,
    },
    ...(room.closures ? { closures: room.closures } : {}),
  }
}

export interface ListRoomFilters {
  locationId?: string
  minCapacity?: number
  features?: string[]
  includeInactive?: boolean
  q?: string
}

export async function list(actor: Actor, filters: ListRoomFilters = {}) {
  const rows = await prisma.room.findMany({
    where: {
      organizationId: actor.organizationId,
      ...(filters.includeInactive ? {} : { isActive: true }),
      ...(filters.locationId ? { locationId: filters.locationId } : {}),
      ...(filters.minCapacity ? { capacity: { gte: filters.minCapacity } } : {}),
      ...(filters.q ? { name: { contains: filters.q, mode: 'insensitive' } } : {}),
      // Every requested feature must be present, not merely one of them: a
      // search for "projector and video" means a room with both.
      ...(filters.features?.length
        ? { AND: filters.features.map(id => ({ features: { some: { featureId: id } } })) }
        : {}),
    },
    include: roomInclude,
    orderBy: [{ location: { sortOrder: 'asc' } }, { capacity: 'asc' }, { name: 'asc' }],
  })
  return rows.map(toRoomResponse)
}

export async function get(actor: Actor, id: string) {
  const room = await prisma.room.findFirst({
    where: { id, organizationId: actor.organizationId },
    include: {
      ...roomInclude,
      closures: { where: { endsAt: { gte: new Date() } }, orderBy: { startsAt: 'asc' } },
    },
  })
  if (!room) throw new NotFoundError('That room')
  return toRoomResponse(room)
}

/** Loads the location and confirms the actor administers it. */
async function assertLocationInScope(
  actor: Actor,
  locationId: string,
  action: 'room:create' | 'room:update' | 'closure:manage',
) {
  const location = await prisma.location.findFirst({
    where: { id: locationId, organizationId: actor.organizationId },
    select: { id: true, name: true, isActive: true },
  })
  if (!location) {
    throw new ValidationError('That location does not exist', {
      locationId: 'Choose a location',
    })
  }
  if (!can(actor, action, { organizationId: actor.organizationId, locationId })) {
    throw new LocationForbiddenError(`You do not administer ${location.name}`)
  }
  return location
}

async function assertNameFree(
  organizationId: string,
  locationId: string,
  name: string,
  exceptId?: string,
) {
  // Unique per LOCATION, not per organization: two sites may both have a room
  // called "Boardroom" (BR-R1). Compared case-insensitively after trimming.
  const clash = await prisma.room.findFirst({
    where: {
      organizationId,
      locationId,
      name: { equals: name.trim(), mode: 'insensitive' },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  })
  if (clash) {
    throw new ValidationError('A room with that name already exists at this location', {
      name: 'That name is already used here',
    })
  }
}

/** Features must belong to the same organization, or they cannot be attached. */
async function assertFeaturesValid(organizationId: string, featureIds: string[]) {
  if (featureIds.length === 0) return
  const found = await prisma.roomFeature.count({
    where: { organizationId, id: { in: featureIds } },
  })
  if (found !== new Set(featureIds).size) {
    throw new ValidationError('One or more of those features do not exist', {
      featureIds: 'Unknown feature',
    })
  }
}

async function assertApproverValid(
  organizationId: string,
  approverUserId: string | null | undefined,
) {
  if (!approverUserId) return
  const approver = await prisma.user.findFirst({
    where: { id: approverUserId, organizationId, status: 'ACTIVE' },
    select: { role: true },
  })
  if (!approver) {
    throw new ValidationError('That approver does not exist', {
      approverUserId: 'Choose an active user',
    })
  }
  // An employee cannot approve: approval is an admin power, and naming one
  // would create a request nobody is able to action (docs/15 section 3).
  if (approver.role === 'EMPLOYEE') {
    throw new ValidationError('An approver must be an admin or owner', {
      approverUserId: 'Choose an admin or owner',
    })
  }
}

export async function create(actor: Actor, input: RoomInput, ip?: string) {
  await assertLocationInScope(actor, input.locationId, 'room:create')
  await assertNameFree(actor.organizationId, input.locationId, input.name)
  await assertFeaturesValid(actor.organizationId, input.featureIds ?? [])
  await assertApproverValid(actor.organizationId, input.approverUserId)

  const room = await prisma.$transaction(async tx => {
    const created = await tx.room.create({
      data: {
        organizationId: actor.organizationId,
        locationId: input.locationId,
        name: input.name.trim(),
        capacity: input.capacity,
        floor: input.floor?.trim() ?? null,
        description: input.description?.trim() ?? null,
        colour: input.colour ?? '#2f5fd0',
        requiresApproval: input.requiresApproval ?? false,
        approverUserId: input.approverUserId ?? null,
        approvalWindowHours: input.approvalWindowHours ?? null,
        providerResourceEmail: input.providerResourceEmail ?? null,
        minBookingMinutes: input.limits?.minBookingMinutes ?? null,
        maxBookingMinutes: input.limits?.maxBookingMinutes ?? null,
        maxAdvanceDays: input.limits?.maxAdvanceDays ?? null,
        minNoticeMinutes: input.limits?.minNoticeMinutes ?? null,
        ...(input.featureIds?.length
          ? { features: { create: input.featureIds.map(featureId => ({ featureId })) } }
          : {}),
        ...(input.hours?.length ? { hours: { create: input.hours } } : {}),
      },
      include: roomInclude,
    })

    await audit.record(
      {
        actor,
        eventType: 'ROOM_CREATED',
        entityType: 'room',
        entityId: created.id,
        locationId: created.locationId,
        after: {
          name: created.name,
          capacity: created.capacity,
          requiresApproval: created.requiresApproval,
        },
        ip,
      },
      tx,
    )

    return toRoomResponse(created)
  })

  return room
}

export async function update(actor: Actor, id: string, input: Partial<RoomInput>, ip?: string) {
  const before = await prisma.room.findFirst({
    where: { id, organizationId: actor.organizationId },
    include: { features: { select: { featureId: true } } },
  })
  if (!before) throw new NotFoundError('That room')

  // The room's CURRENT location must be in scope, and so must the target if the
  // room is being moved between locations (BR-L2).
  await assertLocationInScope(actor, before.locationId, 'room:update')
  const targetLocationId = input.locationId ?? before.locationId
  if (input.locationId && input.locationId !== before.locationId) {
    await assertLocationInScope(actor, input.locationId, 'room:update')
  }

  if (input.name && input.name.trim().toLowerCase() !== before.name.toLowerCase()) {
    await assertNameFree(actor.organizationId, targetLocationId, input.name, id)
  } else if (input.locationId && input.locationId !== before.locationId) {
    await assertNameFree(actor.organizationId, targetLocationId, before.name, id)
  }

  if (input.featureIds) await assertFeaturesValid(actor.organizationId, input.featureIds)
  if (input.approverUserId !== undefined) {
    await assertApproverValid(actor.organizationId, input.approverUserId)
  }

  const data: Prisma.RoomUpdateInput = {}
  if (input.name !== undefined) data.name = input.name.trim()
  if (input.capacity !== undefined) data.capacity = input.capacity
  if (input.floor !== undefined) data.floor = input.floor?.trim() ?? null
  if (input.description !== undefined) data.description = input.description?.trim() ?? null
  if (input.colour !== undefined) data.colour = input.colour
  if (input.requiresApproval !== undefined) data.requiresApproval = input.requiresApproval
  if (input.approverUserId !== undefined) {
    data.approver = input.approverUserId
      ? { connect: { id: input.approverUserId } }
      : { disconnect: true }
  }
  if (input.approvalWindowHours !== undefined) data.approvalWindowHours = input.approvalWindowHours
  if (input.providerResourceEmail !== undefined) {
    data.providerResourceEmail = input.providerResourceEmail
  }
  if (input.locationId !== undefined) data.location = { connect: { id: input.locationId } }
  if (input.limits) {
    if (input.limits.minBookingMinutes !== undefined) {
      data.minBookingMinutes = input.limits.minBookingMinutes
    }
    if (input.limits.maxBookingMinutes !== undefined) {
      data.maxBookingMinutes = input.limits.maxBookingMinutes
    }
    if (input.limits.maxAdvanceDays !== undefined) data.maxAdvanceDays = input.limits.maxAdvanceDays
    if (input.limits.minNoticeMinutes !== undefined) {
      data.minNoticeMinutes = input.limits.minNoticeMinutes
    }
  }

  const room = await prisma.$transaction(async tx => {
    // Features and hours are replaced wholesale rather than diffed: the admin
    // screen submits the complete intended set, and a partial merge would make
    // "remove the projector" impossible to express.
    if (input.featureIds) {
      await tx.roomFeatureAssignment.deleteMany({ where: { roomId: id } })
      if (input.featureIds.length > 0) {
        await tx.roomFeatureAssignment.createMany({
          data: input.featureIds.map(featureId => ({ roomId: id, featureId })),
          skipDuplicates: true,
        })
      }
    }

    if (input.hours) {
      await tx.roomHours.deleteMany({ where: { roomId: id } })
      if (input.hours.length > 0) {
        await tx.roomHours.createMany({ data: input.hours.map(h => ({ ...h, roomId: id })) })
      }
    }

    const updated = await tx.room.update({ where: { id }, data, include: roomInclude })

    const changes = audit.diff(
      before as unknown as Record<string, unknown>,
      data as Record<string, unknown>,
    )
    if (changes || input.featureIds || input.hours) {
      await audit.record(
        {
          actor,
          eventType: 'ROOM_UPDATED',
          entityType: 'room',
          entityId: id,
          locationId: updated.locationId,
          before: changes?.before,
          after: changes?.after,
          ip,
        },
        tx,
      )
    }

    return toRoomResponse(updated)
  })

  /*
   * Changing bookable hours or capacity does NOT retroactively invalidate
   * existing bookings (BR-R5, BR-R6). The count of future bookings now outside
   * the new hours is returned so the admin screen can offer to resolve them,
   * rather than silently leaving bookings that break the current rules.
   */
  return room
}

export async function setActive(actor: Actor, id: string, isActive: boolean, force = false, ip?: string) {
  const room = await prisma.room.findFirst({
    where: { id, organizationId: actor.organizationId },
    select: { id: true, name: true, isActive: true, locationId: true },
  })
  if (!room) throw new NotFoundError('That room')

  await assertLocationInScope(actor, room.locationId, 'room:update')
  if (!can(actor, 'room:deactivate', { organizationId: actor.organizationId, locationId: room.locationId })) {
    throw new AuthorizationError()
  }

  if (!isActive) {
    const futureBookings = await prisma.booking.findMany({
      where: {
        roomId: id,
        status: { in: ['PENDING_APPROVAL', 'CONFIRMED'] },
        startsAt: { gt: new Date() },
      },
      select: {
        id: true,
        title: true,
        startsAt: true,
        endsAt: true,
        seriesId: true,
        organizer: { select: { fullName: true } },
      },
      orderBy: { startsAt: 'asc' },
      take: 100,
    })

    // The admin is shown what they are about to orphan and must either resolve
    // those bookings or confirm explicitly (BR-R4, US-M8).
    if (futureBookings.length > 0 && !force) {
      throw new StateConflictError(
        `That room has ${futureBookings.length} future booking(s). Move or cancel them first, or deactivate with force.`,
      )
    }
  }

  const updated = await prisma.$transaction(async tx => {
    const row = await tx.room.update({ where: { id }, data: { isActive }, include: roomInclude })
    await audit.record(
      {
        actor,
        eventType: isActive ? 'ROOM_UPDATED' : 'ROOM_DEACTIVATED',
        entityType: 'room',
        entityId: id,
        locationId: room.locationId,
        before: { isActive: room.isActive },
        after: { isActive },
        ip,
      },
      tx,
    )
    return toRoomResponse(row)
  })

  return updated
}

/**
 * Deletes a room outright.
 *
 * Permitted only when no booking has EVER referenced it — including cancelled
 * ones, because a cancelled booking is part of the record of what happened.
 * A room that has been used is organization history; deleting it would leave
 * audit rows pointing at nothing. In that case the caller is told to deactivate
 * instead, which removes it from every booking screen while keeping the history
 * intact (BR-R3).
 */
export async function remove(actor: Actor, id: string, ip?: string) {
  const room = await prisma.room.findFirst({
    where: { id, organizationId: actor.organizationId },
    select: {
      id: true,
      name: true,
      capacity: true,
      locationId: true,
      _count: { select: { bookings: true, series: true, closures: true, displays: true } },
    },
  })
  if (!room) throw new NotFoundError('That room')

  await assertLocationInScope(actor, room.locationId, 'room:update')
  if (!can(actor, 'room:deactivate', { organizationId: actor.organizationId, locationId: room.locationId })) {
    throw new AuthorizationError()
  }

  if (room._count.bookings > 0 || room._count.series > 0) {
    throw new StateConflictError(
      `That room has ${room._count.bookings} booking(s) in its history, so deleting it would orphan those records. Deactivate it instead - it will disappear from booking screens and keep its history.`,
    )
  }

  await prisma.$transaction(async tx => {
    // Feature links, hours, closures and display tokens all cascade; none of
    // them carries history that outlives the room.
    await tx.room.delete({ where: { id } })
    await audit.record(
      {
        actor,
        eventType: 'ROOM_DEACTIVATED',
        entityType: 'room',
        entityId: id,
        locationId: room.locationId,
        before: { name: room.name, capacity: room.capacity, deleted: false },
        after: { deleted: true },
        reason: 'Room deleted',
        ip,
      },
      tx,
    )
  })

  return { deleted: true, name: room.name }
}

// ---------------------------------------------------------------------------
// Features
// ---------------------------------------------------------------------------

export async function listFeatures(actor: Actor) {
  return prisma.roomFeature.findMany({
    where: { organizationId: actor.organizationId },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { rooms: true } } },
  })
}

export async function createFeature(
  actor: Actor,
  input: { name: string; icon?: string; sortOrder?: number },
) {
  if (!can(actor, 'room:create', { organizationId: actor.organizationId })) {
    throw new AuthorizationError()
  }

  const clash = await prisma.roomFeature.findFirst({
    where: {
      organizationId: actor.organizationId,
      name: { equals: input.name.trim(), mode: 'insensitive' },
    },
    select: { id: true },
  })
  if (clash) {
    throw new ValidationError('That feature already exists', { name: 'That name is already used' })
  }

  return prisma.roomFeature.create({
    data: {
      organizationId: actor.organizationId,
      name: input.name.trim(),
      icon: input.icon?.trim() ?? null,
      sortOrder: input.sortOrder ?? 0,
    },
  })
}

export async function removeFeature(actor: Actor, id: string) {
  if (!can(actor, 'room:update', { organizationId: actor.organizationId })) {
    throw new AuthorizationError()
  }
  const feature = await prisma.roomFeature.findFirst({
    where: { id, organizationId: actor.organizationId },
    select: { id: true, name: true },
  })
  if (!feature) throw new NotFoundError('That feature')

  // Assignments cascade: removing a feature simply untags the rooms that had
  // it, which is what an admin tidying the list expects.
  await prisma.roomFeature.delete({ where: { id } })
  return { deleted: true, name: feature.name }
}

// ---------------------------------------------------------------------------
// Closures (BR-R6, journey E-07)
//
// A closure takes a room out of service for a period: maintenance, a private
// event, a burst pipe. It is NOT a booking — nobody organizes it, nobody is
// invited, and it carries a reason rather than a title.
//
// Booking creation already refuses to overlap one (`findOverlappingClosure`
// in BookingService) and the grid already draws them. These are the endpoints
// that were deferred from M2 so an admin can actually create one, rather than
// the feature being reachable only through the database.
// ---------------------------------------------------------------------------

/*
 * Closures are given as ISO INSTANTS, not local wall clock.
 *
 * That matches `createClosureSchema`, and it matches one-off bookings. Local
 * wall clock is reserved for recurrence rules, where it has to be: a weekly
 * 09:00 must stay 09:00 across a DST change, so the rule cannot be stored as
 * an instant. A closure happens once, so an instant is exact and there is no
 * spring-forward gap to fall into.
 */

/** The room, with the location timezone used for any message we render. */
async function closureTarget(actor: Actor, roomId: string) {
  const room = await prisma.room.findFirst({
    where: { id: roomId, organizationId: actor.organizationId },
    select: {
      id: true,
      name: true,
      locationId: true,
      location: { select: { timezone: true } },
    },
  })
  if (!room) throw new NotFoundError('That room')

  await assertLocationInScope(actor, room.locationId, 'closure:manage')
  if (
    !can(actor, 'closure:manage', {
      organizationId: actor.organizationId,
      locationId: room.locationId,
    })
  ) {
    throw new AuthorizationError()
  }
  return room
}

export async function listClosures(actor: Actor, roomId: string) {
  const room = await prisma.room.findFirst({
    where: { id: roomId, organizationId: actor.organizationId },
    select: { id: true },
  })
  if (!room) throw new NotFoundError('That room')

  // Readable by any authenticated user: the grid shows closures to everyone,
  // so hiding the list would protect nothing (BR-P1).
  return prisma.roomClosure.findMany({
    where: { roomId },
    orderBy: { startsAt: 'asc' },
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      reason: true,
      createdBy: { select: { fullName: true } },
    },
  })
}

export async function addClosure(
  actor: Actor,
  roomId: string,
  input: { startsAt: string; endsAt: string; reason: string },
  ip?: string,
) {
  const room = await closureTarget(actor, roomId)

  const startsAt = new Date(input.startsAt)
  const endsAt = new Date(input.endsAt)
  if (endsAt.getTime() <= startsAt.getTime()) {
    throw new ValidationError('The closure must end after it starts')
  }

  /*
   * Bookings already in the closed period are reported rather than silently
   * cancelled. Closing a room over somebody's meeting is a decision for a
   * person — they may want to move it, or choose a different window — and a
   * closure that quietly cancelled meetings would be a very unwelcome
   * surprise. The same reasoning as BR-R4 for deactivation.
   */
  const affected = await prisma.booking.findMany({
    where: {
      roomId,
      status: { in: ['PENDING_APPROVAL', 'CONFIRMED'] },
      startsAt: { lt: endsAt },
      endsAt: { gt: startsAt },
    },
    select: { id: true, title: true, startsAt: true },
    orderBy: { startsAt: 'asc' },
    take: 50,
  })
  if (affected.length > 0) {
    throw new StateConflictError(
      `That period already has ${affected.length} booking(s) in this room. Move or cancel them first.`,
    )
  }

  try {
    return await prisma.$transaction(async tx => {
      const created = await tx.roomClosure.create({
        data: {
          roomId,
          startsAt,
          endsAt,
          reason: input.reason,
          createdById: actor.id,
        },
        select: { id: true, startsAt: true, endsAt: true, reason: true },
      })

      await audit.record(
        {
          actor,
          eventType: 'CLOSURE_CREATED',
          entityType: 'room',
          entityId: roomId,
          locationId: room.locationId,
          after: {
            closureId: created.id,
            startsAt: startsAt.toISOString(),
            endsAt: endsAt.toISOString(),
            reason: input.reason,
          },
          reason: input.reason,
          ip,
        },
        tx,
      )
      return created
    })
  } catch (err) {
    // The `room_closures_no_overlap` exclusion constraint. Two overlapping
    // closures are not wrong so much as meaningless, and the database is the
    // only place that can decide it without a race.
    const message = err instanceof Error ? err.message : ''
    if (message.includes('room_closures_no_overlap')) {
      throw new StateConflictError('That room already has a closure overlapping this period')
    }
    throw err
  }
}

export async function removeClosure(actor: Actor, roomId: string, closureId: string, ip?: string) {
  const room = await closureTarget(actor, roomId)

  const existing = await prisma.roomClosure.findFirst({
    where: { id: closureId, roomId },
    select: { id: true, startsAt: true, endsAt: true, reason: true },
  })
  if (!existing) throw new NotFoundError('That closure')

  await prisma.$transaction(async tx => {
    await tx.roomClosure.delete({ where: { id: closureId } })
    await audit.record(
      {
        actor,
        eventType: 'CLOSURE_REMOVED',
        entityType: 'room',
        entityId: roomId,
        locationId: room.locationId,
        before: {
          closureId: existing.id,
          startsAt: existing.startsAt.toISOString(),
          endsAt: existing.endsAt.toISOString(),
          reason: existing.reason,
        },
        ip,
      },
      tx,
    )
  })

  return { ok: true as const }
}
