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
    const state = await installConsoleMocks(page, { rich: true, username: null });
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
    await installConsoleMocks(page, { rich: true, username: null });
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
    await installConsoleMocks(page, { rich: true, username: null });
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
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/settings");
    await page.getByTestId("handle-input").fill("cynthia");
    await expect(page.locator("#handle-status")).toContainText("That username is taken.");
    await expect(page.getByTestId("handle-claim")).toBeDisabled();
  });

  test("a name that impersonates Rift is refused", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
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
    const state = await installConsoleMocks(page, { rich: true, username: null });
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
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift");

    await page.getByTestId("rift-handle").fill(PEER.username);
    await expect(page.getByText(PEER.displayName)).toBeVisible();
    await expect(page.getByText(`@${PEER.username}`).first()).toBeVisible();

    await page.getByTestId("rift-currency").click();
    await page.getByTestId("currency-picker").getByRole("option", { name: /USDC/ }).click();
    await page.getByTestId("rift-amount").fill("12.5");
    await page.getByTestId("rift-note").fill("pizza 🍕");
    await page.getByTestId("rift-review").click();

    // Review: who, how much, and the note, all three before the passkey.
    await expect(page.getByTestId("rift-confirm")).toContainText("12.50 USDC");
    await expect(page.getByText("“pizza 🍕”")).toBeVisible();
    await expect(page.getByText(PEER.displayName)).toBeVisible();
  });

  test("a handle nobody holds cannot be reviewed", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift");
    await page.getByTestId("rift-handle").fill("ghostuser");
    await expect(page.getByText(/No Rift account uses/)).toBeVisible();
    await page.getByTestId("rift-amount").fill("5");
    await expect(page.getByTestId("rift-review")).toBeDisabled();
  });

  test("more than the balance is refused before the passkey", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift");
    await page.getByTestId("rift-handle").fill(PEER.username);
    await page.getByTestId("rift-currency").click();
    await page.getByTestId("currency-picker").getByRole("option", { name: /USDC/ }).click();
    await page.getByTestId("rift-amount").fill("999999");
    await page.getByTestId("rift-amount").blur();
    /*
      The shortfall is the Pay-from picker's to report, not the amount box's:
      the picker is the thing that can also offer the move that fixes it, so
      repeating it under the input would read as a dead end beside a panel
      with a button. It quotes what was TYPED - the 1% gas headroom is in the
      gate, and showing it would ask for 1% more than the person did.
    */
    await expect(page.getByText(/You need 999,999.00 USDC and have/)).toBeVisible();
    // Review is dead until the amount is sendable: there is nothing to confirm.
    await expect(page.getByTestId("rift-review")).toBeDisabled();
    await expect(page.getByTestId("rift-confirm")).toHaveCount(0);
  });

  test("Rift is offered as a destination, but is not the default", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send");
    await expect(page.getByTestId("destination-rift")).toBeVisible();
    await expect(page.getByTestId("destination-rift")).toHaveAttribute("aria-pressed", "false");
    await page.getByTestId("destination-rift").click();
    await expect(page.getByTestId("rift-handle")).toBeVisible();
  });

  test("a link's handle and amount arrive prefilled", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto(`/app/send?method=rift&to=${PEER.username}&amount=25`);
    await expect(page.getByTestId("rift-handle")).toHaveValue(PEER.username);
    await expect(page.getByTestId("rift-amount")).toHaveValue("25");
  });
});

/**
 * Which balance pays.
 *
 * This screen used to pin itself to Base USDC and read exactly one row of the
 * balance, so USDT on Base and USDC on any other chain were invisible to it:
 * "0.00 available", Max dead, nobody payable - while the money sat on the home
 * screen the whole time. Nothing underneath asked for that. A handle resolves
 * to a single smart-account address, an ERC-4337 account has the same address
 * on every EVM chain, and the backend writes both ledger entries from whatever
 * chain and token the client names. It was a UI decision, and it cost people
 * the use of their own funds.
 *
 * The default spread in the mocks is 12,480.55 USDC on Base, 1,520 USDC on
 * Polygon and 860.25 USDT on Arbitrum. Under the old screen, $2,380 of that
 * did not exist.
 */
