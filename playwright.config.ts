import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests.
 *
 * These run against the BUILT artifact served by the real Express process, not
 * the Vite dev server. That is deliberate: the static-serving and SPA-fallback
 * path only exists in production mode, and a bug there would be invisible to
 * tests run against the dev server (docs/10-testing.md gate 5).
 *
 * A dedicated database keeps these from fighting the unit suite, and lets each
 * run start from a known seed.
 */

const PORT = 3100
const DATABASE_URL =
  process.env.E2E_DATABASE_URL ??
  'postgresql://book_meeting_room:book_meeting_room_dev@localhost:5432/book_meeting_room_e2e?schema=public&connection_limit=20&pool_timeout=20'

export default defineConfig({
  testDir: './e2e',
  // One worker: the tests share a database and a seeded fixture, so running
  // them in parallel would have them stepping on each other.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],

  use: {
    baseURL: `http://localhost:${PORT}`,
    // Captured only on failure, so a passing run leaves nothing behind.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 10_000,
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      /*
       * The mobile journey belongs to the `mobile` project, which sets a phone
       * viewport. Without this exclusion it also ran here at desktop width,
       * where its assertions about the collapsed navigation and the 390px
       * layout are not merely wrong but meaningless.
       */
      testIgnore: /mobile\.spec\.ts/,
    },
    {
      // 390px, so the responsive behaviour is exercised rather than assumed.
      name: 'mobile',
      use: { ...devices['Pixel 7'] },
      testMatch: /mobile\.spec\.ts/,
    },
  ],

  webServer: {
    command: 'node --env-file-if-exists=.env server/dist/index.js',
    url: `http://localhost:${PORT}/healthz`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      NODE_ENV: 'production',
      PORT: String(PORT),
      DATABASE_URL,
      APP_URL: `http://localhost:${PORT}`,
      // A real random value: the production guard rejects anything that looks
      // like a placeholder, and rightly so.
      SESSION_SECRET: 'lDLwPiPVukbWTBpn6wAtj1d3zIn6OhdpfLzMd6+ra2Q=',
      // Production refuses the console mailer, so point SMTP at the local
      // catcher. Nothing leaves the machine.
      MAIL_TRANSPORT: 'smtp',
      SMTP_HOST: 'localhost',
      SMTP_PORT: '1025',
      MAIL_FROM_ADDRESS: 'rooms@e2e.test',
      LOG_LEVEL: 'warn',
      // The workers would otherwise race the tests for the same rows.
      WORKERS_ENABLED: 'false',
      ORG_NAME: 'Acme Corp',
      TZ: 'UTC',
    },
  },
})
