import { test, expect, type Page } from "@playwright/test";
import { installConsoleMocks, WALLET } from "./helpers/console-mocks";

/**
 * The Hyperliquid screen (src/v2/pages/hyperliquid/index.tsx).
 *
 * This is the only test that exercises the page itself rather than the
 * libraries under it, so it is deliberately about the two things a
 * screen can get wrong on its own: refusing an amount the bridge would
 * destroy, and offering a destructive action when it is not safe.
 *
 * Nothing here signs or submits a deposit. A deposit needs the Rift
 * bundler and a real passkey approval, so the furthest a test can
 * honestly go is "the button is enabled". Pressing it is a manual step
 * and must happen on testnet first.
 *
 * The passkey is faked the same way tests/hyperliquid-trading-key.spec.ts
 * fakes it, for the same reason: PRF cannot be virtualised reliably, and
 * the subject here is our screen, not the browser's authenticator.
 */

const FLAG_MODULE = "/src/v2/lib/hyperliquid/flag.ts";
const ARB_USDC = 250; // what the Safe holds on Arbitrum, per the mocks below

/** The only part of a WebAuthn request this fake reads. */
interface PrfRequest {
  publicKey: { extensions: { prf: { eval: { first: ArrayBuffer } } } };
}

async function installFakePasskey(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { PublicKeyCredential?: unknown };
    w.PublicKeyCredential = w.PublicKeyCredential ?? function () {};
    (w.PublicKeyCredential as { getClientCapabilities?: unknown }).getClientCapabilities =
      async () => ({});
    Object.defineProperty(navigator, "credentials", {
      configurable: true,
      value: {
        get: async (opts: PrfRequest) => {
          const input = new Uint8Array(opts.publicKey.extensions.prf.eval.first);
          const seed = new TextEncoder().encode("ui-spec-passkey");
          const buf = new Uint8Array(seed.length + input.length);
          buf.set(seed, 0);
          buf.set(input, seed.length);
          const digest = await crypto.subtle.digest("SHA-256", buf);
          const rawId = new TextEncoder().encode("cred-ui");
          return {
            rawId: rawId.buffer.slice(rawId.byteOffset, rawId.byteOffset + rawId.byteLength),
            response: {},
            getClientExtensionResults: () => ({ prf: { results: { first: digest } } }),
          };
        },
      },
    });
  });
}

/** Hyperliquid's public info API. `funded` decides whether the account reads empty. */
async function installHyperliquid(page: Page, opts: { funded?: boolean } = {}) {
  await page.route("https://api.hyperliquid.xyz/info", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    if (body.type === "clearinghouseState") {
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          marginSummary: { accountValue: opts.funded ? "120.5" : "0.0" },
          withdrawable: opts.funded ? "118.5" : "0.0",
          assetPositions: [],
        }),
      });
    }
    if (body.type === "spotClearinghouseState") {
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          balances: opts.funded ? [{ coin: "HYPE", total: "3.25", hold: "0" }] : [],
        }),
      });
    }
    return route.fulfill({ contentType: "application/json", body: "{}" });
  });
}

async function open(page: Page, opts: { funded?: boolean } = {}) {
  await installFakePasskey(page);
  await installConsoleMocks(page, {
    rich: true,
    balances: { "USDC:BASE": 12480.55, "USDC:ARBITRUM": ARB_USDC },
  });
  await installHyperliquid(page, opts);
  // ?hl=1 is the unlock. Without it the route redirects, which is its own test.
  await page.goto("/app/hyperliquid?hl=1");
  // Through a variable: a literal specifier here is type-checked against the
  // Node program, where a browser-served path does not resolve.
  const on = await page.evaluate(
    (mod) =>
      import(/* @vite-ignore */ mod).then(
        (m: { FEATURE_HYPERLIQUID: boolean }) => m.FEATURE_HYPERLIQUID,
      ),
    FLAG_MODULE,
  );
  test.skip(!on, "VITE_FEATURE_HYPERLIQUID is off for this server, so the route is not registered");
}

