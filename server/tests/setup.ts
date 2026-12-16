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
// Set so the bearer-token path of GET /metrics is testable; the endpoint has
// a second route in for an owner's session, and both need covering.
process.env.METRICS_TOKEN ??= 'test-metrics-token-at-least-32-chars-long'
process.env.SESSION_SECRET ??= 'test-session-secret-at-least-32-chars-long'
process.env.DATABASE_URL ??=
  /*
   * A pool large enough that concurrency tests exercise the DATABASE under
   * contention rather than merely exhausting the client connection pool.
   *
   * Do not trim this. It was briefly cut to 16 while chasing an unrelated
   * worker crash, and T-20 — twelve simultaneous attempts on one slot —
   * started failing on a pool timeout, which the test rightly treats as "a
   * failure the user cannot act on". Twelve concurrent attempts plus the
   * request-scoped queries around them need more headroom than the bare
   * count suggests. PostgreSQL's default max_connections is 100, so 30 is
   * comfortably within budget for one test run.
   */
  'postgresql://book_meeting_room:book_meeting_room_dev@localhost:5432/book_meeting_room_test?schema=public&connection_limit=30&pool_timeout=20'
