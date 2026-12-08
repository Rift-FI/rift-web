import { test, expect } from "@playwright/test";
import {
  YES, NO, assetIdFor, balanceCoinFor, coinFor, encodingFor, outcomeFromCoin,
  fillTemplate, parseDescription, parseVenueTime, quoteBuy, quoteSpend, roundPx, roundSz,
  loadMarkets, CATEGORIES, quoteSell,
} from "../src/v2/lib/hyperliquid/outcomes";
import { chanceShort, until } from "../src/v2/pages/events/format";

/**
 * Event market plumbing. The encodings are the dangerous part: a wrong
 * asset id does not error, it trades a DIFFERENT market, so they are
 * pinned against the venue's documented formula rather than against
 * whatever the code currently does.
 */
test.describe("event market identifiers", () => {
  test("encoding follows the documented formula", () => {
    // Docs: encoding = 10 * outcome + side; asset id = 100_000_000 + encoding.
    expect(encodingFor(1, 0)).toBe(10);
    expect(coinFor(1, 0)).toBe("#10");
    expect(assetIdFor(1, 0)).toBe(100000010);
    // The market observed live during development.
    expect(coinFor(62255, YES)).toBe("#622550");
    expect(coinFor(62255, NO)).toBe("#622551");
    expect(assetIdFor(62255, YES)).toBe(100622550);
    expect(balanceCoinFor(62255, YES)).toBe("+622550");
  });

  test("coins round trip back to their outcome", () => {
    expect(outcomeFromCoin("#622551")).toEqual({ outcome: 62255, side: 1 });
    expect(outcomeFromCoin("+622550")).toEqual({ outcome: 62255, side: 0 });
    // Spot and perp coins must not be mistaken for outcomes.
    expect(outcomeFromCoin("@107")).toBeNull();
    expect(outcomeFromCoin("BTC")).toBeNull();
  });
});

test.describe("reading a market's description", () => {
  test("splits fields, keeping colons inside values", () => {
    const f = parseDescription("competition:CS2: PGL Major|sport:Esports");
    expect(f.competition).toBe("CS2: PGL Major");
    expect(f.sport).toBe("Esports");
  });

  test("a missing field shortens the title instead of breaking it", () => {
    const tpl = "{competition} {stage}: {participantA} v {participantB}";
    expect(fillTemplate(tpl, {
      competition: "UEFA Champions League", stage: "Matchday 6",
      participantA: "Real Madrid", participantB: "Man City",
    })).toBe("UEFA Champions League Matchday 6: Real Madrid v Man City");
    // No stage: no stray braces, no double space.
    expect(fillTemplate(tpl, { competition: "UCL", participantA: "A", participantB: "B" }))
      .toBe("UCL: A v B");
  });

  test("venue internal names are not shown to people", () => {
    // "xyz:SP500" is how the venue addresses it; a reader wants "SP500".
    expect(fillTemplate("{perp} touches {target}", { perp: "xyz:SP500", target: "7000" }))
      .toBe("SP500 touches 7,000");
  });

  test("big numbers carry separators, because a truncated one lies", () => {
    // "Will BTC be above 120000" clipped on a phone reads "above 1200...",
    // which is a different question with a very different answer.
    expect(fillTemplate("above {strike}", { strike: "120000" })).toBe("above 120,000");
    expect(fillTemplate("above {strike}", { strike: "4200.5" })).toBe("above 4,200.5");
    // Short numbers, years and anything non-numeric are left alone.
    expect(fillTemplate("by {n}", { n: "220" })).toBe("by 220");
    expect(fillTemplate("in {n}", { n: "Q4" })).toBe("in Q4");
  });

  test("a year is not a quantity", () => {
    // Observed live: the venue's tournament title is "{season}
    // {competition} winner" and the NFL's season is the bare string
    // "2027", so the list carried a card reading "2,027 USA National
    // Football League (NFL) winner". Separators belong to price levels,
    // which is why they are whitelisted by field rather than by digit
    // count: a strike really can be four digits (SP500 at 7,310) and a
    // season really can look like one.
    expect(
      fillTemplate("{season} {competition} winner", {
        season: "2027",
        competition: "USA National Football League (NFL)",
      }),
    ).toBe("2027 USA National Football League (NFL) winner");
    // Seasons written as a range were never affected, and stay intact.
    expect(fillTemplate("{season} winner", { season: "2026/2027" })).toBe("2026/2027 winner");
    // The level fields still separate.
    expect(fillTemplate("above {threshold}", { threshold: "47000" })).toBe("above 47,000");
    expect(fillTemplate("{low} to {high}", { low: "56000", high: "57000" }))
      .toBe("56,000 to 57,000");
  });

  test("a midnight settlement shows a date, not a local clock time", () => {
    // 00:00 UTC renders as 3 AM in Nairobi and 7 PM the previous day in
    // New York. Both are precise and useless; the date is what resolves.
    // Asserted on shape, not on wording: the runner's locale decides
    // between "Dec 31" and "31 Dec", and pinning one of those makes this
    // test a report on the machine rather than on the code.
    const noClock = fillTemplate("on {time}", { time: "20261231-0000" });
    expect(noClock).not.toMatch(/\d:\d\d/);
    expect(noClock).toMatch(/3[01]/);
    // A genuinely timed event keeps its clock.
    expect(fillTemplate("on {time}", { time: "20261218-1900" })).toMatch(/\d:\d\d/);
  });

  test("times parse as UTC", () => {
    expect(parseVenueTime("20261208-1745")).toBe(Date.UTC(2026, 11, 8, 17, 45));
    expect(parseVenueTime("nonsense")).toBeUndefined();
    expect(parseVenueTime(undefined)).toBeUndefined();
  });
});

