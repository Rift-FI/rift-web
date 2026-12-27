import { test, expect } from "@playwright/test";
import {
  acceptedAssetsText,
  assetAllowed,
  autoRefundMessage,
  limitError,
  mergeLimits,
  nationalDigits,
  payoutInitProblem,
  payoutLimitInfo,
  phoneError,
  quoteComplete,
  quoteFresh,
  QUOTE_SAFETY_MS,
} from "../src/lib/payoutRules";
import { parseInstitutions } from "../src/hooks/data/use-rail-institutions";
import { FALLBACK_COUNTRIES, normalise } from "../src/v2/lib/countries-data";

/**
 * Unit tests (Node, no browser) for the payout rules behind Ghana / Tanzania
 * bank payouts, Rwanda, the per-country funding assets, limits and the
 * backend quote. Each of these fails silently in the UI: a wrong pair is
 * offered, an amount the provider will refuse is accepted, or a quote is
 * approved that the user never saw.
 */

const GHANA_ASSETS = [
  { token: "USDC", chain: "BASE" },
  { token: "USDC", chain: "ARBITRUM" },
  { token: "USDC", chain: "POLYGON" },
  { token: "USDC", chain: "ETHEREUM" },
];

test.describe("offrampAssets — only accepted token + network pairs fund a payout", () => {
  test("no list means no restriction (Kenya keeps every source)", () => {
    expect(assetAllowed(undefined, "USDT", "CELO")).toBe(true);
    expect(assetAllowed([], "USDT", "CELO")).toBe(true);
  });

  test("with a list, only those pairs pass, whatever the case", () => {
    expect(assetAllowed(GHANA_ASSETS, "USDC", "BASE")).toBe(true);
    expect(assetAllowed(GHANA_ASSETS, "usdc", "arbitrum")).toBe(true);
    expect(assetAllowed(GHANA_ASSETS, "USDT", "BASE")).toBe(false);
    expect(assetAllowed(GHANA_ASSETS, "USDC", "CELO")).toBe(false);
  });

  test("the accepted list in words", () => {
    expect(acceptedAssetsText(GHANA_ASSETS, "Ghana")).toBe("Ghana payouts accept USDC on Base, Arbitrum, Polygon or Ethereum");
    expect(acceptedAssetsText([{ token: "USDT", chain: "POLYGON" }], "Ghana")).toBe("Ghana payouts accept USDT on Polygon");
    expect(acceptedAssetsText([{ token: "USDC", chain: "BASE" }, { token: "USDT", chain: "BASE" }], "Tanzania")).toBe(
      "Tanzania payouts accept USDC on Base, or USDT on Base"
    );
    expect(acceptedAssetsText(undefined, "Kenya")).toBeNull();
  });
});

test.describe("limits — the amount step blocks what the country can't take", () => {
  const fmt = (n: number) => `GH₵ ${n.toLocaleString("en-US")}`;
  test("below the minimum and above the maximum", () => {
    expect(limitError(5, { min: 10, max: 6250 }, "Ghana", fmt)).toBe("The least you can send to Ghana is GH₵ 10.");
    expect(limitError(7000, { min: 10, max: 6250 }, "Ghana", fmt)).toBe("The most you can send to Ghana right now is GH₵ 6,250.");
  });
  test("inside the limits, no limits, or nothing typed: no message", () => {
    expect(limitError(10, { min: 10, max: 6250 }, "Ghana", fmt)).toBeNull();
    expect(limitError(6250, { min: 10, max: 6250 }, "Ghana", fmt)).toBeNull();
    expect(limitError(99999, undefined, "Ghana", fmt)).toBeNull();
    expect(limitError(0, { min: 10 }, "Ghana", fmt)).toBeNull();
  });
  test("a refused quote tightens the row's limits, never loosens them", () => {
    expect(mergeLimits({ min: 10, max: 6250 }, { max: 3000 })).toEqual({ min: 10, max: 3000 });
    expect(mergeLimits({ min: 10, max: 6250 }, { min: 1484 })).toEqual({ min: 1484, max: 6250 });
    expect(mergeLimits({ min: 10, max: 2000 }, { max: 3000 })).toEqual({ min: 10, max: 2000 });
    expect(mergeLimits(undefined, undefined)).toEqual({});
  });
});

