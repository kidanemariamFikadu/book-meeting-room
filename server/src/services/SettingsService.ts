/**
 * Organization settings.
 *
 * Deliberately narrow: only the notification settings are editable here,
 * because only those have a screen that edits them. The rest of
 * `org_settings` is still shown on the settings page as read-only defaults.
 * An endpoint that accepted the whole table while the UI could change two
 * fields would be a larger surface than anything needs, and every field it
 * exposed would be one more thing to validate for no one.
 *
 * Specification: docs/09-configuration.md, docs/06-email-notifications.md.
 */

import type { Actor } from '@book-meeting-room/shared'
import { can } from '@book-meeting-room/shared'

import { prisma } from '../db.js'
import { AuthorizationError } from '../domain/errors.js'
import * as audit from './AuditService.js'

export interface NotificationSettings {
  notifyAttendees: boolean
  allowExternalAttendees: boolean
}

/** The defaults, for an organization whose settings row is somehow absent. */
const FALLBACK: NotificationSettings = {
  notifyAttendees: true,
  allowExternalAttendees: true,
}

export async function getNotifications(actor: Actor): Promise<NotificationSettings> {
  const row = await prisma.orgSettings.findUnique({
    where: { organizationId: actor.organizationId },
    select: { notifyAttendees: true, allowExternalAttendees: true },
  })
  return row ?? FALLBACK
}

export async function updateNotifications(
  actor: Actor,
  input: Partial<NotificationSettings>,
  ip?: string,
): Promise<NotificationSettings> {
  if (!can(actor, 'settings:update', { organizationId: actor.organizationId })) {
    throw new AuthorizationError()
  }

  const before = await getNotifications(actor)

  return prisma.$transaction(async tx => {
    const row = await tx.orgSettings.update({
      where: { organizationId: actor.organizationId },
      data: input,
      select: { notifyAttendees: true, allowExternalAttendees: true },
    })

    /*
     * Audited, because this decides whether people outside the organization
     * receive mail from it. "Who turned that on" is a question somebody will
     * eventually ask.
     */
    await audit.record(
      {
        actor,
        eventType: 'SETTINGS_UPDATED',
        entityType: 'organization',
        entityId: actor.organizationId,
        before,
        after: row,
        ip,
      },
      tx,
    )

    return row
  })
}
