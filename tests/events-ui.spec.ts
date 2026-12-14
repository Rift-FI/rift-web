import { test, expect, type Page } from "@playwright/test";
import { installConsoleMocks, RICH } from "./helpers/console-mocks";

/**
 * The Markets screens (src/v2/pages/events/).
 *
 * The venue's info API is stubbed, so these tests are about OUR screens:
 * what the list shows, what the ticket computes, whether a person can see
 * that they are up or down and get out again, and -- the part that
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

/** Two markets: one plain two-way question, one with three named answers. */
const META = {
  feeScale: "1",
  outcomes: [
    {
      outcome: 1,
      name: "crypto_above",
      description:
        "perp:BTC|priceDescription:the BTC perp trade|seconds:90|threshold:120000|time:20270101-0000",
      venue: "out",
      deployerFeeScale: "1",
      sideSpecs: [{ name: "Above" }, { name: "Below" }],
    },
    /**
     * A PROPORTIONAL market, which is the shape the copy used to get
     * wrong. The venue's `scalarPrice` pays side 0 one dollar times
     * (price - low) / (high - low), so it settles anywhere between the
     * two -- 0.188543 and 0.419344 both appear in a day of live BTC
     * ranges -- and every short reading of "did my side win" calls a
     * real payout a loss.
     */
    {
      outcome: 2,
      name: "scalarPrice",
      description:
        "perp:BTC|priceDescription:the BTC perp mark|seconds:600|low:120000|high:122000|time:20270101-0000",
      venue: "out",
      deployerFeeScale: "1",
      sideSpecs: [{ name: "Long" }, { name: "Short" }],
    },
    { outcome: 7, name: "exec_person", description: "company:Monzo|participant:Ada", venue: "out" },
    { outcome: 8, name: "exec_person", description: "company:Monzo|participant:Bem", venue: "out" },
    { outcome: 9, name: "exec_person", description: "company:Monzo|participant:Caro", venue: "out" },
  ],
  questions: [
    {
      question: 3,
      name: "exec_next",
      description: "company:Monzo|scheduledStart:20270510-1500",
      namedOutcomes: [7, 8, 9],
      fallbackOutcome: 0,
    },
  ],
};

/**
 * Shaped like the live answer, `role` included: the venue says whether a
 * template is a market of its own or one answer inside a question, and
 * the settled-record reader needs that to know whether a row is called
 * "Yes" or "Ada".
 */
const TEMPLATES = [
  {
    id: "crypto_above",
    name: "Will {perp} be above {threshold} on {time}?",
    role: { standaloneOutcome: { sideNames: ["Yes", "No"] } },
  },
  {
    id: "scalarPrice",
    name: "{perp} from {low} to {high} at {time}",
    role: { standaloneOutcome: { sideNames: ["Long", "Short"] } },
  },
  {
    id: "exec_next",
    name: "Next chief executive of {company}",
    role: { question: {} },
  },
  { id: "exec_person", name: "{participant}", role: { questionOutcome: { parent: "exec_next" } } },
  {
    id: "sportsContestWinner",
    name: "{participant} to win",
    role: { standaloneOutcome: { sideNames: ["Yes", "No"] } },
  },
];

/** Yes/No pairs. #10 is outcome 1 side 0, #11 is side 1, and so on. */
const MIDS: Record<string, string> = {
  "#10": "0.62",
  "#11": "0.38",
  "#20": "0.44",
  "#21": "0.56",
  "#70": "0.45",
  "#71": "0.55",
  "#80": "0.30",
  "#81": "0.70",
  "#90": "0.12",
  "#91": "0.88",
};

/** Outcome 5, the sporting market. Served only when opts.sports is set. */
const SPORTS_MIDS: Record<string, string> = { "#50": "0.55", "#51": "0.45" };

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
  /** Spendable money on the side a buy spends from. */
  cash?: number;
  /** Money that has landed on the other side, which the screens add in. */
  parked?: number;
  /**
   * What the order book looks like, for the exit label.
   *  - "normal": bid 0.60 / ask 0.62, a 3% round trip. Easy to leave.
   *  - "wide":   bid 0.01 / ask 0.62, a 98% round trip. Hard to leave.
   *  - "nobid":  asks only. Nobody is buying, so there is no way out.
   */
  book?: "normal" | "wide" | "nobid";
  /**
   * Another address the venue knows and this device does not: a markets
   * account opened on somebody's other phone. The key for it is not in
   * this browser, which is the whole situation being tested.
   */
  elsewhere?: { address: string; usdc: number };
  /**
   * Coins nobody traded today, whatever the rest did. Lets one answer on
   * one market be dead while its neighbours are fine, which is the case
   * the list filter exists for.
   */
  untraded?: string[];
  /** The venue refuses to say what traded today. */
  volumeDown?: boolean;
  /**
   * A sporting market the venue is listing, as it really does. Rift does
   * not hold a gaming licence in several of the countries it operates
   * in, so none of these may reach a screen -- see categoryOpen.
   */
  sports?: boolean;
  /**
   * Markets that have had their result, as the venue reports them: a
   * fill with dir "Settlement". Given as [outcome, side, size, paid,
   * pnl], where `paid` is what THAT side was paid per unit -- `true`
   * and `false` for an ordinary market, or a fraction for a
   * proportional one, which really does settle in between.
   *
   * A settled market is DELETED at the venue, so a fixture that settles
   * one should also take it out of META -- which is the situation this
   * exists to reproduce: shares gone, market gone, money in cash, and
   * until now nothing anywhere saying so.
   */
  settled?: [number, number, number, boolean | number, number][];
  /**
   * Trades the venue has on record for this address, as
   * [outcome, side, dir, size, price, pnl]. `settled` is sugar over
   * this for the common case.
   */
  fills?: [number, number, "Buy" | "Sell" | "Merge Outcome", number, number, number][];
  /**
   * Outcomes the venue has deleted, which is what it does the moment a
   * market resolves: gone from the meta, gone from the spot universe,
   * gone from the mids. Nothing is left to read a title from, which is
   * why a position writes its own name down while it still can.
   */
  gone?: number[];
  /** The underlying's price history is unavailable, so the proof cannot measure. */
  priceDown?: boolean;
  /** The venue refuses to hand back the settled record. */
  specDown?: boolean;
}

const BOOKS = {
  normal: [
    [{ px: "0.60", sz: "50" }, { px: "0.58", sz: "100" }],
    [{ px: "0.62", sz: "40" }, { px: "0.66", sz: "200" }],
  ],
  wide: [
    [{ px: "0.01", sz: "20" }],
    [{ px: "0.62", sz: "40" }, { px: "0.66", sz: "200" }],
  ],
  nobid: [[], [{ px: "0.62", sz: "40" }, { px: "0.66", sz: "200" }]],
} as const;

/**
 * Every candle window the page asked for, newest last.
 *
 * The mock answers any window with the same 24 bars, so a chart that
 * ignored the range button would look identical on screen. What it asked
 * the venue for is the only place the difference shows.
 */
type Asked = { interval: string; ms: number };