test.describe("choosing which balance pays", () => {
  test("money on another chain can still pay a handle", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null, balances: { "USDC:POLYGON": 420 } });
    await page.goto("/app/send?method=rift&to=cynthia");

    // Nothing on Base at all, and the screen still found the money.
    await expect(page.getByTestId("source-polygon-usdc")).toBeVisible();
    await expect(page.getByTestId("source-polygon-usdc")).toHaveAttribute("aria-pressed", "true");

    await page.getByTestId("rift-currency").click();
    await page.getByTestId("currency-picker").getByRole("option", { name: /USDC/ }).click();
    await page.getByTestId("rift-amount").fill("100");
    await expect(page.getByTestId("rift-review")).toBeEnabled();
    await page.getByTestId("rift-review").click();
    // The review names the balance, so nobody approves a chain by accident.
    await expect(page.getByTestId("rift-review-source")).toContainText("USDC on Polygon");
  });

  test("a USDT balance pays too, and the unit says USDT, not USDC", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null, balances: { "USDT:ARBITRUM": 500 } });
    await page.goto("/app/send?method=rift&to=cynthia");
    await expect(page.getByTestId("source-arbitrum-usdt")).toHaveAttribute("aria-pressed", "true");

    /*
      The stablecoin option is labelled with the token that will actually
      move. Saying "USDC" above a number that leaves as USDT is the same class
      of lie as the 129x currency bug: the figure is right and the unit is not.
    */
    await page.getByTestId("rift-currency").click();
    await page.getByTestId("currency-picker").getByRole("option", { name: /USDT/ }).click();
    await expect(page.getByTestId("rift-currency")).toContainText("USDT");

    await page.getByTestId("rift-amount").fill("40");
    await page.getByTestId("rift-review").click();
    await expect(page.getByTestId("rift-confirm")).toContainText("40.00 USDT");
    await expect(page.getByTestId("rift-review-source")).toContainText("USDT on Arbitrum");
  });

  test("Base USDC is still what gets picked when it covers the amount", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift&to=cynthia");
    // The point of the picker is not to ASK - it is to stop being wrong. With
    // a Base balance that covers it, the answer is the same as it always was,
    // and the sender taps nothing.
    await expect(page.getByTestId("source-base-usdc")).toHaveAttribute("aria-pressed", "true");
  });

  test("switching the balance leaves the amount alone", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift&to=cynthia");
    await page.getByTestId("rift-currency").click();
    await page.getByTestId("currency-picker").getByRole("option", { name: /USDC/ }).click();
    await page.getByTestId("rift-amount").fill("25");

    await page.getByTestId("source-polygon-usdc").click();
    await expect(page.getByTestId("source-polygon-usdc")).toHaveAttribute("aria-pressed", "true");
    /*
      USDC and USDT are both dollar-pegged, so changing which balance pays
      does not change the unit - and therefore must not change the number.
      The currency picker had to learn this the expensive way (2,000 KES
      becoming 2,000 USDC, a 129x overpay); the same rule holds on this axis
      for the opposite reason.
    */
    await expect(page.getByTestId("rift-amount")).toHaveValue("25");
  });

  test("a balance that cannot cover it on its own offers the move that would", async ({ page }) => {
    // 1,200 on Polygon + 900 on Base: neither covers 1,500, together they do.
    await installConsoleMocks(page, { rich: true, username: null, balances: { "USDC:BASE": 900, "USDC:POLYGON": 1200 } });
    await page.goto("/app/send?method=rift&to=cynthia");
    await page.getByTestId("rift-currency").click();
    await page.getByTestId("currency-picker").getByRole("option", { name: /USDC/ }).click();
    await page.getByTestId("rift-amount").fill("1500");
    await page.getByTestId("rift-amount").blur();

    // Not "you can't", but "here is the one step that makes it work".
    await expect(page.getByTestId("move-first")).toBeVisible();
    await expect(page.getByTestId("rift-review")).toBeDisabled();
  });
});

/**
 * "Send 50 KES" on a rail that only moves USDC.
 *
 * The amount box takes a currency because somebody in Nairobi thinks in
 * shillings. The conversion uses the OFFRAMP rate - the side a payout quotes -
 * so "I sent you 500 KES" survives the receiver cashing out. Both numbers are
 * always on screen: nobody approves a payment whose real size is hidden.
 *
 * KES offramp in the mocks is 129, so 500 KES = 3.875968 USDC.
 */
