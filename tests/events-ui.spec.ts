import { test, expect, type Page } from "@playwright/test";
import { installConsoleMocks } from "./helpers/console-mocks";

/**
 * The Markets screens (src/v2/pages/events/).
 *
 * The venue's info API is stubbed, so these tests are about OUR screens:
 * what the list shows, what the ticket computes, and -- the part that
 * actually protects someone -- whether the recovery phrase can reach the
 * glass without the consent and the hold.
 *
 * Nothing here signs an order. A fill needs a funded account on a live
 * book; the honest limit of a test is "the confirm button says the right
 * number and is enabled". Pressing it is a manual step.
 *
 * The passkey is faked the same way tests/hyperliquid-ui.spec.ts fakes it,
 * for the same reason: PRF cannot be virtualised reliably, and the subject
 * here is our screen, not the browser's authenticator.
 */

const FLAG_MODULE = "/src/v2/lib/hyperliquid/flag.ts";

/** Two markets: one plain yes/no, one question with three named answers. */
const META = {
  feeScale: "1",
  outcomes: [
    {
      outcome: 1,
      name: "crypto_above",
      description: "perp:BTC|strike:120000|time:20270101-0000",
      venue: "out",
      deployerFeeScale: "1",
      sideSpecs: [{ name: "Above" }, { name: "Below" }],
    },
    { outcome: 7, name: "sports_win", description: "sport:football|participant:Arsenal", venue: "out" },
    { outcome: 8, name: "sports_win", description: "sport:football|participant:Chelsea", venue: "out" },
    { outcome: 9, name: "sports_win", description: "sport:football|participant:Spurs", venue: "out" },
  ],
  questions: [
    {
      question: 3,
      name: "sports_winner",
      description: "competition:Premier League|stage:Title|scheduledStart:20270510-1500",
      namedOutcomes: [7, 8, 9],
      fallbackOutcome: 0,
    },
  ],
};

const TEMPLATES = [
  { id: "crypto_above", name: "Will {perp} be above {strike} on {time}?" },
  { id: "sports_winner", name: "{competition} {stage} winner" },
  { id: "sports_win", name: "{participant}" },
];

/** Yes/No pairs. #10 is outcome 1 side 0, #11 is side 1, and so on. */
const MIDS: Record<string, string> = {
  "#10": "0.62",
  "#11": "0.38",
  "#70": "0.45",
  "#71": "0.55",
  "#80": "0.30",
  "#81": "0.70",
  "#90": "0.12",
  "#91": "0.88",
};

function candle(i: number, c: number) {
  return {
    t: Date.now() - (24 - i) * 3_600_000,
    o: String(c),
    h: String(c + 0.02),
    l: String(c - 0.02),
    c: String(c),
    v: "1000",
  };
}

interface Opts {
  /** Outcome shares the address holds, as [outcome, side, size, cost]. */
  held?: [number, number, number, number][];
  /** Spendable USDC on the venue's spot side. */
  cash?: number;
}

async function installVenue(page: Page, opts: Opts = {}) {
  await page.route("https://api.hyperliquid.xyz/info", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    const json = (v: unknown) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(v) });
    switch (body.type) {
      case "outcomeMeta":
        return json(META);
      case "outcomeTemplates":
        return json(TEMPLATES);
      case "allMids":
        return json(MIDS);
      case "l2Book":
        // A thin book on purpose: a deep flat one would never exercise the
        // walk, which is the part that can overstate what someone gets.
        return json({
          levels: [
            [
              { px: "0.60", sz: "50" },
              { px: "0.58", sz: "100" },
            ],
            [
              { px: "0.62", sz: "40" },
              { px: "0.66", sz: "200" },
            ],
          ],
        });
      case "candleSnapshot":
        return json(Array.from({ length: 24 }, (_, i) => candle(i, 0.5 + i * 0.005)));
      case "spotClearinghouseState":
        return json({
          balances: [
            { coin: "USDC", total: String(opts.cash ?? 0), hold: "0" },
            ...(opts.held ?? []).map(([o, s, size, cost]) => ({
              coin: "+" + (o * 10 + s),
              total: String(size),
              entryNtl: String(cost),
            })),
          ],
        });
      case "clearinghouseState":
        return json({ marginSummary: { accountValue: "0.0" }, withdrawable: "0.0", assetPositions: [] });
      default:
        return json({});
    }
  });
}

