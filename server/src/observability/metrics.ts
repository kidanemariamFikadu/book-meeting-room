/**
 * The signals the monitoring table in docs/09-configuration.md section 5 asks
 * for, in one place a monitor can poll.
 *
 * Deliberately NOT a Prometheus client or a metrics vendor. For one process
 * serving one organization (assumption A1), a dependency that brings its own
 * registry, exposition format and histogram implementation is a great deal of
 * machinery to answer six questions. This answers those six, in JSON, and can
 * be replaced the day there is a second process to aggregate across.
 *
 * What is here:
 *   - 5xx rate and p95 latency, from an in-process rolling window
 *   - the oldest QUEUED outbox row, which is the real "is email working" signal
 *   - FAILED outbox rows in the last hour
 *   - process uptime and memory
 *
 * What is NOT here: anything that needs history. A rolling window in memory
 * resets when the process restarts, and that is the honest limit of a design
 * with no time-series store behind it. The numbers answer "is it healthy
 * now", not "what happened on Tuesday" — the audit log and the outbox rows
 * answer that.
 */

import type { Request, Response, NextFunction } from 'express'

import { prisma } from '../db.js'

/**
 * How many recent requests to keep.
 *
 * At a few requests a second this is several minutes of history, which
 * matches the "over 5 minutes" and "over 10 minutes" alert windows. Bounded
 * so a long-running process cannot grow its own memory leak out of its
 * metrics.
 */
const WINDOW = 1000

interface Sample {
  at: number
  ms: number
  status: number
}

/** A ring buffer: fixed memory, no shifting, oldest overwritten. */
const samples: Array<Sample | undefined> = new Array(WINDOW)
let cursor = 0
let total = 0

/** Paths that would otherwise dominate the window without telling us anything. */
function isProbe(url: string): boolean {
  return url === '/healthz' || url === '/readyz' || url.startsWith('/metrics')
}

export function recordRequest(ms: number, status: number): void {
  samples[cursor] = { at: Date.now(), ms, status }
  cursor = (cursor + 1) % WINDOW
  total++
}

/** Times every request and feeds the window. */
export function requestMetrics(req: Request, res: Response, next: NextFunction): void {
  if (isProbe(req.originalUrl)) return next()

  const started = process.hrtime.bigint()
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1_000_000
    recordRequest(ms, res.statusCode)
  })
  next()
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  // Nearest-rank, which for a handful of samples is less misleading than
  // interpolating between two of them.
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return Math.round(sorted[Math.max(0, index)]! * 100) / 100
}

export interface HttpMetrics {
  windowSeconds: number
  requests: number
  requestsTotal: number
  errorRate5xx: number
  errorRate4xx: number
  p50Ms: number
  p95Ms: number
  p99Ms: number
}

export function httpMetrics(sinceMs = 300_000): HttpMetrics {
  const cutoff = Date.now() - sinceMs
  const recent = samples.filter((s): s is Sample => s !== undefined && s.at >= cutoff)

  const durations = recent.map(s => s.ms).sort((a, b) => a - b)
  const count5xx = recent.filter(s => s.status >= 500).length
  const count4xx = recent.filter(s => s.status >= 400 && s.status < 500).length

  return {
    windowSeconds: Math.round(sinceMs / 1000),
    requests: recent.length,
    requestsTotal: total,
    // A rate of zero over zero requests is reported as zero rather than NaN:
    // a monitor comparing it against a threshold should not have to guess.
    errorRate5xx: recent.length ? Math.round((count5xx / recent.length) * 10_000) / 10_000 : 0,
    errorRate4xx: recent.length ? Math.round((count4xx / recent.length) * 10_000) / 10_000 : 0,
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
    p99Ms: percentile(durations, 99),
  }
}

export interface OutboxMetrics {
  queued: number
  sending: number
  failedLastHour: number
  oldestQueuedAgeSeconds: number | null
}