test.describe("init refusals — the backend's message, with its numbers", () => {
  test("init-route shape: { error: message, code, min }", () => {
    const info = payoutLimitInfo({ success: false, error: "The least you can send to this country is 1,484 RWF", code: "AMOUNT_BELOW_MINIMUM", min: 1484, currency: "RWF" });
    expect(info).toEqual({ code: "AMOUNT_BELOW_MINIMUM", details: { min: 1484, currency: "RWF" } });
  });
  test("wallet-error shape: { error: code, message, details: { max } }", () => {
    const info = payoutLimitInfo({ error: "SERVICE_UNAVAILABLE", message: "The most you can send to this country right now is 6,250 GHS.", details: { max: 6250 } });
    expect(info).toEqual({ code: "SERVICE_UNAVAILABLE", details: { max: 6250 } });
  });
  test("503 without a max still reads as unavailable", () => {
    expect(payoutLimitInfo({ error: "No GHS payout provider…", code: "SERVICE_UNAVAILABLE" })).toEqual({ code: "SERVICE_UNAVAILABLE" });
  });
  test("other errors are not limit errors", () => {
    expect(payoutLimitInfo({ error: "Invalid recipient format" })).toBeUndefined();
  });
  test("problem kinds keep the backend message verbatim", () => {
    const vodacom = "The most you can send to Vodacom right now is 8,791 TZS. Send to Airtel Money, Halopesa, Tigo Pesa or a bank instead.";
    expect(payoutInitProblem({ message: vodacom, code: "SERVICE_UNAVAILABLE", details: { max: 8791 } })).toEqual({ kind: "unavailable", message: vodacom, max: 8791 });
    expect(payoutInitProblem({ message: "The least you can send to this country is 1,484 RWF", code: "AMOUNT_BELOW_MINIMUM", details: { min: 1484 } })).toEqual({
      kind: "below_min",
      message: "The least you can send to this country is 1,484 RWF",
      min: 1484,
    });
    expect(payoutInitProblem(new Error("boom"))).toEqual({ kind: "other", message: "boom" });
  });
});

test.describe("backend quote — the user approves numbers they saw", () => {
  const init = { fiatAmount: 1290, feeFiat: 20, totalDeductedFiat: 1310, transferAmount: 10.155039, exchangeRate: 129 };
  test("a complete quote", () => {
    expect(quoteComplete(init)).toBe(true);
  });
  test("a quote missing its fee or total is not shown as complete", () => {
    expect(quoteComplete({ ...init, feeFiat: NaN })).toBe(false);
    expect(quoteComplete({ ...init, totalDeductedFiat: NaN })).toBe(false);
    expect(quoteComplete({ ...init, transferAmount: 0 })).toBe(false);
  });
  test("a quote about to expire is refreshed before the passkey prompt", () => {
    const now = 1_000_000;
    expect(quoteFresh(now + QUOTE_SAFETY_MS + 1, now)).toBe(true);
    expect(quoteFresh(now + QUOTE_SAFETY_MS - 1, now)).toBe(false);
    expect(quoteFresh(now - 1, now)).toBe(false);
  });
});

test.describe("phone numbers — 9 national digits (Ghana, Tanzania, Rwanda)", () => {
  test("Rwanda: local, international and bare forms", () => {
    expect(nationalDigits("RWF", "0788 123 456")).toBe("788123456");
    expect(nationalDigits("RWF", "+250 788 123 456")).toBe("788123456");
    expect(nationalDigits("RWF", "00250788123456")).toBe("788123456");
    expect(nationalDigits("RWF", "788123456")).toBe("788123456");
  });
  test("too short or too long is refused with an example", () => {
    expect(phoneError("RWF", "0788 123")).toBe("Enter a Rwanda mobile number, e.g. 0788 123 456");
    expect(phoneError("GHS", "02412345678")).toBe("Enter a Ghana mobile number, e.g. 024 123 4567");
    expect(phoneError("TZS", "0651234567")).toBeNull();
    expect(phoneError("GHS", "+233241234567")).toBeNull();
  });
  test("other countries are not checked here", () => {
    expect(phoneError("KES", "123")).toBeNull();
    expect(phoneError("RWF", "")).toBeNull();
  });
});