async function installFakePasskey(page: Page) {
  await page.addInitScript(() => {
    (window as any).PublicKeyCredential = (window as any).PublicKeyCredential || function () {};
    (window as any).PublicKeyCredential.getClientCapabilities = async () => ({});
    Object.defineProperty(navigator, "credentials", {
      configurable: true,
      value: {
        get: async (o: any) => {
          const input = new Uint8Array(o.publicKey.extensions.prf.eval.first);
          const seed = new TextEncoder().encode("events-spec-passkey");
          const buf = new Uint8Array(seed.length + input.length);
          buf.set(seed, 0);
          buf.set(input, seed.length);
          const digest = await crypto.subtle.digest("SHA-256", buf);
          const rawId = new TextEncoder().encode("cred-events");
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

async function open(page: Page, path = "/app/events", opts: Opts = {}) {
  await installFakePasskey(page);
  await installConsoleMocks(page, { rich: true, balances: { "USDC:ARBITRUM": 250 } });
  await installVenue(page, opts);
  const sep = path.includes("?") ? "&" : "?";
  await page.goto(path + sep + "hl=1");
  const on = await page.evaluate(
    (mod) => import(/* @vite-ignore */ mod).then((m: any) => m.FEATURE_HYPERLIQUID),
    FLAG_MODULE,
  );
  test.skip(!on, "VITE_FEATURE_HYPERLIQUID is off for this server, so the routes are not registered");
}

/** Seed a restored account so the screens have a key without a create flow. */
const PHRASE = "legal winner thank year wave sausage worth useful legal winner thank yellow";

async function restore(page: Page) {
  await page.goto("/app/events/account?hl=1");
  await expect(page.getByTestId("restore-open")).toBeVisible({ timeout: 45_000 });
  await page.getByTestId("restore-open").click();
  await page.getByTestId("restore-input").fill(PHRASE);
  await expect(page.getByTestId("restore-count")).toContainText("checks out");
  await page.getByTestId("restore-submit").click();
  await expect(page.getByTestId("phrase-card")).toBeVisible({ timeout: 45_000 });
}

test.describe("Markets", () => {
  test("is unreachable on a device that has not been unlocked", async ({ page }) => {
    await installFakePasskey(page);
    await installConsoleMocks(page, { rich: true });
    await installVenue(page);
    await page.goto("/app/events");
    await expect(page).toHaveURL(/\/app$/, { timeout: 45_000 });
    await expect(page.getByTestId("events-list")).toHaveCount(0);
    // And no tab advertising it.
    await expect(page.getByTestId("tab-events")).toHaveCount(0);
  });

  test("lists markets with a chance on each, and never names the venue", async ({ page }) => {
    await open(page);
    const list = page.getByTestId("events-list");
    await expect(list).toBeVisible({ timeout: 45_000 });

    // The binary market, titled from its template and its description.
    const btc = page.getByTestId("market-o1");
    await expect(btc).toContainText("Will BTC be above 120,000");
    await expect(btc).toContainText("62%");

    // The question, with its three answers ranked.
    const title = page.getByTestId("market-q3");
    await expect(title).toContainText("Premier League Title winner");
    await expect(title).toContainText("Arsenal");
    await expect(title).toContainText("45%");
    await expect(title).toContainText("3 options");

    // Nothing on the screen says where the trade actually goes.
    const text = (await page.locator("body").innerText()).toLowerCase();
    expect(text).not.toContain("hyperliquid");
  });

  test("categories filter, and search reaches across them", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("events-list")).toBeVisible({ timeout: 45_000 });

    await page.getByTestId("events-cat-Crypto").click();
    await expect(page.getByTestId("market-o1")).toBeVisible();
    await expect(page.getByTestId("market-q3")).toHaveCount(0);

    // Still on Crypto, but searching a football team finds it anyway: a
    // search that silently obeys the tab reads as a broken search.
    await page.getByTestId("events-search").fill("arsenal");
    await expect(page.getByTestId("market-q3")).toBeVisible();
  });

  test("a market page shows the chance, a chart, and both sides priced", async ({ page }) => {
    await open(page, "/app/events/o1");
    await expect(page.getByTestId("choice-1")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("event-chart")).toBeVisible();
    // Side names from the venue beat "Yes"/"No" where they exist, and the
    // two sides have to be named the same way as each other.
    await expect(page.getByTestId("buy-yes-1")).toContainText("Above");
    await expect(page.getByTestId("buy-yes-1")).toContainText("62c");
    await expect(page.getByTestId("buy-no-1")).toContainText("Below");
    await expect(page.getByTestId("buy-no-1")).toContainText("38c");
  });

  test("trying to trade without an account goes to the account screen and back", async ({ page }) => {
    await open(page, "/app/events/o1");
    await page.getByTestId("buy-yes-1").click();
    await expect(page).toHaveURL(/\/app\/events\/account\?.*next=/, { timeout: 45_000 });
    await expect(page.getByTestId("account-add-cash")).toBeVisible();
    // No ticket was opened behind it.
    await expect(page.getByTestId("trade-sheet")).toHaveCount(0);
  });

  test("the ticket prices a spend in shares and payout, and refuses a trivial one", async ({ page }) => {
    await open(page, "/app/events", { cash: 100 });
    await restore(page);
    await page.goto("/app/events/o1?hl=1");
    await page.getByTestId("buy-yes-1").click();

    const sheet = page.getByTestId("trade-sheet");
    await expect(sheet).toBeVisible({ timeout: 45_000 });
    // $10 at 62c: 16 whole shares, which pay $16 if it happens.
    await expect(sheet).toContainText("16");
    await expect(page.getByTestId("trade-confirm")).toBeEnabled();

    // Under a share's worth is not a trade, and the button says so by
    // being off rather than by failing at the venue.
    await page.getByTestId("trade-spend").fill("0.2");
    await expect(page.getByTestId("trade-problem")).toContainText("Too small");
    await expect(page.getByTestId("trade-confirm")).toBeDisabled();

    // More than the balance is caught here too, not at the venue.
    await page.getByTestId("trade-spend").fill("5000");
    await expect(page.getByTestId("trade-problem")).toContainText("to spend");
    await expect(page.getByTestId("trade-confirm")).toBeDisabled();
  });

  test("a held position shows a sell side and its live value", async ({ page }) => {
    // 20 shares of outcome 1 yes, bought for $10, now marked at 62c.
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]] });
    await restore(page);
    await page.goto("/app/events/o1?hl=1");
    await expect(page.getByTestId("market-position")).toContainText("$12.40", { timeout: 45_000 });
    await expect(page.getByTestId("market-position")).toContainText("+$2.40");

    await page.getByTestId("buy-yes-1").click();
    await page.getByTestId("trade-mode-sell").click();
    // Best bid is 60c, so twenty shares are worth about $12.
    await expect(page.getByTestId("trade-sheet")).toContainText("$12.00");
  });

  test("the recovery phrase needs every consent, then a hold, to appear", async ({ page }) => {
    await open(page, "/app/events", { cash: 0 });
    await restore(page);

    const card = page.getByTestId("phrase-card");
    await expect(page.getByTestId("phrase-reveal")).toBeDisabled();
    await card.getByTestId("phrase-consent-0").check();
    await card.getByTestId("phrase-consent-1").check();
    // Two of three is still off: each one is a separate thing to understand.
    await expect(page.getByTestId("phrase-reveal")).toBeDisabled();
    await card.getByTestId("phrase-consent-2").check();
    await expect(page.getByTestId("phrase-reveal")).toBeEnabled();

    await page.getByTestId("phrase-reveal").click();
    const grid = page.getByTestId("phrase-grid");
    await expect(grid).toBeVisible({ timeout: 45_000 });
    // Present in the DOM but blurred and hidden from assistive tech.
    await expect(grid).toHaveAttribute("data-revealed", "false");
    await expect(grid).toHaveAttribute("aria-hidden", "true");

    // A tap is not a hold.
    await page.getByTestId("phrase-hold").click();
    await expect(grid).toHaveAttribute("data-revealed", "false");

    // Holding past the threshold reveals the words we restored from.
    const hold = page.getByTestId("phrase-hold");
    const box = (await hold.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(800);
    await page.mouse.up();
    await expect(grid).toHaveAttribute("data-revealed", "true");
    await expect(grid).toContainText("sausage");
  });

  test("a phrase that fails its checksum is refused before anything is sealed", async ({ page }) => {
    await open(page, "/app/events/account");
    await expect(page.getByTestId("restore-open")).toBeVisible({ timeout: 45_000 });
    await page.getByTestId("restore-open").click();

    // Twelve real words in the wrong order: BIP-39's checksum catches it,
    // which is the only thing standing between a typo and an empty account.
    await page.getByTestId("restore-input").fill(
      "legal winner thank year wave sausage worth useful legal winner yellow thank",
    );
    await expect(page.getByTestId("restore-count")).toContainText("do not check out");
    await expect(page.getByTestId("restore-submit")).toBeDisabled();

    await page.getByTestId("restore-input").fill(PHRASE);
    await expect(page.getByTestId("restore-count")).toContainText("checks out");
    await expect(page.getByTestId("restore-submit")).toBeEnabled();
  });

  test("the tab appears once unlocked", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await expect(page.getByTestId("tab-events")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("tab-events")).toContainText("Markets");
  });
});
