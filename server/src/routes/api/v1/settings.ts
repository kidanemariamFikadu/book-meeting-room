/**
 * Organization settings.
 *
 * Only the notification settings are editable; see SettingsService for why
 * the surface is narrow.
 *
 * Specification: docs/05-api-spec.md, docs/06-email-notifications.md.
 */

import { Router } from 'express'
import { z } from 'zod'

import { actorOf, requireAuth } from '../../../middleware/auth.js'
import { validate } from '../../../middleware/validate.js'
import * as settings from '../../../services/SettingsService.js'

export const settingsRouter: Router = Router()

settingsRouter.use(requireAuth)

/*
 * Readable by anyone signed in: the booking dialog needs to know whether a
 * guest from outside may be added, and whether anyone will actually be
 * emailed, in order to say so honestly before the booking is made.
 */
settingsRouter.get('/notifications', async (req, res, next) => {
  try {
    res.json({ data: await settings.getNotifications(actorOf(req)) })
  } catch (err) {
    next(err)
  }
})

const updateSchema = z
  .object({
    notifyAttendees: z.boolean().optional(),
    allowExternalAttendees: z.boolean().optional(),
  })
  .strict()
  .refine(v => Object.keys(v).length > 0, { message: 'Nothing to change' })

settingsRouter.patch('/notifications', validate(updateSchema), async (req, res, next) => {
  try {
    const body = req.body as { notifyAttendees?: boolean; allowExternalAttendees?: boolean }
    res.json({ data: await settings.updateNotifications(actorOf(req), body, req.ip) })
  } catch (err) {
    next(err)
  }
})