/**
 * The outbox, which is the honest answer to "is email working".
 *
 * The oldest QUEUED row is the signal that matters: a growing queue means the
 * worker has stopped or SMTP is refusing, and either way somebody is waiting
 * for a confirmation that is not coming. A count alone would look identical
 * whether the queue is moving or stuck.
 *
 * Reminders are excluded from the age: they are QUEUED on purpose with a
 * `scheduledAt` in the future, so including them would show a permanently
 * "stuck" queue and train whoever is on call to ignore the alert.
 */
export async function outboxMetrics(): Promise<OutboxMetrics> {
  const now = new Date()

  const [queued, sending, failedLastHour, oldest] = await Promise.all([
    prisma.emailOutbox.count({ where: { status: 'QUEUED' } }),
    prisma.emailOutbox.count({ where: { status: 'SENDING' } }),
    prisma.emailOutbox.count({
      where: { status: 'FAILED', createdAt: { gte: new Date(now.getTime() - 3_600_000) } },
    }),
    prisma.emailOutbox.findFirst({
      where: { status: 'QUEUED', scheduledAt: { lte: now } },
      orderBy: { scheduledAt: 'asc' },
      select: { scheduledAt: true },
    }),
  ])

  return {
    queued,
    sending,
    failedLastHour,
    oldestQueuedAgeSeconds: oldest
      ? Math.round((now.getTime() - oldest.scheduledAt.getTime()) / 1000)
      : null,
  }
}

export interface Metrics {
  status: 'ok' | 'degraded'
  concerns: string[]
  uptimeSeconds: number
  memory: { rssMb: number; heapUsedMb: number }
  http: HttpMetrics
  outbox: OutboxMetrics | { error: string }
}

/**
 * Thresholds mirrored from the monitoring table, so the endpoint can say
 * `degraded` itself.
 *
 * This is a convenience for a simple uptime checker that can only look at a
 * status field, not a replacement for alerting on the numbers — a threshold
 * baked into the application is one you cannot tune without a deployment.
 */
const DEGRADED_5XX_RATE = 0.01
const DEGRADED_P95_MS = 1000
const DEGRADED_QUEUE_AGE_SECONDS = 300

export async function collect(): Promise<Metrics> {
  const http = httpMetrics()
  const concerns: string[] = []

  let outbox: OutboxMetrics | { error: string }
  try {
    outbox = await outboxMetrics()
  } catch {
    // The database being unreachable is /readyz's business to report, not
    // this endpoint's to crash on.
    outbox = { error: 'could not read the outbox' }
    concerns.push('outbox unreadable')
  }

  if (http.requests > 0 && http.errorRate5xx > DEGRADED_5XX_RATE) {
    concerns.push(`5xx rate ${(http.errorRate5xx * 100).toFixed(1)}%`)
  }
  if (http.requests > 0 && http.p95Ms > DEGRADED_P95_MS) {
    concerns.push(`p95 ${http.p95Ms}ms`)
  }
  if ('oldestQueuedAgeSeconds' in outbox && (outbox.oldestQueuedAgeSeconds ?? 0) > DEGRADED_QUEUE_AGE_SECONDS) {
    concerns.push(`oldest queued email ${outbox.oldestQueuedAgeSeconds}s old`)
  }
  if ('failedLastHour' in outbox && outbox.failedLastHour > 0) {
    concerns.push(`${outbox.failedLastHour} failed email(s) in the last hour`)
  }

  const mem = process.memoryUsage()

  return {
    status: concerns.length === 0 ? 'ok' : 'degraded',
    concerns,
    uptimeSeconds: Math.round(process.uptime()),
    memory: {
      rssMb: Math.round(mem.rss / 1_048_576),
      heapUsedMb: Math.round(mem.heapUsed / 1_048_576),
    },
    http,
    outbox,
  }
}

/** Test seam: the window is module state and must not leak between tests. */
export function resetMetrics(): void {
  samples.fill(undefined)
  cursor = 0
  total = 0
}
