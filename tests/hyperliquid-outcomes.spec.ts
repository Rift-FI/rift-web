import { test, expect } from "@playwright/test";
import {
  YES, NO, assetIdFor, balanceCoinFor, coinFor, encodingFor, outcomeFromCoin,
  fillTemplate, parseDescription, parseVenueTime, quoteBuy, quoteSpend, roundPx, roundSz,
  loadMarkets, CATEGORIES,
} from "../src/v2/lib/hyperliquid/outcomes";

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
