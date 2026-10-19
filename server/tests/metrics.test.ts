/**
 * The metrics endpoint and the signals behind it.
 *
 * Specification: docs/09-configuration.md section 5.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import { prisma } from '../src/db.js'
import { httpMetrics, outboxMetrics, recordRequest, resetMetrics } from '../src/observability/metrics.js'
import { anon, resetDatabase, seedFixture, signIn, type Fixture } from './helpers.js'

let fx: Fixture

beforeEach(async () => {
  await resetDatabase()
  fx = await seedFixture()
  resetMetrics()
})

describe('access control', () => {
  /*
   * 404 rather than 403. A 403 confirms the endpoint exists, and there is
   * nothing to gain by telling an unauthenticated caller that it does —
   * it reports when the system is struggling, which is when to push at it.
   */
  it('answers 404 to an anonymous caller, rather than 403', async () => {
    const res = await anon().get('/metrics')
    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('NOT_FOUND')
  })

  it('answers 404 to an employee', async () => {
    const employee = await signIn(fx.employee.email)
    const res = await employee.get('/metrics')
    expect(res.status).toBe(404)
  })

  it('answers 404 to an admin, since this is operational rather than administrative', async () => {
    const admin = await signIn(fx.admin.email)
    const res = await admin.get('/metrics')
    expect(res.status).toBe(404)
  })

  it('lets a signed-in owner read it', async () => {
    const owner = await signIn(fx.owner.email)
    const res = await owner.get('/metrics')

    expect(res.status).toBe(200)
    expect(res.body.status).toMatch(/^(ok|degraded)$/)
    expect(res.body.http).toBeDefined()
    expect(res.body.outbox).toBeDefined()
  })

  /** The path a monitoring system uses: no session, just a token. */
  it('lets a monitor in with the bearer token', async () => {
    const res = await anon()
      .get('/metrics')
      .set('authorization', `Bearer ${process.env.METRICS_TOKEN}`)

    expect(res.status).toBe(200)
    expect(res.body.http).toBeDefined()
  })

  it('refuses a wrong token, and a token of the wrong length', async () => {
    const wrongSameLength = await anon()
      .get('/metrics')
      .set('authorization', `Bearer ${'x'.repeat(String(process.env.METRICS_TOKEN).length)}`)
    expect(wrongSameLength.status).toBe(404)

    const wrongShort = await anon().get('/metrics').set('authorization', 'Bearer nope')
    expect(wrongShort.status).toBe(404)
  })

  it('ignores a token presented without the Bearer scheme', async () => {
    const res = await anon()
      .get('/metrics')
      .set('authorization', String(process.env.METRICS_TOKEN))

    expect(res.status).toBe(404)
  })

  it('is never cached', async () => {
    const owner = await signIn(fx.owner.email)
    const res = await owner.get('/metrics')
    // A cached metrics response is a lie about the present.
    expect(res.headers['cache-control']).toBe('no-store')
  })
})

describe('http metrics', () => {
  it('reports no error rate and no NaN when nothing has been served', () => {
    const m = httpMetrics()
    expect(m.requests).toBe(0)
    // Zero over zero is zero, not NaN: a monitor comparing against a
    // threshold should not have to guess.
    expect(m.errorRate5xx).toBe(0)
    expect(m.p95Ms).toBe(0)
  })

  it('computes the 5xx rate over the window', () => {
    for (let i = 0; i < 97; i++) recordRequest(10, 200)
    for (let i = 0; i < 3; i++) recordRequest(10, 500)

    const m = httpMetrics()
    expect(m.requests).toBe(100)
    expect(m.errorRate5xx).toBeCloseTo(0.03, 4)
  })

  it('counts 4xx separately, since a rejected request is not a fault', () => {
    for (let i = 0; i < 9; i++) recordRequest(5, 200)
    recordRequest(5, 422)

    const m = httpMetrics()
    expect(m.errorRate4xx).toBeCloseTo(0.1, 4)
    expect(m.errorRate5xx).toBe(0)
  })

  it('reports percentiles in the right order', () => {
    for (let i = 1; i <= 100; i++) recordRequest(i, 200)

    const m = httpMetrics()
    expect(m.p50Ms).toBeLessThan(m.p95Ms)
    expect(m.p95Ms).toBeLessThanOrEqual(m.p99Ms)
    expect(m.p95Ms).toBeGreaterThanOrEqual(90)
  })

  it('ignores samples older than the window', async () => {
    recordRequest(10, 500)
    await new Promise(resolve => setTimeout(resolve, 30))

    // A 5ms window, asked 30ms later: the sample is outside it.
    expect(httpMetrics(5).requests).toBe(0)
    // But the lifetime counter still knows about it, which is the point of
    // keeping both.
    expect(httpMetrics(5).requestsTotal).toBe(1)
  })
})