test.describe("quoting a buy", () => {
  const asks = [{ px: 0.6, sz: 100 }, { px: 0.65, sz: 100 }, { px: 0.9, sz: 50 }];

  test("walks the book and reports the worst price paid", () => {
    expect(quoteBuy(asks, 50)).toEqual({ cost: 30, worst: 0.6 });
    const two = quoteBuy(asks, 150)!;
    expect(two.cost).toBeCloseTo(100 * 0.6 + 50 * 0.65, 9);
    expect(two.worst).toBe(0.65);
  });

  test("says so when the book cannot fill it, rather than quoting a lie", () => {
    expect(quoteBuy(asks, 10_000)).toBeNull();
    expect(quoteBuy([], 1)).toBeNull();
  });
});

test.describe("against the live venue", () => {
  test.skip(process.env.RUN_TESTNET !== "1", "network bound; set RUN_TESTNET=1");
  test.slow();

  test("markets load, and read as English", async () => {
    const markets = await loadMarkets("Mainnet");
    expect(markets.length).toBeGreaterThan(10);

    for (const m of markets) {
      expect(CATEGORIES).toContain(m.category);
      expect(m.choices.length).toBeGreaterThan(0);
      // A title still carrying a placeholder means we failed to compose it.
      expect(m.title, "unfilled placeholder in: " + m.title).not.toMatch(/[{}]/);
      expect(m.title.length, "empty title for " + m.key).toBeGreaterThan(0);
      for (const c of m.choices) {
        expect(c.label).not.toMatch(/[{}]/);
        if (c.chance !== undefined) {
          expect(c.chance).toBeGreaterThanOrEqual(0);
          expect(c.chance).toBeLessThanOrEqual(1);
        }
      }
    }

    // Nothing unnamed survives the load.
    for (const m of markets) {
      expect(m.title).not.toMatch(/^Recurring/);
      for (const c of m.choices) expect(c.label).not.toMatch(/^Recurring/);
    }

    const byCat: Record<string, number> = {};
    for (const m of markets) byCat[m.category] = (byCat[m.category] ?? 0) + 1;
    console.log("markets:", markets.length, byCat);
    for (const m of markets.slice(0, 12)) {
      console.log(
        "  [" + m.category + "] " + m.title +
        "  -> " + m.choices.slice(0, 3).map((c) =>
          c.label + " " + (c.chance !== undefined ? Math.round(c.chance * 100) + "%" : "n/a"),
        ).join(", "),
      );
    }
  });
});

/**
 * Pricing a spend. This is the number a person decides on, so it has to
 * be the number they get -- an optimistic walk here shows someone 17
 * shares and fills 15.
 */