test.describe("bank list (GET /v1/rails/{CUR}/institutions?type=bank)", () => {
  test("keeps name + code rows, sorted by name", () => {
    const rows = parseInstitutions({
      institutions: [
        { name: "GCB Bank", code: "GCBLGHAC" },
        { name: "Absa Bank Ghana", code: "BARCGHAC" },
        { name: "No code" },
        null,
      ],
    });
    expect(rows).toEqual([
      { name: "Absa Bank Ghana", code: "BARCGHAC" },
      { name: "GCB Bank", code: "GCBLGHAC" },
    ]);
    expect(parseInstitutions({})).toEqual([]);
  });
});

test.describe("payout countries row", () => {
  test("Rwanda is offered (payout only) and keeps limits, assets and provider", () => {
    const row = normalise({
      country: "Rwanda",
      currency: "RWF",
      phoneCode: "250",
      rails: { mobile: ["MTN", "Airtel Money"], bank: false },
      onrampActive: false,
      payoutProvider: "paycrest",
      limits: { min: 1484, max: 2_000_000 },
      offrampAssets: [{ token: "usdc", chain: "base" }],
    });
    expect(row).toMatchObject({
      currency: "RWF",
      onrampActive: false,
      offrampActive: true,
      payoutProvider: "paycrest",
      limits: { min: 1484, max: 2_000_000 },
      offrampAssets: [{ token: "USDC", chain: "BASE" }],
      rails: { mobile: ["MTN", "Airtel Money"], bank: false },
    });
  });
  test("no offrampAssets on the row stays unrestricted", () => {
    const row = normalise({ country: "KE", currency: "KES", rails: { mobile: ["Safaricom"], bank: true } });
    expect(row?.offrampAssets).toBeUndefined();
    expect(row?.limits).toBeUndefined();
  });
  test("fallback list has Ghana and Rwanda, and Tanzania banks", () => {
    const by = (c: string) => FALLBACK_COUNTRIES.find((r) => r.currency === c);
    expect(by("GHS")?.rails).toMatchObject({ mobile: ["MTN", "AirtelTigo", "Telecel"], bank: true });
    expect(by("RWF")?.rails).toMatchObject({ mobile: ["MTN", "Airtel Money"], bank: false });
    expect(by("TZS")?.rails.bank).toBe(true);
  });
});

test.describe("failed Paycrest payouts are refunded by the provider", () => {
  test("says the money comes back on its own", () => {
    expect(autoRefundMessage({ kind: "payout", status: "failed", raw: { provider: "paycrest" } })).toMatch(/returns to your wallet automatically/);
    expect(autoRefundMessage({ kind: "payout", status: "refunded", raw: { provider: "paycrest" } })).toBe("This payout didn't go through. The money is back in your wallet.");
  });
  test("not for Pretium, and not for payouts that went through", () => {
    expect(autoRefundMessage({ kind: "payout", status: "failed", raw: { provider: "pretium" } })).toBeNull();
    expect(autoRefundMessage({ kind: "payout", status: "completed", raw: { provider: "paycrest" } })).toBeNull();
  });
});

test.describe("keyboard inset (visualViewport)", () => {
  test("the part of the screen the keyboard covers", async () => {
    const { keyboardInset } = await import("../src/v2/lib/visual-viewport");
    expect(keyboardInset(844, { height: 844, offsetTop: 0 })).toBe(0);
    expect(keyboardInset(844, { height: 500, offsetTop: 0 })).toBe(344);
    expect(keyboardInset(844, { height: 500, offsetTop: 40 })).toBe(304);
    expect(keyboardInset(844, null)).toBe(0);
  });
});
