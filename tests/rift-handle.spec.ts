import { test, expect, type Page } from "@playwright/test";
import { PEER, installConsoleMocks } from "./helpers/console-mocks";

/**
 * Rift-to-Rift payments, through the real screens.
 *
 * Everything up to the passkey is covered here: claiming a handle, resolving
 * one, the note, the review screen, the public riftfi.com/@name page and how a
 * finished payment reads in activity. The signature itself cannot be driven
 * from a test browser — a passkey is bound to a real authenticator on a real
 * domain — so these stop at "Send", and the server half (both ledger rows, the
 * receiver's email) is covered by the backend's riftToRift suite.
 */

const LEDGER = (entries: unknown[]) => (route: any) => route.fulfill({ json: { entries, nextCursor: null } });
const ago = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();

/** Signed out, but with the same mock backend behind it. */
async function signOut(page: Page) {
  await page.addInitScript(() => localStorage.removeItem("token"));
}

test.describe("claiming a handle", () => {
  test("opens with a suggestion already filled in and claims it", async ({ page }) => {
    const state = await installConsoleMocks(page, { rich: true });
    await page.goto("/app/settings");

    const input = page.getByTestId("handle-input");
    await expect(input).toHaveValue("acmetraders");
    await expect(page.getByText("Pick your username")).toBeVisible();
    // The link is the whole point of a handle, so it is shown before committing.
    await expect(page.locator("#handle-status")).toContainText("riftfi.com/@acmetraders");

    await page.getByTestId("handle-claim").click();
    await expect(page.getByTestId("my-handle")).toHaveText("@acmetraders");
    await expect(page.getByText("riftfi.com/@acmetraders")).toBeVisible();

    const put = state.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/v1/me/username"));
    expect(put).toHaveLength(1);
    expect(put[0].body).toEqual({ username: "acmetraders" });
  });

  /**
   * The bug this pins: the handle calls were the only ones in the app built on
   * a private authHeaders() that sent Authorization but no x-api-key.
   * authenticateJWT only skips the key for HS256 session tokens - a legacy
   * sphere token, which is what most signed-in wallets hold, falls through to
   * a path that looks the project up by key and 401s without one. Every test
   * still passed, because the mock backend never looked at the headers.
   */
  test("every authed handle call carries the API key, not just the bearer", async ({ page }) => {
    // page.on("request") rather than page.route: the mock helper registers its
    // own "**/v1/**" handler, and the last route registered wins.
    const seen: { path: string; auth: boolean; key: boolean }[] = [];
    page.on("request", (req) => {
      const path = new URL(req.url()).pathname;
      if (!/\/v1\/(me\/username|usernames\/)/.test(path)) return;
      const h = req.headers();
      seen.push({ path, auth: !!h["authorization"], key: !!h["x-api-key"] });
    });
    await installConsoleMocks(page, { rich: true });
    await page.goto("/app/settings");
    await expect(page.getByTestId("handle-input")).toHaveValue("acmetraders");
    await page.getByTestId("handle-claim").click();
    await expect(page.getByTestId("my-handle")).toHaveText("@acmetraders");

    const authed = seen.filter((r) => /\/v1\/me\/username|availability/.test(r.path));
    expect(authed.length).toBeGreaterThan(0);
    for (const r of authed) {
      expect(r.auth, `${r.path} sent no Authorization`).toBe(true);
      expect(r.key, `${r.path} sent no x-api-key - it will 401 for a legacy token`).toBe(true);
    }
  });

  /**
   * A check that could not complete is not an answer of "taken". It used to
   * leave the button disabled under the neutral hint, which is a dead end with
   * nothing to act on.
   */
  test("a check that fails says so, and still lets you claim", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.route("**/v1/usernames/*/availability", (r) => r.fulfill({ status: 500, json: { error: "BOOM" } }));
    await page.goto("/app/settings");
    await expect(page.getByTestId("handle-check-failed")).toBeVisible();
    await expect(page.getByTestId("handle-claim")).toBeEnabled();
    await page.getByTestId("handle-claim").click();
    await expect(page.getByTestId("my-handle")).toHaveText("@acmetraders");
  });

  test("an account that already has one sees it, not the picker", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: "amschel" });
    await page.goto("/app/settings");
    await expect(page.getByTestId("my-handle")).toHaveText("@amschel");
    await expect(page.getByTestId("handle-input")).toHaveCount(0);
  });

  test("a taken handle is refused, with the server's wording", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.goto("/app/settings");
    await page.getByTestId("handle-input").fill("cynthia");
    await expect(page.locator("#handle-status")).toContainText("That username is taken.");
    await expect(page.getByTestId("handle-claim")).toBeDisabled();
  });

  test("a name that impersonates Rift is refused", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.goto("/app/settings");
    await page.getByTestId("handle-input").fill("support");
    await expect(page.locator("#handle-status")).toContainText("reserved");
    await expect(page.getByTestId("handle-claim")).toBeDisabled();
  });

  /**
   * Shape errors are answered locally. Worth pinning: a round trip per
   * keystroke would be slow AND a free way to enumerate who is on Rift.
   */
  test("a shape error is answered without asking the server", async ({ page }) => {
    const state = await installConsoleMocks(page, { rich: true });
    await page.goto("/app/settings");
    await page.getByTestId("handle-input").fill("ab");
    await expect(page.locator("#handle-status")).toContainText("at least 3 characters");
    await page.getByTestId("handle-input").fill("ab-cd");
    await expect(page.locator("#handle-status")).toContainText("letters, numbers and underscores");
    // Nothing was asked about either bad name (the prefilled suggestion is
    // a legitimate check, so match the typed handles exactly).
    const asked = state.requests.filter((r) => r.path.includes("/usernames/ab"));
    expect(asked).toHaveLength(0);
  });
});