test.describe("the Hyperliquid screen", () => {
  test("is unreachable on a device that has not been unlocked", async ({ page }) => {
    await installFakePasskey(page);
    await installConsoleMocks(page, { rich: true });
    await installHyperliquid(page);
    await page.goto("/app/hyperliquid");
    // Redirected home, with nothing of the screen rendered.
    await expect(page).toHaveURL(/\/app$/, { timeout: 30_000 });
    await expect(page.getByTestId("hl-risk")).toHaveCount(0);

    // And no entry advertising it under Advanced.
    await page.goto("/app/advanced");
    await expect(page.getByTestId("advanced-list")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("advanced-hyperliquid")).toHaveCount(0);
  });

  test("the unlock link opens it, and it is still never advertised anywhere", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("hl-risk")).toBeVisible({ timeout: 30_000 });

    // Unlocked or not, nothing in the app offers this screen by name. Markets
    // is the tab people get; this one is reachable only by typing the path,
    // which is what keeps the word off every screen.
    await page.goto("/app/advanced");
    await expect(page.getByTestId("advanced-list")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("advanced-hyperliquid")).toHaveCount(0);
    await expect(page.getByTestId("advanced-list")).not.toContainText("Hyperliquid");

    // Persisted, so the next visit needs no link.
    await page.goto("/app/hyperliquid");
    await expect(page.getByTestId("hl-risk")).toBeVisible({ timeout: 30_000 });

    // ?hl=0 closes it again.
    await page.goto("/app/hyperliquid?hl=0");
    await expect(page).toHaveURL(/\/app$/, { timeout: 30_000 });
  });

  test("says the account is separate and losable before offering anything", async ({ page }) => {
    await open(page);
    const risk = page.getByTestId("hl-risk");
    await expect(risk).toBeVisible();
    // The two facts a person has to leave with.
    await expect(risk).toContainText("separate account from your Rift wallet");
    await expect(risk).toContainText(/lose this device and your\s+passkey/);
    // And nothing to sign until a key exists.
    await expect(page.getByTestId("hl-create-key")).toBeVisible();
    await expect(page.getByTestId("hl-deposit")).toHaveCount(0);
  });

  test("creating a key reveals a trading address, and it survives a reload", async ({ page }) => {
    await open(page);
    test.slow(); // first import pulls ethers through vite's optimizer
    await page.getByTestId("hl-create-key").click();
    const addr = page.getByTestId("hl-address");
    await expect(addr).toBeVisible({ timeout: 30_000 });
    const shown = (await addr.textContent())!.trim();
    expect(shown).toMatch(/^0x[0-9a-fA-F]{8}/);

    // Not the Safe. If these were ever equal the whole design would be wrong.
    expect(shown.slice(0, 10).toLowerCase()).not.toBe(WALLET.slice(0, 10).toLowerCase());

    await page.reload();
    await expect(page.getByTestId("hl-address")).toHaveText(shown, { timeout: 30_000 });
    await expect(page.getByTestId("hl-create-key")).toHaveCount(0);
  });

  test("refuses a deposit the bridge would destroy, and one the Safe cannot cover", async ({
    page,
  }) => {
    await open(page);
    test.slow();
    await page.getByTestId("hl-create-key").click();
    await expect(page.getByTestId("hl-address")).toBeVisible({ timeout: 30_000 });

    const amount = page.getByTestId("hl-deposit-amount");
    const submit = page.getByTestId("hl-deposit");
    const err = page.getByTestId("hl-deposit-error");

    // Under the floor: the money would be lost, so the screen must not let
    // it past. The message states the rule rather than naming the venue or
    // describing what the bridge does with the money.
    await amount.fill("4.99");
    await expect(err).toHaveText("The smallest amount you can add is $5.00.");
    await expect(submit).toBeDisabled();

    // More than the Safe holds.
    await amount.fill(String(ARB_USDC + 1));
    await expect(err).toHaveText("You have $" + ARB_USDC.toFixed(2) + " in your Rift wallet.");
    await expect(submit).toBeDisabled();

    // Zero and junk are refused too, without claiming anything about the bridge.
    await amount.fill("0");
    await expect(err).toHaveText("Enter an amount.");
    await expect(submit).toBeDisabled();

    // A workable amount clears it. Not clicked: that would sign and spend.
    await amount.fill("25");
    await expect(err).toHaveCount(0);
    await expect(submit).toBeEnabled();
  });

  test("warns about the two approvals a deposit costs", async ({ page }) => {
    await open(page);
    test.slow();
    await page.getByTestId("hl-create-key").click();
    await expect(page.getByTestId("hl-address")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/two passkey approvals/)).toBeVisible();
  });

  test("offers to remove the key only while the account reads empty", async ({ page }) => {
    await open(page); // not funded
    test.slow();
    await page.getByTestId("hl-create-key").click();
    await expect(page.getByTestId("hl-address")).toBeVisible({ timeout: 30_000 });

    // Confirm is a second click, never a single one.
    await expect(page.getByTestId("hl-forget")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("hl-forget-confirm")).toHaveCount(0);
    await page.getByTestId("hl-forget").click();
    await expect(page.getByTestId("hl-forget-confirm")).toBeVisible();

    // Keeping it backs out without touching the key.
    await page.getByRole("button", { name: "Keep it" }).click();
    await expect(page.getByTestId("hl-address")).toBeVisible();

    // And it really removes it.
    await page.getByTestId("hl-forget").click();
    await page.getByTestId("hl-forget-confirm").click();
    await expect(page.getByTestId("hl-create-key")).toBeVisible({ timeout: 30_000 });
  });

  test("a funded account shows its balances and hides the remove action", async ({ page }) => {
    await open(page, { funded: true });
    test.slow();
    await page.getByTestId("hl-create-key").click();
    await expect(page.getByTestId("hl-address")).toBeVisible({ timeout: 30_000 });

    await expect(page.getByText("120.50")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("118.50")).toBeVisible();
    await expect(page.getByText("Spot HYPE")).toBeVisible();
    // Money is on it, so the one irreversible control is not offered at all.
    await expect(page.getByTestId("hl-forget")).toHaveCount(0);

    // Move and withdraw both refuse an empty amount.
    await expect(page.getByTestId("hl-move")).toBeDisabled();
    await expect(page.getByTestId("hl-withdraw")).toBeDisabled();
    await page.getByTestId("hl-withdraw-amount").fill("50");
    await expect(page.getByTestId("hl-withdraw")).toBeEnabled();
  });
});