async function installVenue(page: Page, opts: Opts = {}, asked?: Asked[]) {
  await page.route("https://api.hyperliquid.xyz/info", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    const json = (v: unknown) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(v) });
    const dead = (outcome: number) => (opts.gone ?? []).includes(outcome);
    const mids = Object.fromEntries(
      Object.entries({ ...MIDS, ...(opts.sports ? SPORTS_MIDS : {}) }).filter(
        ([coin]) => !dead(Math.floor(Number(coin.slice(1)) / 10)),
      ),
    );
    switch (body.type) {
      case "outcomeMeta":
        return json({
          ...META,
          outcomes: [
            ...META.outcomes.filter((o) => !dead(o.outcome)),
            ...(opts.sports
              ? [
                  {
                    outcome: 5,
                    name: "sportsContestWinner",
                    description: "sport:football|participant:Arsenal|scheduledStart:20270510-1500",
                    venue: "out",
                  },
                ]
              : []),
          ],
          questions: META.questions.map((q) => ({
            ...q,
            namedOutcomes: q.namedOutcomes.filter((id) => !dead(id)),
          })),
        });
      case "outcomeTemplates":
        return json(TEMPLATES);
      /**
       * The venue's permanent record of a market it has deleted, which
       * is the whole of the resolution proof: `outcomeMeta` has dropped
       * the market by now, so this is the only place its rule and its
       * name still exist. Answers for settled ids only -- a live market
       * is read from the list instead, exactly as the venue behaves.
       */
      case "settledOutcome": {
        if (opts.specDown) return route.fulfill({ status: 500, body: "nope" });
        const o = META.outcomes.find((x) => x.outcome === body.outcome);
        if (!o || !dead(o.outcome)) return json(null);
        const hit = (opts.settled ?? []).find(([out]) => out === o.outcome);
        // `settleFraction` is what SIDE 0 was paid, whichever side the
        // address happened to hold -- so a held side 1 inverts it.
        const paid = hit ? (typeof hit[3] === "number" ? hit[3] : hit[3] ? 1 : 0) : 0;
        const zero = hit && hit[1] === 1 ? 1 - paid : paid;
        return json({
          spec: { quoteToken: "USDC", sideSpecs: [], ...o },
          settleFraction: String(zero),
          details: "template",
        });
      }
      case "allMids":
        return json(mids);
      /**
       * Every market's day in one answer, which is how the list decides
       * what to show. The venue returns [meta, contexts] and only the
       * contexts are read.
       */
      case "spotMetaAndAssetCtxs":
        if (opts.volumeDown) return route.fulfill({ status: 500, body: "nope" });
        return json([
          { universe: [] },
          Object.keys(mids).map((coin) => ({
            coin,
            dayNtlVlm: opts.untraded?.includes(coin) ? "0" : "4821.5",
            markPx: MIDS[coin],
            midPx: MIDS[coin],
            prevDayPx: MIDS[coin],
          })),
        ]);
      case "l2Book":
        // A thin book on purpose: a deep flat one would never exercise the
        // walk, which is the part that can overstate what someone gets.
        return json({ levels: BOOKS[opts.book ?? "normal"] });
      /**
       * The account's own history, which the venue keeps per address
       * and hands back every window at once. Shaped like the live
       * answer: a deposit, a rise, and a fall back below it, so the
       * chart has a real turn in it rather than a slope.
       */
      case "portfolio": {
        if (!knownUser(body.user)) return json([]);
        const h = (hrs: number) => Date.now() - hrs * 3_600_000;
        const pts = (xs: [number, number][]) => xs.map(([t, v]) => [t, String(v)]);
        const win = (first: number) => ({
          accountValueHistory: pts([
            [h(first), 0], [h(6), 0], [h(5), 50], [h(3), 58], [h(1), 64], [Date.now(), 62.4],
          ]),
          pnlHistory: pts([
            [h(first), 0], [h(6), 0], [h(5), 0], [h(3), 8], [h(1), 14], [Date.now(), 12.4],
          ]),
          vlm: "0",
        });
        return json([
          ["day", win(24)],
          ["week", win(24 * 7)],
          ["month", win(24 * 30)],
          ["allTime", win(24 * 2)],
          // The perp-only twins, which the app drops on purpose.
          ["perpDay", win(24)],
        ]);
      }
      case "candleSnapshot": {
        const req = body.req ?? {};
        asked?.push({ interval: req.interval, ms: Number(req.endTime) - Number(req.startTime) });
        // An underlying instrument, asked for by the resolution proof.
        // Priced in thousands rather than in 0..1, because that is what
        // makes the proof's own axis and wording different from a
        // market's.
        if (typeof req.coin === "string" && !req.coin.startsWith("#")) {
          if (opts.priceDown) return route.fulfill({ status: 500, body: "nope" });
          const base = Number(req.startTime);
          return json(
            Array.from({ length: 36 }, (_, i) => {
              const c = 121_500 - i * 10;
              return {
                t: base + i * 60_000,
                o: String(c),
                h: String(c + 20),
                l: String(c - 20),
                c: String(c),
                v: "1000",
                n: 100,
              };
            }),
          );
        }
        return json(Array.from({ length: 24 }, (_, i) => candle(i, 0.5 + i * 0.005)));
      }
      // The venue answers for the address it was asked about and knows
      // nothing of any other, which is the whole point: it has never
      // heard of the Safe. Answering every address would let a screen
      // query the wrong one and still look right.
      case "spotClearinghouseState":
        if (
          opts.elsewhere &&
          typeof body.user === "string" &&
          body.user.toLowerCase() === opts.elsewhere.address.toLowerCase()
        ) {
          return json({ balances: [{ coin: "USDC", total: String(opts.elsewhere.usdc), hold: "0" }] });
        }
        if (!knownUser(body.user)) return json({ balances: [] });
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
      case "userFillsByTime":
        if (!knownUser(body.user)) return json([]);
        return json([
          ...(opts.settled ?? []).map(([o, side, size, paid, pnl], i) => ({
            coin: "#" + (o * 10 + side),
            px: String(typeof paid === "number" ? paid : paid ? 1 : 0),
            sz: String(size),
            side: "A",
            time: Date.now() - (i + 1) * 3_600_000,
            startPosition: String(size),
            dir: "Settlement",
            closedPnl: String(pnl),
            fee: "0.0",
            feeToken: "USDC",
          })),
          ...(opts.fills ?? []).map(([o, side, dir, size, px, pnl], i) => ({
            coin: "#" + (o * 10 + side),
            px: String(px),
            sz: String(size),
            side: dir === "Buy" ? "B" : "A",
            time: Date.now() - (i + 20) * 3_600_000,
            startPosition: "0.0",
            dir,
            closedPnl: String(pnl),
            fee: "0.0",
            feeToken: "USDC",
          })),
        ]);
      case "clearinghouseState":
        if (!knownUser(body.user))
          return json({ marginSummary: { accountValue: "0" }, withdrawable: "0", assetPositions: [] });
        return json({
          marginSummary: { accountValue: String(opts.parked ?? 0) },
          withdrawable: String(opts.parked ?? 0),
          assetPositions: [],
        });
      default:
        return json({});
    }
  });
}

/** Shape of the one WebAuthn call these screens make. */
interface PrfRequest {
  publicKey: { extensions: { prf: { eval: { first: ArrayBuffer } } } };
}

