/**
 * Express application assembly.
 *
 * Exported separately from `index.ts` so integration tests can mount the app
 * with Supertest without opening a port or starting the background workers.
 *
 * Specification: docs/02-architecture.md section 2.
 */

import express, { type Express } from 'express'
import helmet from 'helmet'

import { config } from './config.js'
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js'
import { requestContext } from './middleware/requestContext.js'
import { sessionMiddleware } from './middleware/session.js'
import { requestMetrics } from './observability/metrics.js'
import { healthRouter } from './routes/health.js'
import { metricsRouter } from './routes/metrics.js'
import { apiRouter } from './routes/api/v1/index.js'
import { mountStatic } from './static.js'

export function createApp(): Express {
  const app = express()

  // Behind a reverse proxy, req.ip must come from X-Forwarded-For or the rate
  // limiter sees every request as originating from the proxy itself.
  app.set('trust proxy', config.TRUST_PROXY)
  app.disable('x-powered-by')
  app.set('etag', 'strong')

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          // Vite injects inline <style> elements in development; production
          // uses the built stylesheet, so that allowance is scoped to dev.
          styleSrc: config.isDevelopment ? ["'self'", "'unsafe-inline'"] : ["'self'"],
          /*
           * There is deliberately NO `style-src-attr` allowance here.
           *
           * It looks as though there would need to be. The calendar positions
           * every booking with `style={{ left, width }}` as a percentage of
           * the day — that is the whole grid layout, and it cannot come from
           * a stylesheet, because the values are computed per render. Helmet
           * does not set `style-src-attr`, so it falls back to `style-src`,
           * which in production is `'self'` with no inline allowance.
           *
           * It works anyway, and the reason is worth writing down because it
           * is easy to "fix" this twice. CSP governs style attributes that
           * the HTML PARSER encounters in markup. React does not produce
           * those: it assigns `element.style.left` through the CSSOM, and CSP
           * does not intercept programmatic style writes. The style attribute
           * visible in devtools is the serialized result of those writes, not
           * parsed markup.
           *
           * Verified against the production build in a real browser — see
           * e2e/csp.spec.ts, which asserts the grid is positioned AND that
           * the browser reported no violations. Adding `'unsafe-inline'` here
           * would weaken the policy and change nothing.
           */
          scriptSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          ...(config.isProduction ? { upgradeInsecureRequests: [] } : {}),
        },
      },
      // Nothing in this app is ever legitimately framed, and the CSP above
      // says so too. X-Frame-Options is the fallback for older browsers
      // (docs/08-security.md section 5).
      xFrameOptions: { action: 'deny' },
      // The SPA and the API are same-origin; nothing is embedded cross-origin.
      crossOriginEmbedderPolicy: false,
      hsts: config.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  )

  // 100 KB is generous for the largest legitimate payload (a 100-attendee
  // booking) and far below what would make a memory-exhaustion attempt useful.
  app.use(express.json({ limit: '100kb' }))
  app.use(express.urlencoded({ extended: false, limit: '100kb' }))

  app.use(requestContext)

  // Times every request for the 5xx-rate and latency signals. Immediately
  // after requestContext so it covers everything the application answers.
  app.use(requestMetrics)

  // Liveness and readiness, before anything that could fail, so an unhealthy
  // dependency still produces a meaningful answer.
  app.use(healthRouter)

  /*
   * Metrics sit beside the health probes and are guarded inside the router:
   * a monitor reaches them with a bearer token, an owner with their session.
   *
   * The session middleware is applied HERE as well as under /api/v1, because
   * the owner path needs a session and this route is mounted above the API.
   * Without it `req.session` is undefined and an owner is turned away from
   * their own metrics.
   */
  app.use('/metrics', sessionMiddleware)
  app.use(metricsRouter)

  app.use('/api/v1', apiRouter)

  // Display views (D11) and the SPA both live below the API, so a route under
  // /api can never be shadowed by the single-page-app fallback.
  mountStatic(app)

  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
