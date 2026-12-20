import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // Integration tests share one PostgreSQL database, so they must not run
    // concurrently with each other.
    fileParallelism: false,
    sequence: { concurrent: false },
    /*
     * Exactly one worker process at a time, but a fresh one per file.
     *
     * Under memory pressure — running straight after the Playwright suite,
     * with Chromium and the built server still resident — a worker was being
     * killed outright ("Worker exited unexpectedly"), failing whichever file
     * it held. Capping the pool at one keeps the peak down.
     *
     * Deliberately NOT `singleFork`. That reuses one process for all twelve
     * files, so each file's modules, Prisma client and fixtures accumulate in
     * a single heap — which trades an occasional killed worker for a steadily
     * growing one, and when it does die it takes the entire run with it.
     */
    /*
     * One worker process at a time, each a fresh fork.
     *
     * KNOWN ISSUE, not yet root-caused. On a developer machine short of free
     * memory (~2 GB, browser open), a worker is intermittently killed with
     * Windows status 0xC0000409 — a native fail-fast, with no JavaScript
     * error and no V8 heap message. The native code in this suite is Prisma's
     * query engine and @node-rs/argon2, so the crash is below our code; the
     * file it happens to be running is not at fault, and passes on its own.
     *
     * `forks` is kept deliberately. The `threads` pool shares one process, so
     * the same crash takes the ENTIRE run with it; forking contains it to a
     * single file, which is at least legible. Capping the pool at one keeps
     * peak memory down, and an explicit --max-old-space-size made no
     * difference (consistent with this not being a V8 heap limit).
     *
     * See docs/10-testing.md. The suite passes 311/311 when the machine has
     * room; if you see "Worker exited unexpectedly", re-run before believing
     * the named failure.
     */
    // Vitest 4 removed `poolOptions`; these are top-level now. Vitest 5 then
    // dropped `minWorkers` — `maxWorkers: 1` alone gives a pool of one.
    pool: 'forks',
    maxWorkers: 1,
    include: [
      'server/tests/**/*.test.ts',
      'shared/tests/**/*.test.ts',
      // The design tokens are a contract too: see client/tests/tokens.test.ts.
      'client/tests/**/*.test.{ts,tsx}',
    ],
    setupFiles: ['server/tests/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      // The booking rules are not a place for untested branches; the view layer
      // is less critical (docs/10-testing.md gate 8).
      include: ['shared/src/**', 'server/src/services/**', 'server/src/domain/**'],
      reporter: ['text', 'html'],
    },
  },
})
