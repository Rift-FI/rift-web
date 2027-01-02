import { test, expect, type Page, type Route } from "@playwright/test";
import { installConsoleMocks } from "./helpers/console-mocks";

/**
 * Wallet recovery screens: settings (status, turn on, stop an open case),
 * the "lost my passkey" flow (code → ID check → new passkey → waiting), and
 * the public "stop" page from the email link. The backend is mocked; the
 * passkey prompts themselves are covered by the passkey specs.
 */

type Case = Record<string, any>;
const baseCase = (over: Partial<Case> = {}): Case => ({
  id: "case-1",
  status: "kyc_required",
  walletAddress: "0x1111111111111111111111111111111111111111",
  kycMustMatchPrevious: true,
  kycVerifiedAt: null,
  hasNewPasskey: false,
  chains: [],
  nextStepAt: null,
  cancelReason: null,
  createdAt: new Date().toISOString(),
  completedAt: null,
  cancelledAt: null,
  ...over,
});

interface RecoveryMock {
  enabled: boolean;
  case: Case | null;
  calls: Array<{ method: string; path: string; body: any; auth?: string }>;
  kycAnswer: Case | null;
  stopFails?: boolean;
}

async function mockRecovery(page: Page, init: Partial<RecoveryMock> = {}) {
  const m: RecoveryMock = { enabled: false, case: null, calls: [], kycAnswer: null, ...init };
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/v1/wallet/recovery**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    let body: any = {};
    try {
      body = req.postDataJSON() ?? {};
    } catch {
      body = {};
    }
    m.calls.push({ method, path, body, auth: req.headers().authorization });
    if (method === "OPTIONS") return route.fulfill({ status: 204 });
    if (path.endsWith("/recovery/open-case")) return json(route, { case: m.case });
    if (path.endsWith("/v1/wallet/recovery") && method === "GET") {
      return json(route, {
        available: true,
        enabled: m.enabled,
        walletAddress: "0x1111111111111111111111111111111111111111",
        chains: [{ chainId: 8453, supported: true, deployed: true, enabled: m.enabled, pending: false }],
        vetoWindowHours: 12,
        graceDays: 3,
        case: m.case,
      });
    }
    if (path.endsWith("/recovery/enable")) {
      m.enabled = true;
      return json(route, { status: "enabled", tickets: [] });
    }
    if (path.endsWith("/recovery/cases") && method === "POST") {
      if (body.otpCode !== "1234") return json(route, { error: "INVALID_OTP", message: "That code is wrong or has expired." }, 400);
      m.case = baseCase();
      return json(route, m.case);
    }
    if (path.endsWith("/kyc-check")) return json(route, m.kycAnswer ?? { ...m.case, kyc: "pending" });
    if (/\/cases\/[^/]+\/cancel$/.test(path)) {
      if (m.stopFails) {
        m.case = { ...m.case, stopping: true };
        return json(route, { error: "RECOVERY_VETO_FAILED", message: "x" }, 502);
      }
      m.case = baseCase({ status: "cancelled", cancelledAt: new Date().toISOString() });
      return json(route, m.case);
    }
    if (path.endsWith("/recovery/stop")) {
      if (body.token !== "tok_ok") return json(route, { error: "RECOVERY_NOT_FOUND", message: "This link has expired or was already used" }, 404);
      return json(route, { status: "cancelled" });
    }
    return json(route, { error: "NOT_FOUND" }, 404);
  });
  return m;
}

