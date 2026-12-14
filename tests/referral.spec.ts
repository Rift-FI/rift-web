import { test, expect } from "@playwright/test";
import { installConsoleMocks } from "./helpers/console-mocks";

test.describe("Referral", () => {
  test("invite link /r/:code captures the referrer and leaves the /r/ page", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.goto("/r/ACME2TR8", { waitUntil: "domcontentloaded", timeout: 90_000 });

    // The durable contract: the code is stashed for the next sign-up. (On a
    // signed-in session the onboarding redirect may move us straight to /app;
    // the localStorage value is what the sign-up paths actually read.)
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("pending_referrer")), { timeout: 20_000 })
      .toBe("ACME2TR8");
    await expect.poll(() => page.url()).not.toContain("/r/ACME2TR8");
  });

  test("Settings shows the invite link built from the user's code", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.goto("/app/settings", { waitUntil: "domcontentloaded", timeout: 90_000 });

    await expect(page.getByText("Invite friends", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("https://wallet.riftfi.com/r/ACME2TR8")).toBeVisible();
  });
});