test.describe("quoting a spend", () => {
  const asks = [
    { px: 0.6, sz: 10 },
    { px: 0.7, sz: 10 },
    { px: 0.9, sz: 100 },
  ];

  test("stays inside one level when the money does", () => {
    const q = quoteSpend(asks, 3)!;
    expect(q).toBeTruthy();
    expect(q.shares).toBeCloseTo(5, 4);
    expect(q.cost).toBeCloseTo(3, 4);
    expect(q.avg).toBeCloseTo(0.6, 4);
    expect(q.worst).toBe(0.6);
  });

  test("walks into the next level and averages up", () => {
    // $6 clears the ten shares at 0.60; the last $3 buys 3/0.7 = 4.2857
    // more at 0.70, for 14.2857 in total.
    const q = quoteSpend(asks, 9)!;
    expect(q.shares).toBeCloseTo(14.2857, 3);
    expect(q.cost).toBeLessThanOrEqual(9 + 1e-6);
    expect(q.avg).toBeGreaterThan(0.6);
    expect(q.worst).toBe(0.7);
    // The average is the break-even chance, so it must be what was paid.
    expect(q.avg * q.shares).toBeCloseTo(q.cost, 6);
  });

  test("never quotes more shares than the money buys", () => {
    for (const spend of [0.5, 1, 4.37, 6, 6.01, 12.9, 50]) {
      const q = quoteSpend(asks, spend);
      if (!q) continue;
      expect(q.cost, "overspent at " + spend).toBeLessThanOrEqual(spend + 1e-6);
      // And it is not leaving obvious money on the table either.
      expect(q.cost).toBeGreaterThan(spend - q.worst - 1e-6);
    }
  });

  test("caps at the whole book rather than inventing depth", () => {
    const depth = asks.reduce((n, l) => n + l.sz, 0);
    const all = quoteBuy(asks, depth)!;
    const q = quoteSpend(asks, 10_000)!;
    expect(q.shares).toBeCloseTo(depth, 6);
    expect(q.cost).toBeCloseTo(all.cost, 6);
  });

  test("refuses nonsense instead of returning zero", () => {
    expect(quoteSpend(asks, 0)).toBeNull();
    expect(quoteSpend(asks, -5)).toBeNull();
    expect(quoteSpend([], 10)).toBeNull();
  });

  test("payout is one dollar a share, which is the whole product", () => {
    const q = quoteSpend(asks, 5)!;
    expect(q.payout).toBe(q.shares);
  });

  test("order fields are clamped to what the venue accepts", () => {
    // A price of exactly 0 or 1 is not a tradeable limit.
    expect(roundPx(1.4)).toBe("0.999");
    expect(roundPx(0)).toBe("0.001");
    expect(roundPx(0.6234)).toBe("0.623");
    // Sizes floor: a fractional share is not offered anywhere in the UI.
    expect(roundSz(16.9)).toBe("16");
    expect(roundSz(-3)).toBe("0");
  });
});

/**
 * Grouping and the unpriced filter, against a fixture rather than the
 * live venue, because both rules exist to protect a reader from what the
 * venue actually serves and a test that depends on today's book proves
 * nothing tomorrow.
 */