test.describe("sending in a local currency", () => {
  test("defaults to the currency for the country, not the token", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift&to=cynthia");
    await expect(page.getByTestId("rift-currency")).toContainText("KES");
  });

  test("shows what will actually be sent, and the rate it used", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift&to=cynthia");
    await page.getByTestId("rift-amount").fill("500");
    // 500 / 129 = 3.8759..., shown to 2dp so it reads as a check, not a claim.
    await expect(page.getByTestId("rift-conversion")).toContainText("3.88 USDC");
    await expect(page.getByTestId("rift-conversion")).toContainText("1 USDC = 129 KES");
  });

  /**
   * The currency picker changes the UNIT, so it must move the NUMBER too.
   *
   * It used to leave the number alone, which meant switching KES -> USDC on a
   * typed "2000" turned a 15.50 dollar payment into a 2000 dollar one - and
   * the old "we can't convert KES right now, try USDC" error pointed straight
   * at that switch. What the picker must never do is change how much money
   * leaves while the person only touched the unit.
   */
  test("switching currency keeps the VALUE, not the digits", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift&to=cynthia");
    // 1000 KES at 129 is about 7.75 USDC.
    await page.getByTestId("rift-amount").fill("1000");
    await expect(page.getByTestId("rift-conversion")).toContainText("7.75 USDC");

    await page.getByTestId("rift-currency").click();
    await page.getByTestId("currency-picker").getByRole("option", { name: /NGN/ }).click();
    // Same money, restated in naira: the digits changed, the USDC did not.
    await expect(page.getByTestId("rift-amount")).not.toHaveValue("1000");
    await expect(page.getByTestId("rift-conversion")).toContainText("7.75 USDC");
  });

  test("switching to USDC does not turn 2,000 shillings into 2,000 dollars", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift&to=cynthia");
    await page.getByTestId("rift-amount").fill("2000");
    await page.getByTestId("rift-currency").click();
    await page.getByTestId("currency-picker").getByRole("option", { name: /USDC/ }).click();
    // The exact figure, because this is the one that moves.
    await expect(page.getByTestId("rift-amount")).toHaveValue("15.503876");
    await page.getByTestId("rift-review").click();
    await expect(page.getByTestId("rift-review-amount")).toContainText("15.50");
  });

  test("USDC is still offered, and then there is nothing to convert", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift&to=cynthia");
    await page.getByTestId("rift-currency").click();
    await page.getByTestId("currency-picker").getByRole("option", { name: /USDC/ }).click();
    await page.getByTestId("rift-amount").fill("5");
    await expect(page.getByTestId("rift-conversion")).toHaveCount(0);
  });

  test("review shows the amount typed AND the USDC that moves", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift&to=cynthia");
    await page.getByTestId("rift-amount").fill("500");
    await page.getByTestId("rift-review").click();
    await expect(page.getByTestId("rift-review-amount")).toContainText("500 KES");
    await expect(page.getByTestId("rift-review-usdc")).toContainText("3.875969 USDC");
  });

  /** The balance is USDC; the ceiling has to be stated in what they typed. */
  /**
   * The ceiling is stated BEFORE the mistake, not after it: the hint above the
   * box carries it, in the currency being typed.
   *
   * The exact figure is worth pinning rather than matching loosely, because it
   * is the output of three roundings that have to agree: maxSendable floors
   * 12,480.55 x 0.99 to 6dp (12,355.744499), fromUsdc rounds x129 to cents
   * (1,593,891.04), and maxInCurrency then converts that BACK and only steps
   * down a cent if the round trip would exceed the balance - here it would not
   * (12,355.744496 <= 12,355.744499). Get that chain wrong in the lenient
   * direction and "Max" offers a number the wallet cannot actually send.
   */
  test("the ceiling is expressed in the currency being typed", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift&to=cynthia");
    await expect(page.getByText(/1,593,891.04 KES available/)).toBeVisible();

    // And it is sendable: Max fills exactly that, and nothing refuses it.
    await page.getByTestId("rift-amount").fill("");
    await page.getByRole("button", { name: "Max" }).click();
    await expect(page.getByTestId("rift-amount")).toHaveValue("1593891.04");
    await expect(page.getByTestId("rift-review")).toBeEnabled();

    await page.getByTestId("rift-amount").fill("99999999");
    await page.getByTestId("rift-amount").blur();
    /*
      The ask itself is echoed back in KES, not silently converted. No
      ".00": formatMoney keeps minimumFractionDigits 0 for fiat, so a whole
      number of shillings reads as one. (The USDC branch forces 2dp, which
      is why the sibling test above expects "999,999.00 USDC".)
    */
    await expect(page.getByText(/You need 99,999,999 KES and have/)).toBeVisible();
    await expect(page.getByTestId("rift-review")).toBeDisabled();
  });

  /**
   * Every link minted before currencies existed meant USDC. Reading those as
   * the local currency would quietly change what they ask for.
   */
  test("a closed link with no currency is still USDC", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift&to=cynthia&amount=25");
    await expect(page.getByTestId("rift-currency")).toContainText("USDC");
    await expect(page.getByTestId("rift-amount")).toHaveValue("25");
  });

  test("a closed link can name its own currency", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app/send?method=rift&to=cynthia&amount=500&currency=KES");
    await expect(page.getByTestId("rift-currency")).toContainText("KES");
    await expect(page.getByTestId("rift-conversion")).toContainText("3.88 USDC");
  });
});

