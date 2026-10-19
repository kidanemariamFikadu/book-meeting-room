import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // Integration tests share one PostgreSQL database, so they must not run
    // concurrently with each other.
    fileParallelism: false,
    sequence: { concurrent: false },
    /*
     * One worker process for the whole run, reused across files.
     *
     * The default forks a fresh worker per file, each with its own Prisma
     * client and connection pool. Nothing is gained by that here — the files
     * already run one at a time — and under memory pressure (running straight
     * after the Playwright suite, with Chromium and the built server still
     * resident) a worker was being killed outright: "Worker exited
     * unexpectedly", taking whichever file it was running down with it. The
     * suite then reported a failure that had nothing to do with the code.
     */
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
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
