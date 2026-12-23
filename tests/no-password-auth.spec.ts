import { test, expect } from "@playwright/test";

// Username + password sign-in and sign-up were turned off on 2026-12-23
// (accounts were taken over by guessing passwords). The backend refuses them
// with 403 PASSWORD_LOGIN_DISABLED; the app must not offer them at all.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem("demo_completed", "true");
  });
});

test("sign-in sheet offers no username & password option", async ({ page }) => {
  await page.goto("/auth");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Sign in to your Rift account")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Email address", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Username & password")).toHaveCount(0);
});

test("sign-up sheet offers no username & password option", async ({ page }) => {
  await page.goto("/auth");
  await page.getByText("Get started", { exact: true }).click();
  await expect(page.getByText("Choose how you'd like to sign up")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Email address", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Username & password")).toHaveCount(0);
});