test.describe("riftfi.com/@name", () => {
  test("an open link says who is being paid and asks for a sign-in", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await signOut(page);
    await page.goto(`/@${PEER.username}`);
    await expect(page.getByTestId("pay-handle")).toHaveText(`@${PEER.username}`);
    await expect(page.getByText(PEER.displayName)).toBeVisible();
    await expect(page.getByText("You will choose the amount on the next step.")).toBeVisible();
    await page.getByRole("button", { name: /Continue/ }).click();
    await expect(page).toHaveURL(/\/auth\?next=/);
  });

  test("a closed link shows the amount up front", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await signOut(page);
    await page.goto(`/@${PEER.username}?amount=25`);
    await expect(page.getByTestId("pay-amount")).toHaveText("$25.00");
  });

  /**
   * A link asking for 2,000 KES must not read as $2,000 on the only screen a
   * stranger sees. Before this the page rendered every amount with a dollar
   * sign and dropped ?currency= on the way to Send, so a shilling ask became a
   * 129x dollar ask.
   */
  test("a closed link in local currency shows that currency, and the USDC under it", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await signOut(page);
    await page.goto(`/@${PEER.username}?amount=2000&currency=KES`);
    await expect(page.getByTestId("pay-amount")).toHaveText("2,000 KES");
    await expect(page.getByTestId("pay-amount-usdc")).toHaveText("about 15.50 USDC");
    // And it survives the sign-in hand-off, or the next screen would convert
    // nothing and send 2,000 USDC. (Encoded: it rides inside ?next=.)
    await page.getByRole("button", { name: /Continue/ }).click();
    await expect(page).toHaveURL(/\/auth\?next=.*currency%3DKES/);
  });

  test("a currency nobody can quote still shows the number as typed", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await signOut(page);
    await page.goto(`/@${PEER.username}?amount=2000&currency=ZZZ`);
    await expect(page.getByTestId("pay-amount")).toHaveText("2,000 ZZZ");
    await expect(page.getByTestId("pay-amount-usdc")).toHaveCount(0);
  });

  test("a hand-edited currency is shape-checked, and USDC is treated as no currency", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await signOut(page);
    await page.goto(`/@${PEER.username}?amount=25&currency=${encodeURIComponent("<script>")}`);
    await expect(page.getByTestId("pay-amount")).toHaveText("$25.00");
    await page.goto(`/@${PEER.username}?amount=25&currency=USDC`);
    await expect(page.getByTestId("pay-amount")).toHaveText("$25.00");
  });

  test("a junk amount is dropped, not shown", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await signOut(page);
    await page.goto(`/@${PEER.username}?amount=-5`);
    await expect(page.getByTestId("pay-amount")).toHaveCount(0);
    await expect(page.getByTestId("pay-handle")).toBeVisible();
  });

  test("a handle nobody holds says so, and offers Rift", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await signOut(page);
    await page.goto("/@ghostuser");
    await expect(page.getByText("That username is not on Rift")).toBeVisible();
  });

  /** Signed in, the link is a shortcut into the one flow that moves money. */
  test("a signed-in payer lands on the send flow, prefilled", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto(`/@${PEER.username}?amount=25`);
    await expect(page).toHaveURL(new RegExp(`/app/send\\?method=rift&to=${PEER.username}&amount=25`));
    await expect(page.getByTestId("rift-amount")).toHaveValue("25");
  });

  /**
   * A signed-OUT payer must not lose the ask at the door.
   *
   * Continue used to hand /auth a ?next= that nothing ever read: every
   * landing site in the flow called navigate("/app"), so the handle, the
   * amount and the currency were dropped and the payer arrived at an empty
   * dashboard with no idea what they had come for. See src/lib/afterAuth.ts.
   */
  test("a signed-out payer carries the whole ask into sign-in", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await signOut(page);
    await page.goto(`/@${PEER.username}?amount=2000&currency=KES`);
    await page.getByRole("button", { name: /Continue/ }).click();

    // The target is in the URL...
    await expect(page).toHaveURL(/\/auth\?next=/);
    const next = decodeURIComponent(new URL(page.url()).searchParams.get("next") || "");
    expect(next).toContain(`to=${PEER.username}`);
    expect(next).toContain("amount=2000");
    expect(next).toContain("currency=KES");

    // ...and stored, which is what survives the steps in between.
    const stored = await page.evaluate(() => sessionStorage.getItem("rift.after-auth"));
    expect(stored).toBe(next);
  });
});

