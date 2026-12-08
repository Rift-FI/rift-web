import { test, expect, Page } from "@playwright/test";
import { installConsoleMocks } from "./helpers/console-mocks";

/**
 * Sign out erases the account, not the device.
 *
 * Both sign out buttons used to call `localStorage.clear()` inline, which
 * took every device preference with it, including the theme. Markets used
 * to be in the same boat through a per-device unlock key; it is open to
 * everyone now, so there is no such key and the theme is what is left to
 * protect. The boundary is still worth pinning: the drift that caused the
 * original bug was two call sites clearing storage their own way.
 *
 * These tests pin the boundary: device preferences survive, everything that
 * belongs to the account or the session does not.
 */

/** Keys that must outlive a sign out. */
const KEEP = { rift_theme: "dark" };

/** Keys that must not. One credential, one session, one cache. */
const WIPE = {
  token: "a-real-looking-token",
  rift_lp_session: "lp-session",
  rift_in_transit: '[{"hash":"0xabc"}]',
};

async function seed(page: Page) {
  await page.evaluate(
    ([keep, wipe]) => {
      for (const [k, v] of Object.entries({ ...keep, ...wipe })) localStorage.setItem(k, v);
      // The username prompt's "Not now" lives in sessionStorage, which
      // localStorage.clear() never touched. Settings' sign out forgot it.
      sessionStorage.setItem("rift.handle-prompt.dismissed", "1");
    },
    [KEEP, WIPE] as const,
  );
}

async function storage(page: Page) {
  return page.evaluate(() => ({
    local: Object.fromEntries(
      Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]),
    ) as Record<string, string | null>,
    sessionKeys: Object.keys(sessionStorage),
  }));
}

test.describe("sign out", () => {
  test.beforeEach(async ({ page }) => {
    await installConsoleMocks(page);
  });

  test("from Settings: the device keeps its theme", async ({ page }) => {
    await page.goto("/app/settings");
    await seed(page);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/auth$/, { timeout: 15_000 });

    const { local, sessionKeys } = await storage(page);
    for (const [k, v] of Object.entries(KEEP)) expect(local[k], `${k} must survive`).toBe(v);
    for (const k of Object.keys(WIPE)) expect(local[k], `${k} must be gone`).toBeFalsy();
    // Settings never cleared this before, so the next person was never
    // asked for a username.
    expect(sessionKeys).not.toContain("rift.handle-prompt.dismissed");
  });

  test("from the account menu: the same boundary", async ({ page }) => {
    await page.goto("/app");
    await seed(page);

    await page.locator('[aria-label="Account menu"]:visible').first().click();
    // The menu entry carries role="menuitem", which overrides the implicit
    // button role; Settings' own Sign out really is a button.
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/auth$/, { timeout: 15_000 });

    const { local } = await storage(page);
    for (const [k, v] of Object.entries(KEEP)) expect(local[k], `${k} must survive`).toBe(v);
    for (const k of Object.keys(WIPE)) expect(local[k], `${k} must be gone`).toBeFalsy();
  });

  test("Markets is there before signing in and after signing out", async ({ page }) => {
    await page.goto("/app/settings");
    await seed(page);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/auth$/, { timeout: 15_000 });

    // Open to everyone, so nothing about signing out can take it away.
    await page.goto("/app");
    // The sidebar link is in the DOM on mobile too, just CSS hidden, so
    // match on what is actually on screen rather than what exists.
    await expect(
      page.locator('[data-testid="nav-events"]:visible, [data-testid="tab-events"]:visible').first(),
    ).toBeVisible({ timeout: 15_000 });
  });
});
