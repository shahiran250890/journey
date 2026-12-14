import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  // Review screenshots are not a test: they only run when M5_SHOTS=1 or
  // M6_SHOTS=1, so the default run reports no skipped tests.
  testIgnore: [
    ...(process.env.M5_SHOTS ? [] : ['**/m5-screens.spec.ts']),
    ...(process.env.M6_SHOTS ? [] : ['**/m6-screens.spec.ts']),
  ],
  // Generous: the sim only ticks on a Phaser frame, and under CPU load a
  // software-rendered page can drop to a few frames a second. (The old
  // "7 ticks in 10 s" stalls were Phaser's smoothed delta running the sim in
  // slow motion; WorldScene now feeds the clock the raw frame time.) The
  // helpers in e2e/m5.helpers.ts wait for boot and for real tick progress
  // within BOOT_TIMEOUT / TICK_TIMEOUT.
  timeout: 180_000,
  expect: { timeout: 30_000 },
  // Phaser's loop uses requestAnimationFrame. A second worker can background
  // a tab and freeze ticks mid-assertion, which is what failed CI on f2b50fc.
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:47321',
    viewport: { width: 1280, height: 720 },
    launchOptions: {
      args: [
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
      ],
    },
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:47321',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