test.describe("sending to a handle", () => {
  test("resolve, amount, note, review", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.goto("/app/send?method=rift");

    await page.getByTestId("rift-handle").fill(PEER.username);
    await expect(page.getByText(PEER.displayName)).toBeVisible();
    await expect(page.getByText(`@${PEER.username}`).first()).toBeVisible();

    await page.getByTestId("rift-amount").fill("12.5");
    await page.getByTestId("rift-note").fill("pizza 🍕");
    await page.getByTestId("rift-review").click();

    // Review: who, how much, and the note, all three before the passkey.
    await expect(page.getByTestId("rift-confirm")).toContainText("12.50 USDC");
    await expect(page.getByText("“pizza 🍕”")).toBeVisible();
    await expect(page.getByText(PEER.displayName)).toBeVisible();
  });

  test("a handle nobody holds cannot be reviewed", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.goto("/app/send?method=rift");
    await page.getByTestId("rift-handle").fill("ghostuser");
    await expect(page.getByText(/No Rift account uses/)).toBeVisible();
    await page.getByTestId("rift-amount").fill("5");
    await expect(page.getByTestId("rift-review")).toBeDisabled();
  });

  test("more than the balance is refused before the passkey", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.goto("/app/send?method=rift");
    await page.getByTestId("rift-handle").fill(PEER.username);
    await page.getByTestId("rift-amount").fill("999999");
    await page.getByTestId("rift-amount").blur();
    await expect(page.getByText(/You can send up to/)).toBeVisible();
    // Review is dead until the amount is sendable: there is nothing to confirm.
    await expect(page.getByTestId("rift-review")).toBeDisabled();
    await expect(page.getByTestId("rift-confirm")).toHaveCount(0);
  });

  test("Rift is offered as a destination, but is not the default", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.goto("/app/send");
    await expect(page.getByTestId("method-rift")).toBeVisible();
    await expect(page.getByTestId("method-rift")).toHaveAttribute("aria-checked", "false");
    await page.getByTestId("method-rift").click();
    await expect(page.getByTestId("rift-handle")).toBeVisible();
  });

  test("a link's handle and amount arrive prefilled", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.goto(`/app/send?method=rift&to=${PEER.username}&amount=25`);
    await expect(page.getByTestId("rift-handle")).toHaveValue(PEER.username);
    await expect(page.getByTestId("rift-amount")).toHaveValue("25");
  });
});

test.describe("riftfi.com/@name", () => {
  test("an open link says who is being paid and asks for a sign-in", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await signOut(page);
    await page.goto(`/@${PEER.username}`);
    await expect(page.getByTestId("pay-handle")).toHaveText(`@${PEER.username}`);
    await expect(page.getByText(PEER.displayName)).toBeVisible();
    await expect(page.getByText("You will choose the amount on the next step.")).toBeVisible();
    await page.getByRole("button", { name: /Continue/ }).click();
    await expect(page).toHaveURL(/\/auth\?next=/);
  });

  test("a closed link shows the amount up front", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await signOut(page);
    await page.goto(`/@${PEER.username}?amount=25`);
    await expect(page.getByTestId("pay-amount")).toHaveText("$25.00");
  });

  test("a junk amount is dropped, not shown", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await signOut(page);
    await page.goto(`/@${PEER.username}?amount=-5`);
    await expect(page.getByTestId("pay-amount")).toHaveCount(0);
    await expect(page.getByTestId("pay-handle")).toBeVisible();
  });

  test("a handle nobody holds says so, and offers Rift", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await signOut(page);
    await page.goto("/@ghostuser");
    await expect(page.getByText("That username is not on Rift")).toBeVisible();
  });

  /** Signed in, the link is a shortcut into the one flow that moves money. */
  test("a signed-in payer lands on the send flow, prefilled", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.goto(`/@${PEER.username}?amount=25`);
    await expect(page).toHaveURL(new RegExp(`/app/send\\?method=rift&to=${PEER.username}&amount=25`));
    await expect(page.getByTestId("rift-amount")).toHaveValue("25");
  });
});

