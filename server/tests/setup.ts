/**
 * Test environment.
 *
 * Set before any module reads config, so the server never starts a real SMTP
 * transport or enforces production-only guards during tests.
 */

process.env.NODE_ENV = 'test'
process.env.TZ = 'UTC'
process.env.MAIL_TRANSPORT ??= 'console'
process.env.LOG_LEVEL ??= 'silent'
// Rate limits are exercised by their own dedicated tests; leaving them on for
// every test would make unrelated suites fail once they tripped.
process.env.RATE_LIMIT_DISABLED ??= 'true'
process.env.APP_URL ??= 'http://localhost:5173'
process.env.SESSION_SECRET ??= 'test-session-secret-at-least-32-chars-long'
process.env.DATABASE_URL ??=
  /*
   * A pool large enough that concurrency tests exercise the DATABASE under
   * contention rather than merely exhausting the client connection pool. The
   * heaviest of them makes 12 simultaneous attempts, so 16 gives headroom.
   *
   * Deliberately not larger: at 30, several clients on one PostgreSQL server
   * (the end-to-end server, a dev server, a psql session) approach the
   * default max_connections of 100 for no benefit. See also the single-fork
   * pool in vitest.config.ts, which is what stopped the suite failing
   * intermittently when run straight after the Playwright suite.
   */
  'postgresql://roombook:roombook_dev@localhost:5432/roombook_test?schema=public&connection_limit=16&pool_timeout=20'
