/**
 * API v1 router.
 *
 * Breaking changes mean /api/v2; the version is never dropped
 * (docs/05-api-spec.md section 1).
 */

import { Router } from 'express'

import { config } from '../../../config.js'
import { loadActor } from '../../../middleware/auth.js'
import { csrfProtection } from '../../../middleware/csrf.js'
import { apiLimiter } from '../../../middleware/rateLimit.js'
import { sessionMiddleware } from '../../../middleware/session.js'
import { adminRouter, devRouter } from './admin.js'
import { approvalsRouter } from './approvals.js'
import { authRouter } from './auth.js'
import { seriesRouter } from './series.js'
import { availabilityRouter, bookingsRouter } from './bookings.js'
import { locationsRouter } from './locations.js'
import { roomsRouter } from './rooms.js'
import { settingsRouter } from './settings.js'
import { userImportRouter } from './userImport.js'
import { accountRouter, usersRouter } from './users.js'

export const apiRouter: Router = Router()

// Order matters: a session must exist before the actor can be loaded, the actor
// before CSRF can be bound to it, and the rate limiter keys on the session.
apiRouter.use(sessionMiddleware)
apiRouter.use(loadActor)
apiRouter.use(csrfProtection)
apiRouter.use(apiLimiter)

apiRouter.get('/', (_req, res) => {
  res.json({
    name: 'Book Meeting Room API',
    version: 'v1',
    milestone: 'M4 - notifications',
    docs: 'docs/05-api-spec.md',
    calendarSync: config.CALENDAR_SYNC_ENABLED ? 'enabled' : 'disabled',
    routers: {
      auth: 'ready',
      users: 'ready',
      account: 'ready',
      locations: 'ready',
      rooms: 'ready',
      availability: 'ready',
      bookings: 'ready',
      series: 'M4b',
      calendar: 'M4c',
    },
  })
})

// What the sign-in page may know before anyone is authenticated. Deliberately
// tiny: a name the operator chose to display, and nothing read from the database.
apiRouter.get('/public', (_req, res) => {
  res.json({ organizationName: config.ORG_NAME || null })
})

apiRouter.use('/auth', authRouter)
/*
 * BEFORE /users, because Express matches mounts in order and the users
 * router has a GET /:id that would otherwise swallow /users/import/template
 * and try to read 'import' as a user id.
 */
apiRouter.use('/users/import', userImportRouter)
apiRouter.use('/users', usersRouter)
apiRouter.use('/account', accountRouter)
apiRouter.use('/locations', locationsRouter)
apiRouter.use('/rooms', roomsRouter)
apiRouter.use('/availability', availabilityRouter)
apiRouter.use('/settings', settingsRouter)
apiRouter.use('/bookings', bookingsRouter)
apiRouter.use('/series', seriesRouter)
apiRouter.use('/approvals', approvalsRouter)
apiRouter.use('/admin', adminRouter)
apiRouter.use('/dev', devRouter)

// Mounted in later milestones:
//   apiRouter.use('/series', seriesRouter)              M4b
//   apiRouter.use('/calendar', calendarRouter)          M4c