test.describe("what the list is allowed to show", () => {
  const META = {
    feeScale: "1",
    outcomes: [
      // A binaryPrice ladder: one underlying, one expiry, three strikes.
      { outcome: 10, name: "template:binaryPrice", description: "perp:BTC|threshold:47000|time:20261209-1100", venue: "out" },
      { outcome: 11, name: "template:binaryPrice", description: "perp:BTC|threshold:47500|time:20261209-1100", venue: "out" },
      { outcome: 12, name: "template:binaryPrice", description: "perp:BTC|threshold:48000|time:20261209-1100", venue: "out" },
      // Same template, DIFFERENT expiry: its own ladder, not this one.
      { outcome: 13, name: "template:binaryPrice", description: "perp:BTC|threshold:47000|time:20261210-1100", venue: "out" },
      { outcome: 14, name: "template:binaryPrice", description: "perp:BTC|threshold:47500|time:20261210-1100", venue: "out" },
      // Quoted only as the midpoint of an empty book.
      { outcome: 20, name: "template:binaryPrice", description: "perp:ETH|threshold:3000|time:20261209-1100", venue: "out" },
      { outcome: 21, name: "template:binaryPrice", description: "perp:ETH|threshold:3500|time:20261209-1100", venue: "out" },
      // Not a ladder template: left alone.
      { outcome: 30, name: "template:sportsContestWinner", description: "competition:NBA|stage:Regular Season|participantA:Lakers|participantB:Celtics|scheduledStart:20261209-0100|shortNameA:LAL|shortNameB:BOS|sport:Basketball", venue: "out", sideSpecs: [{ name: "template:{shortNameA}" }, { name: "template:{shortNameB}" }] },
    ],
    questions: [],
  };
  const TEMPLATES = [
    { id: "binaryPrice", name: "{perp} above {threshold} at {time}?" },
    { id: "sportsContestWinner", name: "{competition} {stage}: {participantA} v {participantB}" },
  ];
  const MIDS: Record<string, string> = {
    "#100": "0.66", "#101": "0.34",
    "#110": "0.52", "#111": "0.48",
    "#120": "0.37", "#121": "0.63",
    "#130": "0.60", "#131": "0.40",
    "#140": "0.45", "#141": "0.55",
    // The venue's empty-book signature: exactly a half on both sides.
    "#200": "0.5", "#201": "0.5",
    "#210": "0.5", "#211": "0.5",
    "#300": "0.58", "#301": "0.42",
  };

  let restore: typeof globalThis.fetch;
  test.beforeEach(() => {
    restore = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init?: { body?: string }) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      const data =
        body.type === "outcomeMeta" ? META
        : body.type === "outcomeTemplates" ? TEMPLATES
        : body.type === "allMids" ? MIDS
        : {};
      return { ok: true, json: async () => data };
    }) as unknown as typeof globalThis.fetch;
  });
  test.afterEach(() => {
    globalThis.fetch = restore;
  });

  test("a strike ladder is one market, not one card per rung", async () => {
    const markets = await loadMarkets("Mainnet");
    const ladder = markets.find((m) => m.title.includes("11:00") || m.key === "l10");
    expect(ladder, "the ladder did not group: " + markets.map((m) => m.title).join(" / ")).toBeTruthy();
    expect(ladder!.kind).toBe("multi");
    expect(ladder!.choices).toHaveLength(3);
    // Ordered by strike, and both sides named without overflowing a button.
    expect(ladder!.choices.map((c) => c.label)).toEqual([
      "Above 47,000", "Above 47,500", "Above 48,000",
    ]);
    expect(ladder!.choices[0].no.label).toBe("Below 47,000");
    expect(ladder!.choices[0].no.label).not.toMatch(/^Not /);
  });

  test("a different expiry is a different ladder", async () => {
    const markets = await loadMarkets("Mainnet");
    const ladders = markets.filter((m) => m.templateId === "binaryPrice");
    // Two groups of BTC, and the unpriced ETH pair gone entirely.
    expect(ladders).toHaveLength(2);
    expect(ladders.map((m) => m.choices.length).sort()).toEqual([2, 3]);
  });

  test("a market quoted only as the midpoint of an empty book is dropped", async () => {
    const markets = await loadMarkets("Mainnet");
    // Both ETH rungs print 0.5/0.5, which is what the venue reports when
    // the only quotes are a token bid near 0 and a token ask near 1.
    // Rendered, that reads "50% chance" on a market whose cheapest fill
    // is 99.97 cents -- an invented number on the worst possible trade.
    for (const m of markets) {
      for (const c of m.choices) {
        expect(c.outcome, "unpriced outcome survived").not.toBe(20);
        expect(c.outcome, "unpriced outcome survived").not.toBe(21);
      }
    }
    expect(markets.some((m) => m.title.includes("ETH"))).toBe(false);
  });

  test("a market that is not a ladder rung is left as itself", async () => {
    const markets = await loadMarkets("Mainnet");
    const game = markets.find((m) => m.key === "o30");
    expect(game).toBeTruthy();
    expect(game!.kind).toBe("binary");
    expect(game!.title).toBe("NBA Regular Season: Lakers v Celtics");
    // And a fixture's start time is its deadline, so it can be counted down.
    expect(game!.startsAt).toBe(Date.UTC(2026, 11, 9, 1, 0));
  });
});

/**
 * What a person is allowed to put money on.
 *
 * The venue sells both sides of every outcome. Offering all of them put
 * buttons reading "Not Villarreal CF" and "Not No change" in front of
 * people making their first investment, and on a three-way market backing
 * against one answer is the same bet as backing the other two. So the
 * model carries a separate, flattened list of ANSWERS, and this is the
 * rule that decides what goes in it.
 */
