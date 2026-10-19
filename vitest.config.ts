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
    pool: 'forks',
    poolOptions: { forks: { minForks: 1, maxForks: 1 } },
    include: ['server/tests/**/*.test.ts', 'shared/tests/**/*.test.ts'],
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
