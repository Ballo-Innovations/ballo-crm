import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests (`e2e/*.spec.ts`). They run on every pull request, and every UI ticket adds or
 * extends a spec in its own PR (docs/05-qa/01-test-strategy.md).
 *
 * Set E2E_BASE_URL to point the suite at an already-running app (for example the dev URL);
 * otherwise Playwright serves a production build (scripts/e2e-server.sh, which rebuilds only when
 * the source changed). E2E_DEV=1 uses the dev server instead, for quick runs while editing.
 */
const port = Number(process.env.PORT ?? 3000);
const externalBaseUrl = process.env.E2E_BASE_URL;
const baseURL = externalBaseUrl ?? `http://localhost:${port}`;
const isCi = Boolean(process.env.CI);
const fakeBrutusPort = Number(process.env.FAKE_BRUTUS_PORT ?? 4199);

const DESKTOP = { ...devices["Desktop Chrome"] };
const MOBILE = {
  ...devices["Desktop Chrome"],
  viewport: { width: 390, height: 844 },
  hasTouch: true,
};
/** Specs that read the seed exactly and add no accounts of their own. */
const SEED_EXACT = /accounts\.spec\.ts$/;
const SEED_PROJECTS = ["desktop-seed", "mobile-390-seed"];

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: isCi,
  retries: isCi ? 1 : 0,
  reporter: isCi ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    // Specs that check the seed's exact records (counts, order) run first, before any spec adds
    // records of its own; otherwise a parallel spec's test account turns "5 of 5" into "5 of 6".
    { name: "desktop-seed", testMatch: SEED_EXACT, use: DESKTOP },
    { name: "mobile-390-seed", testMatch: SEED_EXACT, use: MOBILE },
    { name: "desktop", testIgnore: SEED_EXACT, dependencies: SEED_PROJECTS, use: DESKTOP },
    // The definition of done requires every screen to work at 390px, so every spec runs there too.
    { name: "mobile-390", testIgnore: SEED_EXACT, dependencies: SEED_PROJECTS, use: MOBILE },
  ],
  webServer: externalBaseUrl
    ? undefined
    : [
        // A scripted Brutus for e2e/brutus.spec.ts; it answers only that spec's messages.
        {
          command: "node e2e/fake-brutus.mjs",
          url: `http://127.0.0.1:${fakeBrutusPort}/`,
          reuseExistingServer: !isCi,
          env: { FAKE_BRUTUS_PORT: String(fakeBrutusPort) },
        },
        {
          // A production build: the dev server compiles each page on first visit and specs time out.
          command: process.env.E2E_DEV ? "pnpm dev" : "bash scripts/e2e-server.sh",
          url: `${baseURL}/api/v1/health`,
          reuseExistingServer: !isCi,
          // Room for a build when the source has changed.
          timeout: 600_000,
          env: {
            PORT: String(port),
            HOSTNAME: "127.0.0.1",
            BRUTUS_API_URL: `http://127.0.0.1:${fakeBrutusPort}`,
            BRUTUS_API_KEY: "e2e-fake",
          },
        },
      ],
});