test.describe("answers, not sides", () => {
  const META = {
    feeScale: "1",
    outcomes: [
      // A three-way fixture: the question owns three named children.
      { outcome: 40, name: "template:sportsContestParticipant2", description: "participant:Villarreal CF", venue: "out" },
      { outcome: 41, name: "template:sportsContestDraw2", description: "", venue: "out" },
      { outcome: 42, name: "template:sportsContestParticipant2", description: "participant:Sabah Baku", venue: "out" },
      // A rate decision, whose answers are words rather than names.
      { outcome: 50, name: "template:policyRateNoChange", description: "", venue: "out" },
      { outcome: 51, name: "template:policyRateIncrease", description: "", venue: "out" },
      // A two-rung strike ladder.
      { outcome: 60, name: "template:binaryPrice", description: "perp:BTC|threshold:47000|time:20261209-1100", venue: "out" },
      { outcome: 61, name: "template:binaryPrice", description: "perp:BTC|threshold:48000|time:20261209-1100", venue: "out" },
      // A standalone yes/no question.
      { outcome: 70, name: "template:binaryPrice", description: "perp:ETH|threshold:1500|time:20261215-1100", venue: "out", sideSpecs: [{ name: "Yes" }, { name: "No" }] },
      // The same, quoted on a half percent, which is where rounding the
      // two sides apart puts 101% on one card.
      { outcome: 80, name: "template:binaryPrice", description: "perp:SOL|threshold:200|time:20261215-1100", venue: "out", sideSpecs: [{ name: "Yes" }, { name: "No" }] },
    ],
    questions: [
      {
        question: 9,
        name: "template:sportsContestResult",
        description: "competition:UEFA Champions League|stage:Matchday 6|participantA:Villarreal CF|participantB:Sabah Baku|scheduledStart:20261208-1745",
        namedOutcomes: [40, 41, 42],
        fallbackOutcome: 43,
      },
      {
        question: 10,
        name: "template:policyRateDecision",
        description: "institution:Federal Open Market Committee|decisionLabel:December 2026",
        namedOutcomes: [50, 51],
        fallbackOutcome: 52,
      },
    ],
  };
  const TEMPLATES = [
    { id: "binaryPrice", name: "{perp} above {threshold} at {time}?" },
    { id: "sportsContestResult", name: "{competition} {stage}: {participantA} v {participantB}" },
    { id: "sportsContestParticipant2", name: "{participant}" },
    { id: "sportsContestDraw2", name: "Draw" },
    { id: "policyRateDecision", name: "{institution} {decisionLabel} rate decision" },
    { id: "policyRateNoChange", name: "No change" },
    { id: "policyRateIncrease", name: "Increase" },
  ];
  const MIDS: Record<string, string> = {
    "#400": "0.84", "#401": "0.16",
    "#410": "0.10", "#411": "0.90",
    "#420": "0.06", "#421": "0.94",
    "#500": "0.03", "#501": "0.97",
    "#510": "0.97", "#511": "0.03",
    "#600": "0.72", "#601": "0.28",
    "#610": "0.42", "#611": "0.58",
    "#700": "0.55", "#701": "0.45",
    "#800": "0.515", "#801": "0.485",
  };

  let restore: typeof globalThis.fetch;
  test.beforeEach(() => {
    restore = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init?: { body?: string }) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      const data =
        body.type === "outcomeMeta" ? META
        : body.type === "outcomeTemplates" ? TEMPLATES
        : body.type === "allMids" ? MIDS
        : {};
      return { ok: true, json: async () => data };
    }) as unknown as typeof globalThis.fetch;
  });
  test.afterEach(() => {
    globalThis.fetch = restore;
  });

  test("a three-way fixture offers three answers, and nothing to bet against", async () => {
    const markets = await loadMarkets("Mainnet");
    const game = markets.find((m) => m.key === "q9")!;
    expect(game).toBeTruthy();
    expect(game.answers.map((a) => a.label)).toEqual([
      "Villarreal CF", "Draw", "Sabah Baku",
    ]);
    // Every answer is a Yes side, so nothing on the screen can say "Not".
    expect(game.answers.every((a) => a.side.side === YES)).toBe(true);
    for (const a of game.answers) expect(a.label).not.toMatch(/^Not /);
    // The chances come straight from the sides they belong to.
    expect(game.answers[0].chance).toBeCloseTo(0.84, 9);
    // The No sides still exist on the model, because a holding on one has
    // to be named and valued; they are just not offered.
    expect(game.choices[0].no.label).toBe("Not Villarreal CF");
  });

  test("a rate decision never offers a double negative", async () => {
    const markets = await loadMarkets("Mainnet");
    const fomc = markets.find((m) => m.key === "q10")!;
    expect(fomc.answers.map((a) => a.label)).toEqual(["No change", "Increase"]);
    // "Not No change" was a real button on this market.
    for (const a of fomc.answers) expect(a.label).not.toMatch(/^Not No/);
  });

  test("a strike ladder offers its rungs, not each rung both ways", async () => {
    const markets = await loadMarkets("Mainnet");
    const ladder = markets.find((m) => m.key === "l60")!;
    expect(ladder).toBeTruthy();
    expect(ladder.answers.map((a) => a.label)).toEqual(["Above 47,000", "Above 48,000"]);
    expect(ladder.answers.every((a) => a.side.side === YES)).toBe(true);
  });

  test("a yes/no question offers both of its own sides", async () => {
    const markets = await loadMarkets("Mainnet");
    const one = markets.find((m) => m.key === "o70")!;
    expect(one).toBeTruthy();
    expect(one.kind).toBe("binary");
    // Here the two sides ARE the two answers: the question is in the
    // title, and neither side is a negation of a name.
    expect(one.answers).toHaveLength(2);
    expect(one.answers.map((a) => a.side.side)).toEqual([YES, NO]);
    expect(one.answers[1].chance).toBeCloseTo(0.45, 9);
  });

  test("the two sides of one question never add up to 101%", async () => {
    const markets = await loadMarkets("Mainnet");
    const one = markets.find((m) => m.key === "o80")!;
    expect(one).toBeTruthy();
    // 0.515 and 0.485 each round up on their own, and the card prints
    // "52%" above "49%". The No side is shown as what is left of the
    // rounded Yes side instead.
    expect(one.answers[0].chance).toBeCloseTo(0.515, 9);
    expect(one.answers[1].chance).toBeCloseTo(0.48, 9);
    expect(chanceShort(one.answers[0].chance)).toBe("52%");
    expect(chanceShort(one.answers[1].chance)).toBe("48%");
  });
});