test.describe("wallet recovery", () => {
  test("settings: off → turn on", async ({ page }) => {
    await installConsoleMocks(page, { device: "trusted" });
    await mockRecovery(page);
    await page.goto("/app/settings/security/recovery");
    const status = page.getByTestId("recovery-status");
    await expect(status).toContainText("Off", { timeout: 15_000 });
    await expect(status).toContainText("Not yet");
    await page.getByTestId("recovery-enable").click();
    await expect(page.getByText("Recovery is on")).toBeVisible();
    await expect(status).toContainText("On");
    await expect(status).toContainText("Protected");
    await expect(page.getByTestId("recovery-lost-link")).toBeVisible();
  });

  test("settings: an open recovery can be stopped by the owner", async ({ page }) => {
    await installConsoleMocks(page, { device: "trusted" });
    const m = await mockRecovery(page, {
      enabled: true,
      case: baseCase({ status: "proposed", nextStepAt: new Date(Date.now() + 10 * 3600_000).toISOString() }),
    });
    await page.goto("/app/settings/security/recovery");
    const card = page.getByTestId("recovery-case-card");
    await expect(card).toContainText("Recovery in progress", { timeout: 15_000 });
    await card.getByTestId("recovery-stop").click();
    await expect(page.getByText("Recovery stopped").first()).toBeVisible();
    expect(m.calls.some((c) => c.method === "POST" && c.path.endsWith("/cases/case-1/cancel"))).toBe(true);
  });

  test("flow: code → ID check → passkey step, then the waiting screen", async ({ page }) => {
    await installConsoleMocks(page, { device: "trusted" });
    await page.route("**/v1/one-time-codes**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, message: "sent" }) })
    );
    const m = await mockRecovery(page, { enabled: true });
    await page.goto("/app/recovery");
    await page.getByTestId("recovery-begin").click({ timeout: 15_000 });
    const otp = page.getByLabel("Verification code");
    await otp.fill("9999");
    await page.getByRole("button", { name: /confirm|continue|verify/i }).first().click();
    await expect(page.getByRole("alert").first()).toContainText(/wrong|expired/i);
    await otp.fill("");
    await otp.fill("1234");
    await page.getByRole("button", { name: /confirm|continue|verify/i }).first().click();
    await expect(page.getByRole("heading", { name: "Verify your ID" })).toBeVisible();
    const started = m.calls.filter((c) => c.path.endsWith("/recovery/cases")).pop();
    expect(started?.body).toMatchObject({ otpCode: "1234" });
    expect(started?.body.email || started?.body.phoneNumber).toBeTruthy();

    // KYC still under review → message; then it passes → passkey step.
    await page.getByTestId("recovery-kyc-check").click();
    await expect(page.getByTestId("recovery-kyc-message")).toContainText("being reviewed");
    m.kycAnswer = baseCase({ kyc: "needs_review" });
    await page.getByTestId("recovery-kyc-check").click();
    await expect(page.getByTestId("recovery-kyc-message")).toContainText("Someone at Rift will review");
    m.kycAnswer = baseCase({ status: "passkey_required", kyc: "verified", kycVerifiedAt: new Date().toISOString() });
    m.case = m.kycAnswer;
    await page.getByTestId("recovery-kyc-check").click();
    await expect(page.getByRole("heading", { name: "Create your new passkey" })).toBeVisible();

    // Recovery proposed (passkey created elsewhere): the waiting screen counts down.
    m.case = baseCase({ status: "proposed", hasNewPasskey: true, nextStepAt: new Date(Date.now() + 11 * 3600_000 + 30 * 60_000).toISOString() });
    await page.reload();
    await expect(page.getByTestId("recovery-waiting")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("recovery-countdown")).toHaveText(/^1[01]h \d+m$/);
  });

  test("home shows an open recovery, and it can be picked up again", async ({ page }) => {
    await installConsoleMocks(page, { device: "trusted" });
    await mockRecovery(page, { enabled: true, case: baseCase() });
    await page.goto("/app");
    const banner = page.getByTestId("home-recovery");
    await expect(banner).toContainText("A wallet recovery was started", { timeout: 15_000 });
    await banner.getByRole("button").first().click();
    await page.getByTestId("recovery-resume").click();
    await expect(page.getByRole("heading", { name: "Verify your ID" })).toBeVisible();
  });

  test("a stop that isn't complete is never reported as stopped", async ({ page }) => {
    await installConsoleMocks(page, { device: "trusted" });
    await mockRecovery(page, {
      enabled: true,
      stopFails: true,
      case: baseCase({ status: "proposed", chains: [{ chainId: 8453, status: "proposed" }, { chainId: 137, status: "failed" }] }),
    });
    await page.goto("/app/settings/security/recovery");
    await expect(page.getByTestId("recovery-networks")).toContainText("Not started", { timeout: 15_000 });
    await page.getByTestId("recovery-stop").click();
    await expect(page.getByText("couldn't stop it on every network", { exact: false })).toBeVisible();
    await expect(page.getByTestId("recovery-case-card")).toContainText("Stopping this recovery");
    await expect(page.getByText("Recovery stopped")).toHaveCount(0);
  });

  test("a finished recovery names the networks it missed", async ({ page }) => {
    await installConsoleMocks(page, { device: "trusted" });
    await mockRecovery(page, { enabled: true, case: baseCase({ status: "completed", completedAt: new Date().toISOString(), unrecoveredChains: [137] }) });
    await page.goto("/app/recovery");
    await expect(page.getByTestId("recovery-done")).toContainText("except on Polygon", { timeout: 15_000 });
  });

  test("email link stops a recovery without signing in", async ({ page }) => {
    const m = await mockRecovery(page);
    await page.goto("/recovery/stop?token=tok_ok");
    const card = page.getByTestId("recovery-stop-page");
    await expect(card.getByRole("heading", { name: "Stop this wallet recovery?" })).toBeVisible();
    await card.getByTestId("recovery-stop-confirm").click();
    await expect(card.getByRole("heading", { name: "Recovery stopped" })).toBeVisible();
    const req = m.calls.find((c) => c.path.endsWith("/recovery/stop"));
    expect(req?.body).toEqual({ token: "tok_ok" });
    expect(req?.auth).toBeUndefined();
  });

  test("a used link says so", async ({ page }) => {
    await mockRecovery(page);
    await page.goto("/recovery/stop?token=tok_used_xxxxxxxxxxxxxxxx");
    await page.getByTestId("recovery-stop-confirm").click();
    await expect(page.getByTestId("recovery-stop-page")).toContainText("expired or was already used");
  });
});