describe('outbox metrics', () => {
  async function queue(overrides: Record<string, unknown>) {
    return prisma.emailOutbox.create({
      data: {
        organizationId: fx.orgId,
        template: 'booking_confirmed',
        toEmail: 'someone@example.com',
        subject: 'Test',
        payload: {},
        ...overrides,
      },
    })
  }

  it('reports an empty queue as empty, not as a problem', async () => {
    const m = await outboxMetrics()
    expect(m.queued).toBe(0)
    expect(m.oldestQueuedAgeSeconds).toBeNull()
  })

  /*
   * The signal that matters. A growing queue means the worker has stopped or
   * SMTP is refusing, and somebody is waiting for a confirmation that is not
   * coming. A count alone looks identical whether the queue moves or sticks.
   */
  it('reports the age of the oldest due message', async () => {
    await queue({ status: 'QUEUED', scheduledAt: new Date(Date.now() - 600_000) })

    const m = await outboxMetrics()
    expect(m.queued).toBe(1)
    expect(m.oldestQueuedAgeSeconds).toBeGreaterThan(500)
  })

  /*
   * Reminders sit QUEUED on purpose with a future scheduledAt. Counting them
   * as "stuck" would show a permanently unhealthy queue and train whoever is
   * on call to ignore the alert.
   */
  it('does not treat a scheduled reminder as a stuck message', async () => {
    await queue({
      template: 'booking_reminder',
      status: 'QUEUED',
      scheduledAt: new Date(Date.now() + 3_600_000),
    })

    const m = await outboxMetrics()
    expect(m.queued).toBe(1)
    expect(m.oldestQueuedAgeSeconds).toBeNull()
  })

  it('counts failures in the last hour, and not older ones', async () => {
    await queue({ status: 'FAILED', createdAt: new Date(Date.now() - 600_000) })
    await queue({ status: 'FAILED', createdAt: new Date(Date.now() - 7_200_000) })

    const m = await outboxMetrics()
    expect(m.failedLastHour).toBe(1)
  })
})

describe('the degraded verdict', () => {
  it('says degraded, and why, when email is stuck', async () => {
    await prisma.emailOutbox.create({
      data: {
        organizationId: fx.orgId,
        template: 'booking_confirmed',
        toEmail: 'stuck@example.com',
        subject: 'Stuck',
        payload: {},
        status: 'QUEUED',
        scheduledAt: new Date(Date.now() - 600_000),
      },
    })

    const owner = await signIn(fx.owner.email)
    const res = await owner.get('/metrics')

    expect(res.body.status).toBe('degraded')
    // Named, not just flagged: "degraded" alone sends you hunting.
    expect(res.body.concerns.join(' ')).toMatch(/queued email/i)
  })

  it('says ok when there is nothing wrong', async () => {
    const owner = await signIn(fx.owner.email)
    const res = await owner.get('/metrics')

    expect(res.body.status).toBe('ok')
    expect(res.body.concerns).toEqual([])
  })
})
