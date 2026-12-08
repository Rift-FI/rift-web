import { test, expect, Page } from "@playwright/test";
import { installConsoleMocks } from "./helpers/console-mocks";

/**
 * Sign out erases the account, not the device.
 *
 * Both sign out buttons used to call `localStorage.clear()` inline, which
 * took every device preference with it, including the theme. The drift
 * that caused the original bug was two call sites clearing storage their
 * own way, so the boundary is worth pinning.
 *
 * Two keys sit on the device side of it. The theme, because appearance
 * belongs to the browser. And the markets owner map, because the markets
 * account it points at survives sign out -- that account is sealed in
 * IndexedDB and holds money. Keeping the account while wiping the pointer
 * to it is how someone's own account goes missing from them.
 *
 * These tests pin the boundary: device state survives, everything that
 * belongs to the account or the session does not.
 */

/** Keys that must outlive a sign out. */
const KEEP = {
  rift_theme: "dark",
  // Public addresses of the person signing out, pointing at the markets
  // account this device files for them. Not a credential, and the thing
  // it points at is not being erased either.
  "rift.markets.owner": '{"0x7a3f9c21b4e8d05a61c2f3e9b0d4a8c6e1f25b9d":"0x7a3f9c21b4e8d05a61c2f3e9b0d4a8c6e1f25b9d"}',
};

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