test.describe("payment links", () => {
  /**
   * The point of the handle: one permanent link replaces minting a fresh
   * random code per request (which also had a collision risk).
   */
  test("the permanent link is offered above the invoice list", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: "amschel" });
    await page.goto("/app/payment-links");
    await expect(page.getByTestId("links-handle")).toHaveText("@amschel");
    await expect(page.getByTestId("handle-link")).toHaveText("riftfi.com/@amschel");
    // The same link, with the amount filled in: nothing is created.
    await page.getByTestId("handle-link-amount").fill("40");
    await expect(page.getByTestId("handle-link")).toHaveText("riftfi.com/@amschel?amount=40");
    await page.getByTestId("handle-link-amount").fill("");
    await expect(page.getByTestId("handle-link")).toHaveText("riftfi.com/@amschel");
  });

  test("without a username it invites you to pick one", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.goto("/app/payment-links");
    await expect(page.getByRole("button", { name: "Pick your username" })).toBeVisible();
    await expect(page.getByTestId("handle-link")).toHaveCount(0);
  });
});

test.describe("activity", () => {
  const SENT = {
    id: "led_out",
    createdAt: ago(5),
    type: "transfer_out",
    direction: "debit",
    status: "completed",
    amount: 12.5,
    token: "USDC",
    chain: "BASE",
    counterparty: { address: PEER.address, username: PEER.username, displayName: PEER.displayName },
    metadata: { riftToRift: true, note: "pizza 🍕" },
    txHash: "0xaaa1",
  };
  const RECEIVED = {
    id: "led_in",
    createdAt: ago(9),
    type: "transfer_in",
    direction: "credit",
    status: "completed",
    amount: 40,
    token: "USDC",
    chain: "BASE",
    counterparty: { username: "amschel" },
    metadata: { riftToRift: true },
    txHash: "0xaaa2",
  };

  test("a Rift payment reads as a conversation, not an address", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.route(/\/v1\/ledger(\?.*)?$/, LEDGER([SENT, RECEIVED]));
    await page.goto("/app/payments");

    const rows = page.locator("[data-testid=payment-row]:visible");
    await expect(rows.first()).toContainText(`Sent to @${PEER.username}`);
    await expect(rows.first()).toContainText("“pizza 🍕”");
    await expect(rows.nth(1)).toContainText("Received from @amschel");
    // The 0x address is not what a person recognises; it belongs on the receipt.
    await expect(rows.first()).not.toContainText("0x");
  });

  test("the receipt keeps the note, the chain and the hash", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.route(/\/v1\/ledger(\?.*)?$/, LEDGER([SENT]));
    await page.goto("/app/payments");
    await page.locator("[data-testid=payment-row]:visible").first().click();
    const receipt = page.getByTestId("receipt");
    await expect(receipt).toContainText("pizza 🍕");
    await expect(receipt).toContainText("Rift");
    await expect(receipt).toContainText("0xaaa1");
  });

  test("searching by handle finds the payment", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.route(/\/v1\/ledger(\?.*)?$/, LEDGER([SENT, RECEIVED]));
    await page.goto("/app/payments");
    await page.getByPlaceholder("Reference, address, amount").fill(PEER.username);
    const rows = page.locator("[data-testid=payment-row]:visible");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(`Sent to @${PEER.username}`);
  });

  test("searching by what was written in the note finds it too", async ({ page }) => {
    await installConsoleMocks(page, { rich: true });
    await page.route(/\/v1\/ledger(\?.*)?$/, LEDGER([SENT, RECEIVED]));
    await page.goto("/app/payments");
    await page.getByPlaceholder("Reference, address, amount").fill("pizza");
    await expect(page.locator("[data-testid=payment-row]:visible")).toHaveCount(1);
  });
});