/** How long is left, in words a person would use. */
test.describe("counting down", () => {
  test("the last seconds are not zero minutes", () => {
    // Rounding printed "Closes in 0m" on a market seconds from closing.
    expect(until(Date.now() + 20_000)).toBe("under a minute");
    expect(until(Date.now() + 90_000)).toBe("2m");
  });

  test("a market already past its moment is closed, not negative", () => {
    expect(until(Date.now() - 60_000)).toBe("closed");
    expect(until(undefined)).toBe(null);
  });
});

/**
 * Quoting a sale. The one number in this product that must never be
 * optimistic, because the person is about to accept it.
 */
test.describe("quoting a cash out", () => {
  const bids = [{ px: 0.6, sz: 20 }, { px: 0.55, sz: 100 }];

  test("walks the bids rather than pricing the whole lot at the top one", () => {
    // Twenty at 60c is a clean fill at the top level.
    expect(quoteSell(bids, 20)).toEqual({ proceeds: 12, filled: 20, worst: 0.6 });
    // Fifty is 20 at 60c and 30 at 55c, which is NOT 50 x 60c.
    const walked = quoteSell(bids, 50)!;
    expect(walked.proceeds).toBeCloseTo(20 * 0.6 + 30 * 0.55, 9);
    expect(walked.proceeds).toBeLessThan(50 * 0.6);
    expect(walked.worst).toBe(0.55);
    expect(walked.filled).toBe(50);
  });

  test("says how much the book will actually take, so a partial sale is not a surprise", () => {
    const partial = quoteSell(bids, 500)!;
    expect(partial.filled).toBe(120);
    expect(partial.proceeds).toBeCloseTo(20 * 0.6 + 100 * 0.55, 9);
  });

  test("nobody bidding is null, not zero", () => {
    expect(quoteSell([], 10)).toBeNull();
    expect(quoteSell(bids, 0)).toBeNull();
  });
});
