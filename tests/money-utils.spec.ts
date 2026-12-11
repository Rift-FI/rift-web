import { test, expect } from "@playwright/test";
import { TOKEN_CURRENCY, maxInCurrency, redenominate, toUsdc, type Rates } from "../src/lib/rates";
import { landingPath, safeNext } from "../src/lib/afterAuth";
import { affordability, totalRequired } from "../src/lib/affordability";

/**
 * Unit tests for the three money/navigation helpers added to close real
 * defects found while reviewing the Rift-to-Rift path (Node, no browser).
 *
 * Each describe below names the defect it exists to prevent, because all
 * three are silent: nothing crashes, the wrong number simply leaves.
 */

const RATES: Rates = {
  base: "USDC",
  defaultCurrency: "KES",
  detectedCountry: "KE",
  currencies: [
    { currency: "KES", onramp: 130, offramp: 129 },
    { currency: "NGN", onramp: 1610, offramp: 1600 },
    // Quotable-looking but refused by the server: must behave as unquotable.
    { currency: "GHS", onramp: 15, offramp: 15, offrampAvailable: false },
  ],
};

test.describe("redenominate - the currency picker must move the number too", () => {
  test("the 129x overpay it exists to stop", () => {
    // Someone types 2000 meaning KES, then switches the picker to USDC. The
    // picker used to change only the unit, so 2000 KES (about $15.50) became
    // 2000 USDC.
    expect(redenominate("2000", "KES", TOKEN_CURRENCY, RATES)).toBe("15.503876");
    const moved = Number(redenominate("2000", "KES", TOKEN_CURRENCY, RATES));
    expect(moved).toBeLessThan(16);
  });

  test("and back again, without drifting", () => {
    const toKes = redenominate("15.503876", TOKEN_CURRENCY, "KES", RATES);
    expect(Number(toKes)).toBeCloseTo(2000, 0);
  });

  test("fiat to fiat goes through USDC", () => {
    // 1600 NGN is 1 USDC is 129 KES.
    expect(redenominate("1600", "NGN", "KES", RATES)).toBe("129");
  });

  test("the same currency is left exactly as typed, mid-edit included", () => {
    expect(redenominate("20.", "KES", "KES", RATES)).toBe("20.");
    expect(redenominate("", "KES", TOKEN_CURRENCY, RATES)).toBe("");
    expect(redenominate("   ", "KES", TOKEN_CURRENCY, RATES)).toBe("   ");
  });

  test("CLEARS rather than carrying a number it cannot convert", () => {
    // No rates at all, and an unquotable currency. A stale number here is the
    // whole bug; an empty box just asks for the amount again.
    expect(redenominate("2000", "KES", TOKEN_CURRENCY, undefined)).toBe("");
    expect(redenominate("2000", "ZZZ", TOKEN_CURRENCY, RATES)).toBe("");
    expect(redenominate("2000", TOKEN_CURRENCY, "ZZZ", RATES)).toBe("");
    expect(redenominate("abc", "KES", TOKEN_CURRENCY, RATES)).toBe("");
    expect(redenominate("-5", "KES", TOKEN_CURRENCY, RATES)).toBe("");
  });
});

test.describe("maxInCurrency - Max must produce a sendable amount", () => {
  test("Max converts back to no more than the balance", () => {
    // fromUsdc rounds to the nearest cent, so it rounds UP half the time and
    // Max handed the user a figure their balance could not cover.
    for (const max of [8.27, 10, 0.01, 123.456789, 7.005, 99.999999]) {
      const shown = maxInCurrency(max, "KES", RATES);
      expect(shown).not.toBeNull();
      const back = toUsdc(shown as number, "KES", RATES);
      expect(back).not.toBeNull();
      expect(back as number).toBeLessThanOrEqual(max);
    }
  });

  test("USDC is itself, untouched", () => {
    expect(maxInCurrency(8.27, TOKEN_CURRENCY, RATES)).toBe(8.27);
  });

  test("an unquotable currency says so instead of guessing", () => {
    expect(maxInCurrency(8.27, "ZZZ", RATES)).toBeNull();
    // Priced by the server but offramp-disabled: still not quotable.
    expect(maxInCurrency(8.27, "GHS", RATES)).toBeNull();
    expect(maxInCurrency(8.27, "KES", undefined)).toBeNull();
  });

  test("never goes negative on a dust balance", () => {
    expect(maxInCurrency(0.00001, "KES", RATES)).toBeGreaterThanOrEqual(0);
  });
});

test.describe("safeNext - the post-auth target is an allow-list", () => {
  test("accepts in-app paths", () => {
    expect(safeNext("/app")).toBe("/app");
    expect(safeNext("/app/send?method=rift&to=amschel&amount=2000&currency=KES")).toBe(
      "/app/send?method=rift&to=amschel&amount=2000&currency=KES"
    );
  });

  test("refuses everything that could leave the origin", () => {
    // This value comes off a public URL anyone can hand a stranger and is fed
    // straight to the router, so anything but an /app path is refused.
    for (const bad of [
      "//evil.com",
      "https://evil.com",
      "http://evil.com/app",
      "/app\..\..\evil",
      "\/evil.com",
      "javascript:alert(1)",
      "/auth",
      "/",
      "/appfoo",
      "",
      null,
      undefined,
    ]) {
      expect(safeNext(bad as any), String(bad)).toBeNull();
    }
  });

  test("landingPath falls back to the dashboard when nothing is stored", () => {
    // No sessionStorage in Node: it must fail closed, not throw.
    expect(landingPath()).toBe("/app");
  });
});

test.describe("affordability - a failed fee estimate is not a free one", () => {
  // The defect: gas was read as `query.data ? parse(...) : 0`, so when the
  // estimate failed it became 0, dropped out of the total, and the balance
  // check passed. The send then died on the unreachable node with viem's
  // "HTTP request failed". Against that version every case below returned
  // "ok", because there was no third state to return.
  test("gas that never arrived reads as unknown, not as zero", () => {
    expect(affordability({ balance: 3.11, spend: 3.045, gas: null })).toBe("unknown");
  });

  test("a balance just over the payout cannot also cover the deploy gas", () => {
    // The shape that had no working withdrawal: a balance a little over $3,
    // a $3 payout costing 3.045 after the ramp fee and the relay markup, and
    // a real deployment gas quote on top of that.
    expect(affordability({ balance: 3.11, spend: 3.045, gas: 0.08 })).toBe("short");
  });

  test("and it is affordable once the deploy is sponsored and gas is small", () => {
    expect(affordability({ balance: 3.11, spend: 3.045, gas: 0.02 })).toBe("ok");
  });

  test("covering it to the cent is ok, a cent over is short", () => {
    expect(affordability({ balance: 1, spend: 0.95, gas: 0.05 })).toBe("ok");
    expect(affordability({ balance: 1, spend: 0.96, gas: 0.05 })).toBe("short");
  });

  test("a NaN fee is unknown rather than quietly zero", () => {
    // parseFloat of a malformed response is how a zero used to sneak back in.
    expect(affordability({ balance: 5, spend: 1, gas: Number.NaN })).toBe("unknown");
  });

  test("totalRequired withholds a number it cannot compute", () => {
    expect(totalRequired(3.045, 0.02)).toBeCloseTo(3.065, 6);
    expect(totalRequired(3.045, null)).toBeNull();
  });
});
