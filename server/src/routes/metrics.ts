/**
 * `GET /metrics` — the signals in docs/09-configuration.md section 5.
 *
 * Not public. It reports error rates, latency and queue depth, which tell an
 * outsider when the system is struggling and therefore when to push at it.
 *
 * Two ways in, because two different callers need it:
 *   - a monitoring system, with `Authorization: Bearer $METRICS_TOKEN`
 *   - a signed-in OWNER, so the numbers can be shown in the admin UI
 *
 * With no token configured and no owner session the response is **404, not
 * 403**: a 403 confirms the endpoint exists, and there is nothing to gain by
 * telling an unauthenticated caller that.
 */

import { Router } from 'express'

import { config } from '../config.js'
import { prisma } from '../db.js'
import { collect } from '../observability/metrics.js'

export const metricsRouter: Router = Router()

/**
 * Constant-time comparison.
 *
 * `===` on a secret leaks its length and prefix through timing. The
 * difference is small and the fix is three lines, so there is no reason to
 * take the trade.
 */
function tokenMatches(presented: string, expected: string): boolean {
  if (presented.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < presented.length; i++) {
    diff |= presented.charCodeAt(i) ^ expected.charCodeAt(i)
  }
  return diff === 0
}

metricsRouter.get('/metrics', async (req, res, next) => {
  try {
    const header = req.headers.authorization ?? ''
    const presented = header.startsWith('Bearer ') ? header.slice(7) : ''

    const byToken = Boolean(
      config.METRICS_TOKEN && presented && tokenMatches(presented, config.METRICS_TOKEN),
    )
    /*
     * The session is read directly rather than through requireAuth, which
     * would answer 401 and so confirm the endpoint exists.
     *
     * The role is looked up rather than trusted from the session, which holds
     * only a user id — a role cached in a session would survive the
     * demotion it is supposed to respect.
     */
    const userId = req.session?.userId
    const viewer = userId
      ? await prisma.user.findUnique({
          where: { id: userId },
          select: { role: true, status: true },
        })
      : null
    // A deactivated owner is not an owner.
    const byOwner = viewer?.role === 'OWNER' && viewer.status === 'ACTIVE'

    if (!byToken && !byOwner) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'That endpoint could not be found' },
      })
      return
    }

    // Never cached: a cached metrics response is a lie about the present.
    res.setHeader('Cache-Control', 'no-store')
    res.json(await collect())
  } catch (err) {
    next(err)
  }
})