test.describe("the send rails", () => {
  /**
   * The rail tabs used to call setParams({ method }) with an OBJECT, which
   * replaces the whole query string: a payer who arrived from a pay link lost
   * the handle, the amount and the currency the moment they touched any tab -
   * including tapping the rail they were already on.
   */
  test("switching rail keeps the pay link's prefill", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto(`/app/send?method=rift&to=${PEER.username}&amount=2000&currency=KES`);
    await expect(page.getByTestId("rift-amount")).toHaveValue("2000");

    await page.getByTestId("change-destination").click();
    await page.getByTestId("destination-bank").click();
    await expect(page).toHaveURL(new RegExp(`to=${PEER.username}`));
    await expect(page).toHaveURL(/amount=2000/);
    await expect(page).toHaveURL(/currency=KES/);

    // Back to Rift and the ask is still there.
    await page.getByTestId("change-destination").click();
    await page.getByTestId("destination-rift").click();
    await expect(page.getByTestId("rift-amount")).toHaveValue("2000");
    await expect(page.getByTestId("rift-currency")).toContainText("KES");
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
    // The same link, with the amount filled in: nothing is created. The
    // currency defaults to the one the account is actually in (KE -> KES),
    // because "ask for 40" in Nairobi means shillings, not forty dollars.
    await page.getByTestId("handle-link-amount").fill("40");
    // A trigger button, not a native <select> -- rift-ui.spec.ts:120 forbids
    // native controls on a main screen, and /app/payment-links is one.
    await expect(page.getByTestId("handle-link-currency")).toContainText("KES");
    await expect(page.getByTestId("handle-link")).toHaveText("riftfi.com/@amschel?amount=40&currency=KES");
    await expect(page.getByText(/about 0\.31 USDC/)).toBeVisible();

    // USDC is the one currency the link leaves out: it is the default a bare
    // link already means, so adding it would be noise in every shared URL.
    await page.getByTestId("handle-link-currency").click();
    await page.getByTestId("currency-picker").getByRole("option", { name: /USDC/ }).click();
    await expect(page.getByTestId("handle-link")).toHaveText("riftfi.com/@amschel?amount=40");

    await page.getByTestId("handle-link-amount").fill("");
    await expect(page.getByTestId("handle-link")).toHaveText("riftfi.com/@amschel");
  });

  test("without a username it invites you to pick one", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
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
    await installConsoleMocks(page, { rich: true, username: null });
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
    await installConsoleMocks(page, { rich: true, username: null });
    await page.route(/\/v1\/ledger(\?.*)?$/, LEDGER([SENT]));
    await page.goto("/app/payments");
    await page.locator("[data-testid=payment-row]:visible").first().click();
    const receipt = page.getByTestId("receipt");
    await expect(receipt).toContainText("pizza 🍕");
    await expect(receipt).toContainText("Rift");
    await expect(receipt).toContainText("0xaaa1");
  });

  test("searching by handle finds the payment", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.route(/\/v1\/ledger(\?.*)?$/, LEDGER([SENT, RECEIVED]));
    await page.goto("/app/payments");
    await page.getByPlaceholder("Reference, address, amount").fill(PEER.username);
    const rows = page.locator("[data-testid=payment-row]:visible");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(`Sent to @${PEER.username}`);
  });

  test("searching by what was written in the note finds it too", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.route(/\/v1\/ledger(\?.*)?$/, LEDGER([SENT, RECEIVED]));
    await page.goto("/app/payments");
    await page.getByPlaceholder("Reference, address, amount").fill("pizza");
    await expect(page.locator("[data-testid=payment-row]:visible")).toHaveCount(1);
  });
});

