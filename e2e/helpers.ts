import { expect, test, type Locator, type Page } from "@playwright/test";

/** Fails when the page scrolls sideways, which is how a broken 390px layout shows up. */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, "page should not scroll horizontally").toBeLessThanOrEqual(0);
}

/**
 * Waits until React has hydrated the element (its props are attached), so a click on it is
 * handled. Clicking before that does nothing, and retrying the click races the first one.
 */
export async function waitForHydration(target: Locator) {
  await expect
    .poll(
      () => target.evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactProps$"))),
      { timeout: 30_000 },
    )
    .toBe(true);
}

/** The seeded admin (E0-10); override with E2E_EMAIL / E2E_PASSWORD. */
export const e2eUser = {
  email: process.env.E2E_EMAIL ?? "admin@compass.zm",
  password: process.env.E2E_PASSWORD ?? "Compass!2026",
};

/**
 * How long sign-in may take to redirect: what is left of the test's own timeout, less a margin
 * so the failure still names sign-in. The first sign-in on a cold or busy server compiles the
 * app routes and can take well over 15 seconds; a test marked slow gets more time too.
 */
export function signInTimeout(testTimeout: number): number {
  if (testTimeout <= 0) return 60_000;
  return Math.max(15_000, testTimeout - 5_000);
}

/** The running test's timeout (Playwright's 30 s default outside a test, such as in setup). */
function currentTestTimeout(): number {
  try {
    return test.info().timeout;
  } catch {
    return 30_000;
  }
}

/** How long a sign-in in the running test may wait for its redirect (see signInTimeout). */
export function signInWait(): number {
  return signInTimeout(currentTestTimeout());
}

/** Signs in through the login form and waits for the redirect away from /login. */
export async function signIn(page: Page, password = e2eUser.password) {
  if (!new URL(page.url()).pathname.startsWith("/login")) await page.goto("/login");
  await page.getByLabel("Work email").fill(e2eUser.email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", {
    timeout: signInWait(),
  });
}