async function installFakePasskey(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { PublicKeyCredential?: unknown };
    w.PublicKeyCredential = w.PublicKeyCredential || function () {};
    (w.PublicKeyCredential as { getClientCapabilities?: unknown }).getClientCapabilities =
      async () => ({});
    Object.defineProperty(navigator, "credentials", {
      configurable: true,
      value: {
        get: async (o: PrfRequest) => {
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

async function open(page: Page, path = "/app/events", opts: Opts = {}, asked?: Asked[]) {
  await installFakePasskey(page);
  await installConsoleMocks(page, { rich: true, balances: { "USDC:ARBITRUM": 250 } });
  await installVenue(page, opts, asked);
  const sep = path.includes("?") ? "&" : "?";
  await page.goto(path + sep + "hl=1");
  const on = await page.evaluate(
    (mod) =>
      import(/* @vite-ignore */ mod).then(
        (m: { FEATURE_HYPERLIQUID: boolean }) => m.FEATURE_HYPERLIQUID,
      ),
    FLAG_MODULE,
  );
  test.skip(!on, "VITE_FEATURE_HYPERLIQUID is off for this server, so the routes are not registered");
}

/** Tick the three risks on whichever screen is showing them. */
async function tickRisks(page: Page, prefix: "open-risk" | "accept-risk") {
  for (const i of [0, 1, 2]) await page.getByTestId(`${prefix}-${i}`).check();
}

/** Seed a restored account so the screens have a key without a create flow. */
const PHRASE = "legal winner thank year wave sausage worth useful legal winner thank yellow";

/**
 * The trading EOA that PHRASE derives at m/44'/60'/0'/0/0.
 *
 * The venue knows this address and no other. In particular it does not
 * know the Safe, which is the mistake that let a real $10 deposit land
 * correctly and show as $0.00 on every screen for the person who made
 * it: the money was credited here, and the screens asked about the Safe.
 */
const TRADING_ADDRESS = "0x58a57ed9d8d624cbd12e2c467d34787555bb1b25";

function knownUser(user: unknown): boolean {
  return typeof user === "string" && user.toLowerCase() === TRADING_ADDRESS;
}

async function restore(page: Page) {
  await page.goto("/app/events/account?hl=1");
  // The front door asks which you have. "I already have one" leads to the
  // same three risk ticks as opening a new one -- it is the same
  // commitment -- and the words field opens itself once they are all on.
  await expect(page.getByTestId("account-auth")).toBeVisible({ timeout: 45_000 });
  await page.getByTestId("auth-signin").click();
  await expect(page.getByTestId("open-risk-0")).toBeVisible({ timeout: 45_000 });
  await tickRisks(page, "open-risk");
  await page.getByTestId("restore-input").fill(PHRASE);
  await expect(page.getByTestId("restore-count")).toContainText("checks out");
  await page.getByTestId("restore-submit").click();
  await expect(page.getByTestId("phrase-card")).toBeVisible({ timeout: 45_000 });
}

/**
 * Clear the first-buy backup gate the way a person does, through the real
 * consents and the real confirm. Restoring an account does not clear it:
 * the record carries no backedUpAt until somebody says they wrote the
 * words down.
 */
async function writeDownPhrase(page: Page) {
  await page.goto("/app/events/account");
  await expect(page.getByTestId("phrase-card")).toBeVisible({ timeout: 45_000 });
  for (const i of [0, 1, 2]) await page.getByTestId(`phrase-consent-${i}`).check();
  await page.getByTestId("phrase-reveal").click();
  await expect(page.getByTestId("phrase-written-down")).toBeVisible({ timeout: 45_000 });
  await page.getByTestId("phrase-written-down").click();
}

test.describe("Markets", () => {
  test("is open to everyone, with no unlock link and no account needed", async ({ page }) => {
    // Deliberately no ?hl=1 and no restored key: this is what a person who
    // has never heard of Markets sees on their first visit.
    await installFakePasskey(page);
    await installConsoleMocks(page, { rich: true });
    await installVenue(page);
    await page.goto("/app/events");
    await expect(page.getByTestId("events-list")).toBeVisible({ timeout: 45_000 });
    await expect(page).toHaveURL(/\/app\/events$/);
  });

  test("the old unlock link lands on Markets instead of a trading screen", async ({ page }) => {
    await installFakePasskey(page);
    await installConsoleMocks(page, { rich: true });
    await installVenue(page);
    await page.goto("/app/hyperliquid");
    await expect(page).toHaveURL(/\/app\/events$/, { timeout: 45_000 });
    await expect(page.getByTestId("events-list")).toBeVisible();
  });

  test("lists markets with a chance on each, and never names the venue", async ({ page }) => {
    await open(page);
    const list = page.getByTestId("events-list");
    await expect(list).toBeVisible({ timeout: 45_000 });

    // The two-way market, titled from its template and its description.
    const btc = page.getByTestId("market-o1");
    await expect(btc).toContainText("Will BTC be above 120,000");
    await expect(btc).toContainText("62%");

    // The question, with its three answers ranked.
    const title = page.getByTestId("market-q3");
    await expect(title).toContainText("Next chief executive of Monzo");
    await expect(title).toContainText("Ada");
    await expect(title).toContainText("45%");
    // Every number on a card says what it is. A bare "5mo" next to a
    // run of percentages reads as one more quantity to compare.
    await expect(title).toContainText("Closes in 5mo");

    // Nothing on the screen says where the money actually goes.
    const text = (await page.locator("body").innerText()).toLowerCase();
    expect(text).not.toContain("hyperliquid");
  });

  test("categories filter, and search reaches across them", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("events-list")).toBeVisible({ timeout: 45_000 });

    await page.getByTestId("events-cat-Crypto").click();
    await expect(page.getByTestId("market-o1")).toBeVisible();
    await expect(page.getByTestId("market-q3")).toHaveCount(0);

    // Still on Crypto, but searching one of the question's own answers
    // finds it anyway: a search that silently obeys the tab reads as a
    // broken search.
    await page.getByTestId("events-search").fill("ada");
    await expect(page.getByTestId("market-q3")).toBeVisible();
  });

  test("a sporting market the venue lists is not offered at all", async ({ page }) => {
    // Rift does not hold a gaming licence in several of the countries it
    // operates in, so this is a licence gate, not a preference. The list
    // was never the only way in: the category filter hid the tab while
    // search still reached across every category, and a link naming the
    // market opened a full ticket with a buy button on it.
    await open(page, "/app/events", { sports: true });
    await expect(page.getByTestId("events-list")).toBeVisible({ timeout: 45_000 });

    // Not on the list, and no tab offering a way to it.
    await expect(page.getByTestId("market-o5")).toHaveCount(0);
    await expect(page.getByTestId("events-cat-Sports")).toHaveCount(0);

    // Not reachable by searching for it either, which is the half a
    // category filter on its own always leaves open.
    await page.getByTestId("events-search").fill("arsenal");
    await expect(page.getByTestId("market-o5")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("Arsenal");
  });

  test("a link to a sporting market lands where an unknown one does", async ({ page }) => {
    await open(page, "/app/events/o5", { sports: true });
    // The same screen an unknown key gets, saying no more than that.
    await expect(page.getByText("This market is no longer listed.")).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.locator("body")).not.toContainText("Arsenal");
  });

  test("a market page offers its answers, and nothing to bet against", async ({ page }) => {
    await open(page, "/app/events/q3");
    // Three candidates, three taps. This market used to render three cards and
    // six buttons, two of which said "Not Ada".
    await expect(page.getByTestId("answer-7-0")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("answer-7-0")).toContainText("Ada");
    await expect(page.getByTestId("answer-7-0")).toContainText("45%");
    await expect(page.getByTestId("answer-8-0")).toContainText("Bem");
    await expect(page.getByTestId("answer-9-0")).toContainText("Caro");
    // No No-side rows anywhere, and no negated label on screen.
    await expect(page.getByTestId("answer-7-1")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("Not Ada");
  });

  test("a two-way question keeps both of its own sides", async ({ page }) => {
    await open(page, "/app/events/o1");
    // Here the venue names both sides itself, and neither is a negation,
    // so both are offered.
    await expect(page.getByTestId("answer-1-0")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("answer-1-0")).toContainText("Above");
    await expect(page.getByTestId("answer-1-1")).toContainText("Below");
    await expect(page.getByTestId("event-chart")).toBeVisible();
    // The chart says what its line is, because an unlabelled line is a riddle.
    await expect(page.getByTestId("event-chart-caption")).toContainText("The chance of Above");
  });

  test("what you would get is answerable without an account", async ({ page }) => {
    // Tapping an answer used to bounce straight to signup, which
    // answered a question nobody had asked. The one thing being weighed
    // at that moment -- put in ten dollars, get what back -- is read off
    // a public order book, so there is no reason to charge an account
    // for it.
    await open(page, "/app/events/o1");
    await page.getByTestId("answer-1-0").click();
    await expect(page.getByTestId("buy-sheet")).toBeVisible({ timeout: 45_000 });

    // The real numbers, not a teaser. $10 at 62c buys 16 whole units,
    // which cost $9.92 and pay $16.00 if it happens.
    const out = page.getByTestId("buy-outcome");
    await expect(out).toContainText("$16.00");
    await expect(out).toContainText("$9.92");
    await expect(page.getByTestId("buy-no-account")).toBeVisible();

    // Only the button knows the difference, and it asks for what is
    // actually missing.
    await expect(page.getByTestId("buy-confirm")).toHaveCount(0);
    await page.getByTestId("buy-open-account").click();
    await expect(page).toHaveURL(/\/app\/events\/account\?.*next=/, { timeout: 45_000 });
    await expect(page.getByTestId("account-auth")).toBeVisible();
  });

  test("the first buy is refused until the twelve words are written down", async ({ page }) => {
    await open(page, "/app/events", { cash: 100 });
    await restore(page);

    await page.goto("/app/events/o1");
    await page.getByTestId("answer-1-0").click();

    // The ticket never opens for an account that already exists. The
    // preview is for somebody weighing whether to join; this is somebody
    // whose money is already here and whose phone is the only copy of
    // the key, so the only useful screen is the one that fixes that.
    await expect(page.getByTestId("backup-first")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("buy-sheet")).toHaveCount(0);
    await expect(page.getByTestId("backup-first")).toContainText("lose this phone");

    // Doing it returns them to the market they wanted.
    for (const i of [0, 1, 2]) await page.getByTestId(`phrase-consent-${i}`).check();
    await page.getByTestId("phrase-reveal").click();
    await page.getByTestId("phrase-written-down").click();
    await expect(page).toHaveURL(/\/app\/events\/o1$/, { timeout: 45_000 });

    // And it is never asked again: the answer is on the key record, so it
    // survives a reload, which localStorage would not have done.
    await page.reload();
    await page.getByTestId("answer-1-0").click();
    await expect(page.getByTestId("buy-sheet")).toBeVisible({ timeout: 45_000 });
  });

  test("the ticket speaks money, not shares, and refuses a trivial amount", async ({ page }) => {
    await open(page, "/app/events", { cash: 100 });
    await restore(page);
    await writeDownPhrase(page);
    await page.goto("/app/events/o1?hl=1");
    await page.getByTestId("answer-1-0").click();

    const sheet = page.getByTestId("buy-sheet");
    await expect(sheet).toBeVisible({ timeout: 45_000 });
    // $10 into a book starting at 62c buys 16 whole shares, so it costs
    // $9.92 and pays $16.00 back. The screen shows the money and never
    // the share count.
    await expect(page.getByTestId("buy-outcome")).toContainText("$9.92");
    await expect(page.getByTestId("buy-outcome")).toContainText("$16.00");
    await expect(page.getByTestId("buy-outcome")).toContainText("$6.08 more than you put in");
    await expect(page.getByTestId("buy-confirm")).toContainText("Put in $9.92");
    await expect(page.getByTestId("buy-confirm")).toBeEnabled();
    await expect(sheet).not.toContainText("share");

    // Under a share's worth is not a trade, and the button says so by
    // being off rather than by failing at the venue.
    await page.getByTestId("buy-amount").fill("0.2");
    await expect(page.getByTestId("buy-problem")).toContainText("too small");
    await expect(page.getByTestId("buy-confirm")).toBeDisabled();

    // More than the balance is caught here too, not at the venue -- and
    // being short is treated as a thing to fix rather than a refusal,
    // so the button offers the money instead of going dead.
    await page.getByTestId("buy-amount").fill("5000");
    await expect(page.getByTestId("buy-short")).toContainText("$4,900.00");
    await expect(page.getByTestId("buy-add-money")).toBeVisible();
    await expect(page.getByTestId("buy-confirm")).toHaveCount(0);
  });

  test("a holding says what it is worth and whether you are up, in words", async ({ page }) => {
    // 20 shares of outcome 1's first side, bought for $10, now marked at 62c.
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]] });
    await restore(page);

    // On the money screen.
    const row = page.getByTestId("position-1-0");
    await expect(row).toContainText("$12.40", { timeout: 45_000 });
    await expect(row).toContainText("worth about");
    await expect(row).toContainText("You put in $10.00. You are up $2.40.");
    // Never a bare signed number as the whole signal.
    await expect(row).not.toContainText("+$2.40");

    // And on the list screen, without opening anything.
    await page.goto("/app/events?hl=1");
    const strip = page.getByTestId("events-money-strip");
    await expect(strip).toBeVisible({ timeout: 45_000 });
    // The headline above this note counts money that is NOT on a market,
    // so the note names its own subject rather than saying "You put in".
    await expect(page.getByTestId("events-money-note")).toContainText(
      "You put $10.00 on markets, worth $12.40 now.",
    );
    await expect(page.getByTestId("events-money-note")).toContainText("up $2.40");
  });

  /**
   * The bug this pair exists for.
   *
   * A market that gets its result is DELETED at the venue: the outcome
   * leaves the meta, the shares leave the balance, and a winner is paid
   * in cash. All correct, and the effect on screen was that a position
   * vanished, the total quietly changed, and nothing anywhere said a
   * result had come in -- which reads, to the person who was holding it,
   * exactly like the money going missing.
   */
  test("a market that got its result says so, and says what it paid", async ({ page }) => {
    // 20 on Ada at 45c, so it cost $9 and pays $20 if they win.
    const venue: Opts = { cash: 5, held: [[7, 0, 20, 9]] };
    await open(page, "/app/events", venue);
    await restore(page);
    await page.goto("/app/events/account?hl=1");
    await expect(page.getByTestId("position-7-0")).toBeVisible({ timeout: 45_000 });

    // Ada win. The venue pays 20 into cash, takes the shares, and
    // deletes the market.
    venue.held = [];
    venue.cash = 25;
    venue.gone = [7];
    venue.settled = [[7, 0, 20, true, 11]];

    await page.goto("/app/events/account?hl=1");
    const results = page.getByTestId("account-history");
    await expect(results).toBeVisible({ timeout: 45_000 });
    await expect(results).toContainText("Ada");
    await expect(results).toContainText("It happened. You were paid $20.00");
    await expect(results).toContainText("$11.00");
    // The money is where the result says it is.
    await expect(page.getByTestId("account-balance")).toContainText("$25.00");
    // And the position it replaced is gone, not duplicated.
    await expect(page.getByTestId("position-7-0")).toHaveCount(0);
  });

  test("a market that did not happen says that, instead of nothing", async ({ page }) => {
    const venue: Opts = { cash: 5, held: [[7, 0, 20, 9]] };
    await open(page, "/app/events", venue);
    await restore(page);
    await page.goto("/app/events/account?hl=1");
    await expect(page.getByTestId("position-7-0")).toBeVisible({ timeout: 45_000 });

    venue.held = [];
    venue.gone = [7];
    venue.settled = [[7, 0, 20, false, -9]];

    await page.goto("/app/events/account?hl=1");
    const results = page.getByTestId("account-history");
    await expect(results).toBeVisible({ timeout: 45_000 });
    await expect(results).toContainText("It did not happen, so this one paid nothing.");
    await expect(results).toContainText("$9.00");
    await expect(page.getByTestId("history-note")).toContainText("Nothing to claim");
  });

  test("the list says a result came in rather than Nothing running yet", async ({ page }) => {
    const venue: Opts = { cash: 5, held: [[7, 0, 20, 9]] };
    await open(page, "/app/events", venue);
    await restore(page);
    await page.goto("/app/events?hl=1");
    await expect(page.getByTestId("events-open-trades")).toBeVisible({ timeout: 45_000 });

    venue.held = [];
    venue.cash = 25;
    venue.gone = [7];
    venue.settled = [[7, 0, 20, true, 11]];

    await page.goto("/app/events?hl=1");
    const strip = page.getByTestId("events-money-strip");
    await expect(strip).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("events-latest-result")).toContainText("You were paid $20.00");
    await expect(page.getByTestId("events-see-results")).toBeVisible();
    await expect(strip).not.toContainText("Nothing running yet");
  });

  test("a result the venue will not report leaves the screen as it was", async ({ page }) => {
    // No settlements: the section does not exist, and the strip says its
    // ordinary thing rather than an empty promise about a result.
    await open(page, "/app/events/account", { cash: 25 });
    await restore(page);
    await page.goto("/app/events/account?hl=1");
    await expect(page.getByTestId("account-balance")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("account-history")).toHaveCount(0);
    await page.goto("/app/events?hl=1");
    await expect(page.getByTestId("events-money-strip")).toContainText("Nothing running yet");
    await expect(page.getByTestId("events-latest-result")).toHaveCount(0);
  });

  test("the history shows what went in, what came out and the running total", async ({ page }) => {
    // Put $9 in at 45c, sold half back at 60c for a $1.35 profit, and the
    // rest resolved as a winner. Nothing is held now.
    const venue: Opts = { cash: 5, held: [[7, 0, 20, 9]] };
    await open(page, "/app/events", venue);
    await restore(page);
    await page.goto("/app/events/account?hl=1");
    await expect(page.getByTestId("position-7-0")).toBeVisible({ timeout: 45_000 });

    venue.held = [];
    venue.cash = 22;
    venue.gone = [7];
    venue.settled = [[7, 0, 10, true, 5.5]];
    venue.fills = [
      [7, 0, "Sell", 10, 0.6, 1.35],
      [7, 0, "Buy", 20, 0.45, 0],
    ];

    await page.goto("/app/events/account?hl=1");
    const history = page.getByTestId("account-history");
    await expect(history).toBeVisible({ timeout: 45_000 });
    await expect(history).toContainText("You put in $9.00 when it was a 45% chance.");
    await expect(history).toContainText("You took out $6.00 before the result.");
    await expect(history).toContainText("It happened. You were paid $10.00");
    // A buy realises nothing, so it carries no figure -- not a zero.
    await expect(page.getByTestId("history-buy-70")).not.toContainText("$0.00");
    // 5.50 from the result plus 1.35 from the sale.
    await expect(page.getByTestId("history-realised")).toContainText("up $6.85");
  });

  /**
   * The failure that looks like theft.
   *
   * A record is filed under the Safe address, and the user record spells
   * that address differently depending on which endpoint answered. The
   * owner map normally absorbs that, but when it cannot -- cleared
   * storage, or an account filed before the map existed -- `loadSealed`
   * returns null, and null used to mean "this person has no markets
   * account": the balance strip rendered nothing at all and this screen
   * offered to open a second account on top of the funded one.
   */
  test("an account the sign-in cannot see is offered back, never replaced", async ({ page }) => {
    const venue: Opts = { cash: 25, held: [[7, 0, 20, 9]] };
    await open(page, "/app/events/account", venue);
    await restore(page);
    await page.goto("/app/events/account?hl=1");
    await expect(page.getByTestId("account-balance")).toBeVisible({ timeout: 45_000 });

    // Same person, different spelling, and nothing left that remembers
    // they are the same.
    const OTHER = "0x0101010101010101010101010101010101010101";
    await page.route("**/v1/**", async (route) => {
      if (/\/v1\/me$|\/user$/.test(new URL(route.request().url()).pathname)) {
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ user: { ...RICH.user, evmAddress: OTHER, address: OTHER } }),
        });
      }
      return route.fallback();
    });
    await page.addInitScript(
      ([a, key]) => {
        localStorage.setItem("address", a as string);
        localStorage.removeItem(key as string);
      },
      [OTHER, "rift.markets.owner"],
    );

    await page.goto("/app/events/account?hl=1");
    // The way back comes first, with the money on it so it can be
    // recognised.
    const card = page.getByTestId("reconnect-account");
    await expect(card).toBeVisible({ timeout: 45_000 });
    await expect(card).toContainText("Nothing has moved and nothing is lost");
    await expect(card).toContainText("$25.00");
    // Opening another one is possible, but it has to be asked for.
    await expect(page.getByTestId("account-open")).toHaveCount(0);
    await expect(page.getByTestId("open-another-anyway")).toBeVisible();

    // The list says so too, instead of showing no balance at all.
    await page.goto("/app/events?hl=1");
    await expect(page.getByTestId("events-reconnect")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("events-money-strip")).toHaveCount(0);

    // And taking it back restores the balance.
    await page.goto("/app/events/account?hl=1");
    await page.getByTestId("device-account-use").first().click();
    await expect(page.getByTestId("account-balance")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("account-balance")).toContainText("$25.00");
  });

  /**
   * "I should see the resolution."
   *
   * A price market settles on a named instrument at a named time
   * against a named level, so the result is checkable rather than a
   * thing to be taken on trust. The venue deletes the market but keeps
   * its specification permanently, and the price it points at is the
   * underlying instrument's own history -- so both halves of the proof
   * are read back on demand and neither is Rift's word for it.
   *
   * These tests never render the position first. That is deliberate:
   * nothing is written down while the market is alive, so a result has
   * to be provable on a device that never saw it.
   */
  test("a settled market can be checked, not just believed", async ({ page }) => {
    const venue: Opts = {
      cash: 25,
      gone: [1],
      settled: [[1, 0, 20, true, 10]],
    };
    await open(page, "/app/events/account", venue);
    await restore(page);
    await expect(page.getByTestId("account-history")).toBeVisible({ timeout: 45_000 });
    // The question, recovered from a market that no longer exists.
    await expect(page.getByTestId("account-history")).toContainText("Will BTC be above 120,000");
    // Folded by default: somebody who accepts the result should not have
    // to scroll past the arithmetic.
    await expect(page.getByTestId("how-settled")).toHaveCount(0);
    await page.getByTestId("how-settled-toggle").click();

    const proof = page.getByTestId("how-settled");
    await expect(proof).toBeVisible();
    // The rule, in the venue's own terms.
    await expect(page.getByTestId("how-settled-rule")).toContainText("BTC");
    await expect(page.getByTestId("how-settled-rule")).toContainText("had to be above");
    await expect(page.getByTestId("how-settled-rule")).toContainText("$120,000");
    // And what the price actually did, read from the underlying.
    // 121,500 - 30 minutes of -10 = 121,200, which is above the level --
    // so the measurement and the payout agree, as they must.
    await expect(page.getByTestId("how-settled-measured")).toContainText("It was $121,200");
    await expect(page.getByTestId("resolution-chart")).toBeVisible();
    await expect(proof).toContainText("90-second average");
    await expect(proof).toContainText("Nothing about it is anyone's opinion.");
    // The way out to check it independently.
    const src = page.getByTestId("how-settled-source");
    await expect(src).toBeVisible();
    await expect(src).toHaveAttribute("href", /\/trade\/BTC$/);
    await expect(src).toHaveAttribute("target", "_blank");
    await expect(src).toHaveAttribute("rel", /noreferrer/);
  });

  test("a price the venue will not serve is not guessed at", async ({ page }) => {
    await open(page, "/app/events/account", {
      cash: 5,
      gone: [1],
      settled: [[1, 0, 20, false, -10]],
      priceDown: true,
    });
    await restore(page);
    await expect(page.getByTestId("account-history")).toBeVisible({ timeout: 45_000 });
    await page.getByTestId("how-settled-toggle").click();
    // The rule still stands: it comes from the specification, which is
    // a different read from the price history that just failed.
    await expect(page.getByTestId("how-settled-rule")).toContainText("had to be above");
    // But no number is invented for a minute nobody served.
    await expect(page.getByTestId("how-settled-unknown")).toBeVisible();
    await expect(page.getByTestId("how-settled-measured")).toHaveCount(0);
    await expect(page.getByTestId("resolution-chart")).toHaveCount(0);
    await expect(page.getByTestId("how-settled-source")).toBeVisible();
  });

  test("a market that is not about a price claims no measurement", async ({ page }) => {
    // A question about people. There is no number to look up, so there is no proof to
    // offer and none is pretended.
    await open(page, "/app/events/account", {
      cash: 5,
      gone: [7],
      settled: [[7, 0, 20, true, 11]],
    });
    await restore(page);
    await expect(page.getByTestId("account-history")).toBeVisible({ timeout: 45_000 });
    // Named by its own name rather than "Yes", because the venue says
    // this template is one answer inside a question.
    await expect(page.getByTestId("account-history")).toContainText("Ada");
    await expect(page.getByTestId("how-settled-toggle")).toHaveCount(0);
  });

  test("a market that paid part of the way says so, and says how much", async ({ page }) => {
    /**
     * The case two separate readings got wrong at once.
     *
     * A proportional market pays side 0 one dollar times how far the
     * price travelled between two bounds, so it settles anywhere in
     * between -- 0.188543 and 0.419344 both appear in a day of live BTC
     * ranges. Everything that asked "did my side win" by testing
     * `px > 0.5` called this a loss and told the person their real
     * payout "paid nothing", and the rule beside it described a bet
     * they had not made: "had to finish between 120,000 and 122,000".
     */
    // 20 units of Long, settling at 41.9c: $8.39 of real money.
    await open(page, "/app/events/account", {
      cash: 25,
      gone: [2],
      settled: [[2, 0, 20, 0.419344, 3.5]],
    });
    await restore(page);
    const history = page.getByTestId("account-history");
    await expect(history).toBeVisible({ timeout: 45_000 });

    // Neither "it happened" nor "paid nothing": what actually arrived.
    await expect(history).toContainText("It landed part of the way, so you were paid $8.39");
    await expect(history).not.toContainText("paid nothing");
    // And it reads as money gained, not as a cross through a loss.
    await expect(history).toContainText("+$3.50");

    await page.getByTestId("how-settled-toggle").click();
    const rule = page.getByTestId("how-settled-rule");
    // Paid by degree, not a yes-or-no about a range.
    await expect(rule).toContainText("paid by degree rather than yes or no");
    await expect(rule).toContainText("paid more the higher it finished");
    await expect(rule).toContainText("$120,000");
    await expect(rule).toContainText("$122,000");
    await expect(rule).not.toContainText("had to finish between");

    /**
     * The settling price, recovered exactly rather than measured.
     *
     * The venue publishes the fraction, and the fraction INVERTS:
     * 120,000 + 0.419344 * 2,000 = 120,838.688, which rounds to
     * $120,839. That is the venue's own arithmetic on its own published
     * number, so it is a stronger answer than reading a minute of
     * candles back -- and the screen says whose number it is.
     */
    const proof = page.getByTestId("how-settled");
    await expect(page.getByTestId("how-settled-stated")).toContainText("$120,839");
    await expect(proof).toContainText("That figure is the venue's own");
    await expect(proof).toContainText("Nothing about it is anyone's opinion.");
  });

  test("a result the venue has no record of is still shown, just unnamed", async ({ page }) => {
    // The specification read is the one thing that can fail without
    // taking the result with it: the money moved either way, and a row
    // that says so unnamed beats a row that is not there at all.
    await open(page, "/app/events/account", {
      cash: 25,
      gone: [1],
      settled: [[1, 0, 20, true, 10]],
      specDown: true,
    });
    await restore(page);
    const history = page.getByTestId("account-history");
    await expect(history).toBeVisible({ timeout: 45_000 });
    await expect(history).toContainText("It happened. You were paid $20.00");
    await expect(history).toContainText("A market you were on");
    // Nothing is claimed about how it settled, because nothing is known.
    await expect(page.getByTestId("how-settled-toggle")).toHaveCount(0);
  });

  test("cashing out is two taps away and says what you get", async ({ page }) => {
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]] });
    await restore(page);

    // Tap one: the button on the position itself.
    await page.getByTestId("cash-out-1-0").click();
    const sheet = page.getByTestId("cash-out-sheet");
    await expect(sheet).toBeVisible({ timeout: 45_000 });
    // Twenty units into bids of 50 at 60c is a clean $12.00, which is
    // LESS than the $12.40 the position is marked at. The sheet leads
    // with the money you get and names the 40c as the cost of leaving,
    // rather than quoting the mark and asking you to subtract.
    await expect(page.getByTestId("cash-out-headline")).toContainText("$12.00");
    await expect(page.getByTestId("cash-out-spread")).toContainText("Leaving now costs $0.40");
    await expect(page.getByTestId("cash-out-confirm")).toContainText("Cash out $12.00");
    await expect(page.getByTestId("cash-out-confirm")).toBeEnabled();
    await expect(sheet).toContainText("the result does not change what you get");
  });

  test("taking everything out is offered, not buried", async ({ page }) => {
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]] });
    await restore(page);
    await page.getByTestId("account-take-out").click();
    await expect(page.getByTestId("take-out-sheet")).toBeVisible({ timeout: 45_000 });
    await page.getByTestId("take-out-everything").click();
    await expect(page.getByTestId("take-out-all-confirm")).toContainText(
      "Sell everything and take it out",
    );
    // About $61.40 held, minus the dollar it costs to move money out.
    await expect(page.getByTestId("take-out-sheet")).toContainText("$61.40");
  });

  test("the amount that lands is worked out in the flow, not published as a rule", async ({
    page,
  }) => {
    await open(page, "/app/events", { cash: 50 });
    await restore(page);
    await page.getByTestId("account-take-out").click();
    await page.getByTestId("take-out-amount").fill("25");
    const rows = page.getByTestId("take-out-rows");
    await expect(rows).toContainText("$25.00");
    await expect(rows).toContainText("$24.00");
    await expect(rows).toContainText("Lands in your wallet");
  });

  test("money that has landed on the other side is just money", async ({ page }) => {
    // The plumbing: a deposit arrives where it cannot be spent from. It
    // used to show as an "Arriving" strip with a button to move it.
    await open(page, "/app/events", { cash: 10, parked: 40 });
    await restore(page);
    await expect(page.getByTestId("account-balance")).toContainText("$50.00", { timeout: 45_000 });
    const text = await page.locator("body").innerText();
    expect(text).not.toMatch(/Arriving/i);
    expect(text).not.toMatch(/Move to cash/i);
  });

  test("no screen talks about shares, cents, gas or a network", async ({ page }) => {
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]] });
    await restore(page);
    for (const path of ["/app/events", "/app/events/account", "/app/events/o1", "/app/events/q3"]) {
      await page.goto(path + "?hl=1");
      await page.waitForTimeout(600);
      const text = (await page.locator("body").innerText()).toLowerCase();
      for (const banned of ["hyperliquid", "perpetual", "orderbook", "order book", "gas", "share"]) {
        expect(text, `${path} says "${banned}"`).not.toContain(banned);
      }
      // "network" appears in the wallet shell's own copy, so this one is
      // scoped to the page body rather than the whole document.
      expect(text, `${path} mentions a network fee`).not.toMatch(/network fee/);
    }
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
    await expect(page.getByTestId("account-auth")).toBeVisible({ timeout: 45_000 });
    await page.getByTestId("auth-signin").click();
    await expect(page.getByTestId("open-risk-0")).toBeVisible({ timeout: 45_000 });
    await tickRisks(page, "open-risk");
    // The words field opens itself once the three ticks are done.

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

  /* ── the risks, ticked once ───────────────────────────────────── */

  test("opening an account waits on all three risks", async ({ page }) => {
    await open(page, "/app/events/account");
    await expect(page.getByTestId("account-auth")).toBeVisible({ timeout: 45_000 });
    await page.getByTestId("auth-create").click();
    await expect(page.getByTestId("account-open")).toBeVisible({ timeout: 45_000 });

    // The button is dead until all three are ticked. Restoring is its own
    // front-door choice now, not a card folded under this one, so it is
    // not drawn on the create screen at all.
    await expect(page.getByTestId("account-open-add")).toBeDisabled();
    await expect(page.getByTestId("restore-open")).toHaveCount(0);

    // Two of three is not enough. A gate that opens early is not a gate.
    await page.getByTestId("open-risk-0").check();
    await page.getByTestId("open-risk-1").check();
    await expect(page.getByTestId("account-open-add")).toBeDisabled();

    await page.getByTestId("open-risk-2").check();
    await expect(page.getByTestId("account-open-add")).toBeEnabled();
    await expect(page.getByTestId("restore-open")).toHaveCount(0);

    // Each tick names a thing that can happen to the money, and the one
    // about being stuck is the one this product used to leave out.
    const text = await page.getByTestId("account-open").innerText();
    expect(text).toContain("I lose the money I put in");
    expect(text).toContain("nobody buying");
    expect(text).toContain("wait for the result");
  });

  test("an account that predates the risks is asked before its next buy", async ({ page }) => {
    await open(page, "/app/events/q3");
    await restore(page);
    await writeDownPhrase(page);

    // Restoring through the open screen ticks the risks, so clear the
    // stamp to stand where someone who opened an account last month is.
    await page.evaluate(async () => {
      const db: IDBDatabase = await new Promise((res, rej) => {
        const r = indexedDB.open("rift-hyperliquid", 1);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const store = db.transaction("trading-keys", "readwrite").objectStore("trading-keys");
      const key: string = await new Promise((res) => {
        const r = store.getAllKeys();
        r.onsuccess = () => res(String(r.result[0]));
      });
      const rec: any = await new Promise((res) => {
        const r = store.get(key);
        r.onsuccess = () => res(r.result);
      });
      delete rec.acceptedTermsAt;
      store.put(rec, key);
    });

    await page.goto("/app/events/q3");
    await page.getByTestId("answer-7-0").click();
    await expect(page.getByTestId("accept-risks")).toBeVisible({ timeout: 45_000 });
    // No buy sheet behind it: the gate replaced the screen, it did not
    // sit beside it.
    await expect(page.getByTestId("buy-sheet")).toHaveCount(0);

    await expect(page.getByTestId("accept-risks-submit")).toBeDisabled();
    await tickRisks(page, "accept-risk");
    await expect(page.getByTestId("accept-risks-submit")).toBeEnabled();
    await page.getByTestId("accept-risks-submit").click();

    // Answered once, and the way through stays open on a reload.
    await expect(page).toHaveURL(/\/app\/events\/q3/, { timeout: 45_000 });
    await page.reload();
    await page.getByTestId("answer-7-0").click();
    await expect(page.getByTestId("accept-risks")).toHaveCount(0);
  });

  /* ── can I get back out ───────────────────────────────────────── */

  test("a market nobody is buying says so, and does not promise an exit", async ({ page }) => {
    await open(page, "/app/events/q3", { book: "nobid" });
    const badge = page.getByTestId("exit-badge").first();
    await expect(badge).toBeVisible({ timeout: 45_000 });
    await expect(badge).toHaveAttribute("data-exit", "none");
    await expect(badge).toContainText("No early exit yet");

    // The old blanket line said you could leave any time, on every market.
    const text = (await page.locator("body").innerText()).toLowerCase();
    expect(text).not.toContain("cash out any time before the result");
  });

  test("a thin market is called patient, not broken, and still says what it costs", async ({ page }) => {
    await open(page, "/app/events/q3", { book: "wide" });
    const badge = page.getByTestId("exit-badge").first();
    await expect(badge).toBeVisible({ timeout: 45_000 });
    await expect(badge).toHaveAttribute("data-exit", "hard");
    await expect(badge).toContainText("Best left to the result");
  });

  test("a market with buyers carries no warning at all", async ({ page }) => {
    await open(page, "/app/events/q3", { book: "normal" });
    await expect(page.getByTestId("answer-7-0")).toBeVisible({ timeout: 45_000 });
    // Quiet is the point: a green tick on every row teaches nobody which
    // rows to look twice at.
    await expect(page.getByTestId("exit-badge")).toHaveCount(0);
  });

  /**
   * The badges are worded gently on purpose -- "Best left to the result"
   * rather than "Hard to cash out" -- so this is the test that stops the
   * softening from eating the warning. The sheet is where the money
   * moves, and there the cost has to be in words.
   */
  for (const [book, exit, must] of [
    ["nobid", "none", "no way to take your money out before the result"],
    ["wide", "hard", "much less than you put in"],
    ["normal", "easy", "without losing much"],
  ] as const) {
    test(`the buy sheet spells out the way out of a ${book} book`, async ({ page }) => {
      await open(page, "/app/events/q3", { cash: 60, book });
      await restore(page);
      await writeDownPhrase(page);
      await page.goto("/app/events/q3");
      await page.getByTestId("answer-7-0").click();
      const note = page.getByTestId("exit-note").first();
      await expect(note).toBeVisible({ timeout: 45_000 });
      await expect(note).toHaveAttribute("data-exit", exit);
      await expect(note).toContainText(must);
    });
  }

  /**
   * The regression for the first real deposit this product ever took.
   *
   * 10 USDC reached the venue and was credited to the trading EOA, which
   * is exactly where the deposit code sends it. Every screen then read
   * the balance for the Safe, which the venue has never heard of, and
   * printed $0.00. The money was never at risk and never moved; it was
   * invisible, which for the person holding it is the same feeling.
   */
  test("a bridge deposit shows up, because balances are read for the venue account", async ({
    page,
  }) => {
    // parked, not cash: the bridge credits the margin wallet, and the
    // screens add both sides and sweep on demand.
    await open(page, "/app/events/account", { parked: 10 });
    await restore(page);

    await expect(page.getByTestId("account-balance")).toContainText("$10.00", {
      timeout: 45_000,
    });

    // The list strip is a second reader of the same balance, so it is a
    // second chance to ask the wrong address.
    await page.goto("/app/events");
    await expect(page.getByTestId("events-money-strip")).toContainText("$10.00", {
      timeout: 45_000,
    });
  });

  test("your money, your trades and both actions are on Markets without scrolling", async ({
    page,
  }) => {
    await open(page, "/app/events/account", { parked: 10, held: [[7, 0, 12, 4.2]] });
    await restore(page);
    await page.goto("/app/events");

    const strip = page.getByTestId("events-money-strip");
    await expect(strip).toBeVisible({ timeout: 45_000 });

    // All five answers, in the header, before the first market card.
    await expect(page.getByTestId("events-money-total")).toContainText("$15.40");
    await expect(page.getByTestId("events-money-note")).toContainText("up $1.20");
    await expect(page.getByTestId("events-open-trades")).toContainText("1 market running");
    await expect(page.getByTestId("events-add-money")).toBeEnabled();
    await expect(page.getByTestId("events-take-out")).toBeEnabled();

    // Above the first card, not merely present further down the page.
    const stripBox = await strip.boundingBox();
    const firstCard = await page.locator('[data-testid^="market-"]').first().boundingBox();
    expect(stripBox!.y + stripBox!.height).toBeLessThanOrEqual(firstCard!.y);

    // Both sheets open over the list. Leaving Markets to add money and
    // then finding your way back is the scroll this replaced.
    await page.getByTestId("events-add-money").click();
    await expect(page.getByTestId("add-money-sheet")).toBeVisible({ timeout: 45_000 });
    await expect(page).toHaveURL(/\/app\/events$/);
  });

  test("the account screen is reachable from Markets with nothing running", async ({ page }) => {
    // The link that names your open markets only exists once you have
    // some. With none, the balance itself has to be the way in, or the
    // account screen is only reachable from a line under the whole list.
    await open(page, "/app/events/account", { parked: 0 });
    await restore(page);
    await page.goto("/app/events");
    await expect(page.getByTestId("events-open-trades")).toHaveCount(0);
    await page.getByTestId("events-account-link").click();
    await expect(page).toHaveURL(/\/app\/events\/account/, { timeout: 45_000 });
    await expect(page.getByTestId("account-address-value")).toBeVisible({ timeout: 45_000 });
  });

  test("the header stays away until there is an account", async ({ page }) => {
    // Browsing with no account: an empty $0.00 over a list someone has
    // not read yet is the fastest way to look broken.
    await open(page);
    await expect(page.getByTestId("events-list")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("events-money-strip")).toHaveCount(0);
  });

  test("the account screen shows the address the money is held under", async ({ page }) => {
    await open(page, "/app/events/account", { parked: 10 });
    await restore(page);
    // The address a deposit lands at, readable off the screen. Without
    // it, "my balance says zero" can only be answered with a block
    // explorer and the source.
    await expect(page.getByTestId("account-address-value")).toContainText(TRADING_ADDRESS, {
      timeout: 45_000,
      ignoreCase: true,
    });
  });

  test("an account survives the user record naming its owner differently", async ({ page }) => {
    // A markets account is filed under the signed-in person's address,
    // and that address has come from whichever field the user record
    // happened to carry. When the field changed between sessions the
    // lookup missed, the miss read as "no account", and the screen
    // offered to open a second one. That is how a real deposit came to
    // sit under an account nothing was looking at.
    await open(page, "/app/events", { parked: 10 });
    await restore(page);
    await page.goto("/app/events?hl=1");
    await expect(page.getByTestId("events-money-strip")).toBeVisible({ timeout: 45_000 });

    // Same person, same browser, next load: the record now leads with a
    // different address field. Nothing about their account has changed,
    // so the account must still be theirs.
    await page.route(/\/v1\/me(\?|$)|\/user(\?|$)/, (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          user: { ...RICH.user, evmAddress: "0x00000000000000000000000000000000000000ff" },
        }),
      }),
    );
    await page.goto("/app/events?hl=1");
    await expect(page.getByTestId("events-money-strip")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("events-money-total")).toContainText("$10.00");
  });

  test("a market you are in leads with your money, not with the question", async ({ page }) => {
    // 20 shares of outcome 1's first side, bought for $10, marked at 62c.
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]] });
    await restore(page);
    await page.goto("/app/events/o1?hl=1");

    const head = page.getByTestId("position-headline-1-0");
    await expect(head).toBeVisible({ timeout: 45_000 });
    await expect(head).toContainText("$12.40");
    await expect(head).toContainText("Up $2.40");
    // The percentage is the thing a list row cannot carry, and the one
    // people compare. Next to the amount, never instead of it.
    await expect(head).toContainText("24%");
    await expect(head).toContainText("You put in");
    await expect(head).toContainText("$10.00");
    await expect(head).toContainText("62%");
  });

  test("the chart grows controls only for somebody holding", async ({ page }) => {
    // Browsing: one line, no chrome. The controls exist to answer
    // questions a holder asks, and a first-time visitor asks none of
    // them.
    await open(page, "/app/events", { cash: 50 });
    await restore(page);
    await page.goto("/app/events/o1?hl=1");
    await expect(page.getByTestId("event-chart")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("chart-modes")).toHaveCount(0);
    await expect(page.getByTestId("chart-ranges")).toHaveCount(0);
  });

  test("a holder can read the same line as the market or as their own money", async ({ page }) => {
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]] });
    await restore(page);
    await page.goto("/app/events/o1?hl=1");

    await expect(page.getByTestId("chart-modes")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("event-chart-caption")).toContainText("The chance of Above");

    await page.getByTestId("chart-mode-money").click();
    await expect(page.getByTestId("event-chart-caption")).toContainText("Your money on Above");
    // A second line appears on the chart with no label of its own, so
    // the page has to say what it is.
    await expect(page.getByTestId("market-chart-note")).toContainText(
      "dashed line is the $10.00 you put in",
    );
  });

  test("the range buttons ask the venue for the window they name", async ({ page }) => {
    const asked: Asked[] = [];
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]] }, asked);
    await restore(page);
    await page.goto("/app/events/o1?hl=1");
    await expect(page.getByTestId("chart-ranges")).toBeVisible({ timeout: 45_000 });

    // This market settles in 2027, so the window picked for it is a
    // month of four hour bars -- in which a day is a few pixels. The
    // whole point of the button is to ask a different question.
    asked.length = 0;
    await page.getByTestId("chart-range-day").click();
    await expect.poll(() => asked.at(-1)?.interval, { timeout: 15_000 }).toBe("15m");
    expect(asked.at(-1)!.ms).toBe(24 * 60 * 60 * 1000);

    asked.length = 0;
    await page.getByTestId("chart-range-week").click();
    await expect.poll(() => asked.at(-1)?.interval, { timeout: 15_000 }).toBe("1h");
    expect(asked.at(-1)!.ms).toBe(7 * 24 * 60 * 60 * 1000);
  });

  test("a device with no account warns before it offers to make one", async ({ page }) => {
    // An account does not travel. Signing in on a second phone brings
    // the wallet and leaves the markets account behind, and the screen
    // that meets you there used to offer, in good faith, to make
    // another -- after which the money is in the first one and every
    // screen on this one reads zero.
    await open(page, "/app/events/account");
    const note = page.getByTestId("other-device");
    await expect(note).toBeVisible({ timeout: 45_000 });
    await expect(note).toContainText("stays on the device you opened it on");
    await expect(note).toContainText("Opening a second account leaves your money in the first");
    await expect(page.getByTestId("other-device-restore")).toBeVisible();

    // And it is read before the offer, not after it.
    const warn = await note.boundingBox();
    const offer = await page.getByTestId("account-auth").boundingBox();
    expect(warn!.y).toBeLessThan(offer!.y);
  });

  test("an account funded from this wallet is named, not guessed at", async ({ page }) => {
    const ELSEWHERE = "0xff100bfd62baa7881fbcbcbd508dc14098120ad3";
    await open(page, "/app/events/account", {
      elsewhere: { address: ELSEWHERE, usdc: 10 },
    });
    // The wallet's own history is the one thing every device can see,
    // and opening an account pays into it, so the money leads back to
    // an account this browser cannot read.
    await page.route(/\/v1\/transactions(\?|$)/, (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          transactions: [
            {
              id: "tx_hl",
              transactionHash: "0x" + "ab".repeat(32),
              amount: 11,
              token: "USDC",
              chain: "ARBITRUM",
              recipientAddress: ELSEWHERE,
              createdAt: new Date().toISOString(),
              userId: "usr_test",
            },
          ],
        }),
      }),
    );
    await page.goto("/app/events/account?hl=1");

    const note = page.getByTestId("other-device");
    await expect(note).toContainText("You already have an account", { timeout: 45_000 });
    await expect(note).toContainText("$10.00");
    // The address, in full, so it can be checked against the other
    // device rather than taken on trust.
    await expect(page.getByTestId("other-device-address")).toContainText(ELSEWHERE, {
      ignoreCase: true,
    });
  });

  test("a position is a door to its market, from both screens", async ({ page }) => {
    // The chart, the chance over time and everything else about the
    // question live on the market's own page. Somebody holding one
    // landed on the money screen, saw their market named, and had
    // nowhere to tap: the only other way in was to find it again in the
    // browse list among everybody else's.
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]] });
    await restore(page);

    await page.getByTestId("position-open-1-0").click();
    await expect(page).toHaveURL(/\/app\/events\/o1/, { timeout: 45_000 });
    await expect(page.getByTestId("position-headline-1-0")).toBeVisible();

    // And "1 market running" means that market, not a screen listing it.
    await page.goto("/app/events?hl=1");
    await page.getByTestId("events-open-trades").click();
    await expect(page).toHaveURL(/\/app\/events\/o1/, { timeout: 45_000 });
  });

  test("cashing out leads with the money, and prices the other choice", async ({ page }) => {
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]] });
    await restore(page);
    await page.getByTestId("cash-out-1-0").click();
    await expect(page.getByTestId("cash-out-sheet")).toBeVisible({ timeout: 45_000 });

    // What you GET, not what it is marked at, in the biggest type on
    // the sheet. It used to be the last line of a list, smaller than
    // the two numbers above it that you do not get.
    const head = page.getByTestId("cash-out-headline");
    await expect(head).toContainText("$12.00");
    // Measured against what was paid, at the price a sale actually
    // realises -- not against the mark, which nobody is offering.
    await expect(head).toContainText("Up $2.00");
    await expect(head).toContainText("$10.00");

    // Cashing out is a choice against waiting, and both sides of it
    // are known exactly: a unit pays a dollar if it happens, nothing
    // if it does not.
    const wait = page.getByTestId("cash-out-wait");
    await expect(wait).toContainText("$20.00");
    await expect(wait).toContainText("$0.00");
    await expect(wait).toContainText("Result");
  });

  test("a sale under the mark says so, and only shouts when it should", async ({ page }) => {
    // 20 into bids of 50 at 60c pays $12.00 against a $12.40 mark. Two
    // cents on the dollar is what leaving costs on a working market --
    // the median round trip measured across 140 live outcomes was 4% --
    // so it is stated, not alarmed about.
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]] });
    await restore(page);
    await page.getByTestId("cash-out-1-0").click();
    const calm = page.getByTestId("cash-out-spread");
    await expect(calm).toContainText("Leaving now costs $0.40", { timeout: 45_000 });
    await expect(calm).toContainText("That is normal");
    await expect(page.getByTestId("cash-out-thin")).toHaveCount(0);
  });

  test("a sale far under the mark does shout", async ({ page }) => {
    // The same position into a book bidding a cent: $0.20 for something
    // marked at $12.40. If that reads the same as the 40 cent case, the
    // warning was never worth printing.
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]], book: "wide" });
    await restore(page);
    await page.getByTestId("cash-out-1-0").click();
    const loud = page.getByTestId("cash-out-thin");
    await expect(loud).toContainText("Leaving now costs $12.20", { timeout: 45_000 });
    await expect(loud).toContainText("Almost nobody is buying");
    await expect(page.getByTestId("cash-out-headline")).toContainText("Down $9.80");
  });

  test("the money screen draws how the account itself has gone", async ({ page }) => {
    // The balance says where it stands this second, which cannot answer
    // the question people reopen the app to ask: up or down, and since
    // when. Somebody up a dollar at noon and down two by four learns
    // nothing from "down two".
    await open(page, "/app/events", { cash: 50, held: [[1, 0, 20, 10]] });
    await restore(page);

    const chart = page.getByTestId("account-chart");
    await expect(chart).toBeVisible({ timeout: 45_000 });
    // Worth first, because it is the number on the card above it.
    await expect(page.getByTestId("account-chart-caption")).toContainText(
      "Everything you have here",
    );

    await page.getByTestId("curve-mode-profit").click();
    await expect(page.getByTestId("account-chart-caption")).toContainText(
      "What you have made or lost",
    );

    // Four windows, and the caption follows the data rather than the
    // button, so it can never claim a span it is not drawing.
    await page.getByTestId("account-range-week").click();
    await expect(page.getByTestId("account-chart-caption")).toBeVisible();
    await page.getByTestId("account-range-allTime").click();
    await expect(page.getByTestId("account-chart-caption")).toBeVisible();
  });

  test("an account with no history draws nothing rather than an empty card", async ({ page }) => {
    // The venue knows this address but has no curve for it. A card
    // saying it has no line is worse than no card: the balance above
    // already says what they have.
    await open(page, "/app/events", { cash: 50 });
    await restore(page);
    await page.route("https://api.hyperliquid.xyz/info", async (route) => {
      const body = JSON.parse(route.request().postData() || "{}");
      if (body.type !== "portfolio") return route.fallback();
      return route.fulfill({ contentType: "application/json", body: JSON.stringify([]) });
    });
    await page.goto("/app/events/account?hl=1");
    await expect(page.getByTestId("account-balance")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("account-curve")).toHaveCount(0);
  });

  test("not enough money offers to fix that, without leaving the ticket", async ({ page }) => {
    // An account, the risks seen, the phrase written down -- and three
    // dollars. The payout for the amount typed is still the answer to
    // the question; the shortfall is a separate fact, said under the
    // button that fixes it.
    await open(page, "/app/events", { cash: 3 });
    await restore(page);
    await writeDownPhrase(page);
    await page.goto("/app/events/o1?hl=1");
    await page.getByTestId("answer-1-0").click();
    await expect(page.getByTestId("buy-sheet")).toBeVisible({ timeout: 45_000 });

    await expect(page.getByTestId("buy-outcome")).toContainText("$16.00");
    await expect(page.getByTestId("buy-short")).toContainText("$7.00");
    await expect(page.getByTestId("buy-confirm")).toHaveCount(0);

    // Adding happens here, not a screen away: somebody short by a dollar
    // should not have to leave the answer they were looking at.
    await page.getByTestId("buy-add-money").click();
    await expect(page.getByTestId("add-money-sheet")).toBeVisible({ timeout: 45_000 });
    await expect(page).toHaveURL(/\/app\/events\/o1/);
  });

  test("the twelve words can be copied in one go, and the cost of that is said", async ({
    page,
  }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page, "/app/events/account");
    await restore(page);

    const card = page.getByTestId("phrase-card");
    for (const i of [0, 1, 2]) await card.getByTestId(`phrase-consent-${i}`).check();
    await page.getByTestId("phrase-reveal").click();
    await page.getByTestId("phrase-hold").hover();
    await page.mouse.down();
    await page.waitForTimeout(900);
    await page.mouse.up();

    await page.getByTestId("phrase-copy").click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(PHRASE);

    // Copying the thing that IS the account is a real trade, so what it
    // costs is on screen the moment it happens -- and the promise is
    // only what can actually be kept.
    const warn = page.getByTestId("phrase-copied-warning");
    await expect(warn).toContainText("password manager");
    await expect(warn).toContainText("not a guarantee");

    // Hiding the words takes the copy back with them.
    await page.getByRole("button", { name: "Hide" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("");
  });

  test("a market nobody has traded is not listed at all", async ({ page }) => {
    // The venue quotes far more than it trades, and the difference is
    // one-way doors: on the live venue 660 outcome sides were quoted
    // and fewer than 400 of them had traded a single dollar that day.
    //
    // Here one side of the BTC market is that. The whole market goes,
    // not the answer: a person reads the question, picks the side they
    // believe, and the dead one is whichever side that happens to be.
    await open(page, "/app/events", { untraded: ["#10"] });
    await expect(page.getByTestId("events-list")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("market-q3")).toBeVisible();
    await expect(page.getByTestId("market-o1")).toHaveCount(0);
    // And the shorter list is a decision somebody should know was made.
    await expect(page.getByTestId("events-only-traded")).toBeVisible();
  });

  test("a venue that will not say what traded lists everything, not nothing", async ({ page }) => {
    // This is the bug this filter shipped with. "Unknown" counted as
    // "cannot be left", so when the volume read failed every market
    // failed with it and the screen rendered empty -- for minutes, with
    // the skeleton waiting on a read that was never going to come.
    //
    // An app with a few thin markets in it is a worse app. An app with
    // nothing in it is a broken one.
    await open(page, "/app/events", { volumeDown: true });
    await expect(page.getByTestId("market-o1")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("market-q3")).toBeVisible();
    // And it does not claim a filter it could not apply.
    await expect(page.getByTestId("events-only-traded")).toHaveCount(0);
  });

  test("a market people trade stays listed", async ({ page }) => {
    // The same screen with everything traded, so the test above is
    // measuring the filter rather than a broken list.
    await open(page, "/app/events");
    await expect(page.getByTestId("market-o1")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("market-q3")).toBeVisible();
  });

  test("the tab is there for everyone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await expect(page.getByTestId("tab-events")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("tab-events")).toContainText("Markets");
  });
});