/**
 * The first-run nudge. Modelled on the notification-email prompt: asked on
 * open, not buried in Settings, because a username nobody claims is a feature
 * nobody has.
 */
test.describe("the username prompt on open", () => {
  test("asks for a username on the home screen, with a suggestion ready", async ({ page }) => {
    const state = await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app");

    const prompt = page.getByTestId("handle-prompt");
    await expect(prompt).toBeVisible();
    await expect(prompt.getByText("People send you money with your username.")).toBeVisible();
    await expect(page.getByTestId("handle-input")).toHaveValue("acmetraders");

    await page.getByTestId("handle-claim").click();
    await expect(prompt).toBeHidden();

    const put = state.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/v1/me/username"));
    expect(put).toHaveLength(1);
    expect(put[0].body).toEqual({ username: "acmetraders" });
  });

  test("never asks someone who already has one", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: "acmetraders" });
    await page.goto("/app");
    await expect(page.getByTestId("console-shell")).toBeVisible();
    await expect(page.getByTestId("handle-prompt")).toBeHidden();
  });

  /**
   * Home only. Settings already carries the claim card, and - the reason this
   * is an allow-list rather than "everywhere but Settings" - landing on top of
   * Send made somebody who opened a payment link dismiss a username prompt
   * before they could pay.
   */
  test("stays out of the way of every page but home", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });

    await page.goto("/app/settings");
    await expect(page.getByTestId("handle-input")).toBeVisible();
    await expect(page.getByTestId("handle-prompt")).toBeHidden();
    await expect(page.getByTestId("handle-input")).toHaveCount(1);

    await page.goto("/app/send?method=rift");
    await expect(page.getByTestId("rift-handle")).toBeVisible();
    await expect(page.getByTestId("handle-prompt")).toBeHidden();
  });

  test("Not now closes it for the session, and says so in sessionStorage not localStorage", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app");
    await expect(page.getByTestId("handle-prompt")).toBeVisible();

    await page.getByTestId("handle-prompt-later").click();
    await expect(page.getByTestId("handle-prompt")).toBeHidden();

    // Still gone after a reload inside the same session...
    await page.reload();
    await expect(page.getByTestId("console-shell")).toBeVisible();
    await expect(page.getByTestId("handle-prompt")).toBeHidden();

    // ...and the dismissal is session-scoped, so the next open asks again.
    const where = await page.evaluate(() => ({
      session: sessionStorage.getItem("rift.handle-prompt.dismissed"),
      local: localStorage.getItem("rift.handle-prompt.dismissed"),
    }));
    expect(where).toEqual({ session: "1", local: null });
  });

  /**
   * Three ways out, because this opens by itself. It claims aria-modal, so it
   * owes the keyboard an exit, and a backdrop that looks dismissible has to be.
   */
  test("the close button, Escape and the backdrop all dismiss it", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });

    await page.goto("/app");
    await page.getByTestId("handle-prompt-close").click();
    await expect(page.getByTestId("handle-prompt")).toBeHidden();

    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expect(page.getByTestId("handle-prompt")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("handle-prompt")).toBeHidden();

    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expect(page.getByTestId("handle-prompt")).toBeVisible();
    // The backdrop, not the card: clicking inside must not dismiss.
    await page.getByTestId("handle-input").click();
    await expect(page.getByTestId("handle-prompt")).toBeVisible();
    await page.getByTestId("handle-prompt").click({ position: { x: 5, y: 5 } });
    await expect(page.getByTestId("handle-prompt")).toBeHidden();
  });

  /** The keyboard must not be thrown up before the ask has been read. */
  test("does not grab focus when it opens by itself", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app");
    await expect(page.getByTestId("handle-prompt")).toBeVisible();
    await expect(page.getByTestId("handle-input")).not.toBeFocused();
  });

  /** A name someone else holds is refused here exactly as it is on Settings. */
  test("rejects a taken name without closing", async ({ page }) => {
    await installConsoleMocks(page, { rich: true, username: null });
    await page.goto("/app");
    const input = page.getByTestId("handle-input");
    await input.fill(PEER.username);
    await expect(page.locator("#handle-status")).toContainText("taken");
    await expect(page.getByTestId("handle-claim")).toBeDisabled();
    await expect(page.getByTestId("handle-prompt")).toBeVisible();
  });
});
