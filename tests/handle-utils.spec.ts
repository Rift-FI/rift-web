import { test, expect } from "@playwright/test";
import {
  HANDLE_HOST,
  HANDLE_MAX,
  NOTE_MAX,
  PROBLEM_TEXT,
  handleLink,
  handleLinkWithAmount,
  handleShapeProblem,
  normalizeHandle,
} from "../src/lib/username";
import { counterpartyText, ledgerToPayment, paymentTitle, type LedgerEntry } from "../src/v2/lib/ledger-view";
import { handlePromptAllowedOn, shouldPromptForHandle } from "../src/v2/shell/handle-prompt-state";

/**
 * Unit tests for the Rift-handle helpers (Node, no browser).
 *
 * Two things are pinned here. First, the client's shape rules, which exist
 * only so typing feels instant and MUST agree with the server's — a client
 * that is laxer would promise a handle the server then refuses. Second, how a
 * Rift-to-Rift ledger row turns into an activity row, because the handle and
 * the note are the whole point of the feature and both arrive as optional
 * fields that an older backend will not send.
 */

test.describe("handle links", () => {
  test("the link is the handle, on the host we actually own", () => {
    expect(HANDLE_HOST).toBe("riftfi.com");
    expect(handleLink("amschel")).toBe("riftfi.com/@amschel");
  });

  test("a closed link carries the amount, and only the amount", () => {
    expect(handleLinkWithAmount("amschel", 25)).toBe("riftfi.com/@amschel?amount=25");
    expect(handleLinkWithAmount("amschel", "12.50")).toBe("riftfi.com/@amschel?amount=12.50");
  });

  test("an amount that needs escaping is escaped", () => {
    expect(handleLinkWithAmount("amschel", "1 000")).toBe("riftfi.com/@amschel?amount=1%20000");
  });
});

test.describe("normalizeHandle", () => {
  test("strips the @, trims and lowercases", () => {
    expect(normalizeHandle("  @Amschel ")).toBe("amschel");
    expect(normalizeHandle("@@amschel")).toBe("amschel");
    expect(normalizeHandle("CYNTHIA")).toBe("cynthia");
  });

  test("survives the values a text input can actually hold", () => {
    expect(normalizeHandle("")).toBe("");
    expect(normalizeHandle("@")).toBe("");
  });
});

test.describe("handleShapeProblem", () => {
  test("accepts the shapes the server accepts", () => {
    for (const ok of ["abc", "amschel", "a_b", "user2024", "a".repeat(HANDLE_MAX)]) {
      expect(handleShapeProblem(ok), ok).toBeNull();
    }
  });

  test("names each rejection the way the server names it", () => {
    expect(handleShapeProblem("ab")).toBe("too_short");
    expect(handleShapeProblem("a".repeat(HANDLE_MAX + 1))).toBe("too_long");
    expect(handleShapeProblem("1abc")).toBe("bad_start");
    expect(handleShapeProblem("_abc")).toBe("bad_start");
    expect(handleShapeProblem("ab-cd")).toBe("bad_shape");
    expect(handleShapeProblem("ab cd")).toBe("bad_shape");
    expect(handleShapeProblem("ab.cd")).toBe("bad_shape");
    expect(handleShapeProblem("a__b")).toBe("double_underscore");
    expect(handleShapeProblem("abc_")).toBe("trailing_underscore");
  });

  test("checks the normalised form, so a pasted @Name is judged fairly", () => {
    expect(handleShapeProblem("@Amschel")).toBeNull();
  });

  test("every problem it can return has wording to show", () => {
    const problems = ["too_short", "too_long", "bad_shape", "bad_start", "double_underscore", "trailing_underscore", "reserved", "taken"] as const;
    for (const p of problems) expect(PROBLEM_TEXT[p]?.length, p).toBeGreaterThan(0);
  });

  test("the note limit matches the server's", () => {
    expect(NOTE_MAX).toBe(140);
  });
});

test.describe("counterpartyText", () => {
  test("a handle beats everything else, including the address", () => {
    expect(counterpartyText({ username: "cynthia", address: "0x742d35Cc6634C0532925a3b844Bc454e4438f44e" })).toBe("@cynthia");
  });

  test("rails that are not Rift read exactly as before", () => {
    expect(counterpartyText({ till: "123456" })).toBe("Till 123456");
    expect(counterpartyText({ paybill: "888880" })).toBe("Paybill 888880");
    expect(counterpartyText({ phone: "254712345678" })).toBe("254712345678");
    expect(counterpartyText({ address: "0xabc" })).toBe("0xabc");
    expect(counterpartyText(null)).toBeNull();
  });

  test("a display name is better than nothing, but only as a fallback", () => {
    expect(counterpartyText({ displayName: "Cynthia Mwangi" })).toBe("Cynthia Mwangi");
    expect(counterpartyText({ username: "cynthia", displayName: "Cynthia Mwangi" })).toBe("@cynthia");
  });
});

const ROW = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id: "led_1",
  createdAt: "2026-12-06T10:00:00Z",
  type: "transfer_out",
  direction: "debit",
  status: "completed",
  amount: "12.5",
  token: "USDC",
  chain: "BASE",
  ...over,
});

test.describe("ledgerToPayment: Rift-to-Rift", () => {
  test("a sent payment names the handle and keeps the note", () => {
    const p = ledgerToPayment(
      ROW({
        counterparty: { address: "0x5C7e", username: "cynthia", displayName: "Cynthia Mwangi" },
        metadata: { riftToRift: true, note: "pizza 🍕" },
        txHash: "0xfeed",
      })
    );
    expect(p.title).toBe("Sent");
    expect(paymentTitle(p)).toBe("Sent to @cynthia");
    expect(p.handle).toBe("cynthia");
    expect(p.note).toBe("pizza 🍕");
    expect(p.counterparty).toBe("@cynthia");
    expect(p.direction).toBe("out");
    // "Rift", not "Wallet transfer · Base": the chain is noise between two
    // Rift users. It is still on the row for the receipt.
    expect(p.method).toBe("Rift");
    expect(p.chain).toBe("BASE");
    expect(p.txHash).toBe("0xfeed");
  });

  test("the received half reads from the other side", () => {
    const p = ledgerToPayment(
      ROW({
        type: "transfer_in",
        direction: "credit",
        counterparty: { username: "amschel" },
        metadata: { riftToRift: true, note: "rent" },
      })
    );
    expect(paymentTitle(p)).toBe("Received from @amschel");
    expect(p.direction).toBe("in");
    expect(p.kind).toBe("transfer");
  });

  test("a note with no handle still shows (an older row, or a plain send)", () => {
    const p = ledgerToPayment(ROW({ counterparty: { address: "0x5C7e" }, metadata: { note: "for the invoice" } }));
    expect(p.note).toBe("for the invoice");
    expect(p.handle).toBeNull();
    expect(paymentTitle(p)).toBe("Sent");
  });

  test("a non-string note is ignored rather than rendered", () => {
    const p = ledgerToPayment(ROW({ metadata: { note: { oops: true } } as any }));
    expect(p.note).toBeNull();
  });
});

test.describe("ledgerToPayment: everything else is untouched", () => {
  test("an ordinary on-chain send still names the chain", () => {
    const p = ledgerToPayment(ROW({ counterparty: { address: "0x5C7e2A9b1D3f4E6a8B0c2D4e6F8a0B2c4D6e8F0a" } }));
    expect(p.method).toBe("Wallet transfer · Base");
    expect(p.handle).toBeNull();
    expect(p.note).toBeNull();
  });

  test("a payout keeps its rail and its local currency", () => {
    const p = ledgerToPayment(
      ROW({
        type: "offramp",
        amount: "3.85",
        fiatAmount: 500,
        fiatCurrency: "KES",
        counterparty: { phone: "254712345678", accountName: "JANE WANJIRU" },
      })
    );
    expect(p.method).toBe("Mobile money");
    expect(p.currency).toBe("KES");
    expect(p.amount).toBe(500);
    expect(p.note).toBeNull();
  });

  test("a ledger row with no metadata at all does not throw", () => {
    const p = ledgerToPayment(ROW({ metadata: null, counterparty: null }));
    expect(p.note).toBeNull();
    expect(p.counterparty).toBeNull();
  });
});

/**
 * "Send 500 KES" on a rail that only moves USDC.
 *
 * The fiat figure is the sender's intent, carried in metadata so both people
 * read the same number. It must NEVER come from fiat_amount / fiat_currency:
 * those mean "fiat actually settled", which is an offramp, not this.
 */
test.describe("a Rift payment denominated in local currency", () => {
  const ROW = (over: Partial<LedgerEntry> = {}): LedgerEntry =>
    ({
      id: "led_1",
      createdAt: "2026-12-06T10:00:00Z",
      type: "transfer_out",
      direction: "debit",
      status: "completed",
      amount: "3.875969",
      token: "USDC",
      chain: "BASE",
      counterparty: { address: "0x5C7e", username: "cynthia" },
      metadata: { riftToRift: true, fiat: { currency: "KES", amount: "500" } },
      ...over,
    }) as LedgerEntry;

  test("reads in the currency the sender typed", () => {
    const p = ledgerToPayment(ROW());
    expect(p.amount).toBe(500);
    expect(p.currency).toBe("KES");
    expect(p.fiatIntent).toEqual({ currency: "KES", amount: 500 });
  });

  test("still knows the token amount that actually moved", () => {
    const p = ledgerToPayment(ROW());
    expect(p.amountUsd).toBe(3.875969);
    expect(p.token).toBe("USDC");
  });

  test("the fee stays in the token it was charged in", () => {
    const p = ledgerToPayment(ROW({ fee: "0.01", feeToken: undefined } as any));
    expect(p.feeCurrency).toBe("USDC");
  });

  test("an ordinary USDC Rift payment is untouched", () => {
    const p = ledgerToPayment(ROW({ metadata: { riftToRift: true } }));
    expect(p.fiatIntent).toBeNull();
    expect(p.currency).toBe("USDC");
    expect(p.amount).toBe(3.875969);
  });

  test("a junk intent is ignored rather than shown", () => {
    for (const bad of [{ currency: "KES" }, { amount: "500" }, { currency: "KES", amount: "0" }, { currency: 5, amount: "5" }]) {
      const p = ledgerToPayment(ROW({ metadata: { riftToRift: true, fiat: bad as any } }));
      expect(p.fiatIntent).toBeNull();
      expect(p.currency).toBe("USDC");
    }
  });

  /** An external send is not a Rift payment and carries no intent. */
  test("is only read for a Rift-to-Rift payment", () => {
    const p = ledgerToPayment(
      ROW({ counterparty: { address: "0x9999" }, metadata: { fiat: { currency: "KES", amount: "500" } } })
    );
    expect(p.fiatIntent).toBeNull();
    expect(p.currency).toBe("USDC");
  });
});

/**
 * The first-run username prompt's open/closed rule.
 *
 * Worth pinning away from a render because three of these branches are the
 * difference between a helpful nudge and a modal that covers the very form it
 * is asking you to fill in, or that fights the mandatory passkey gate for
 * focus on a brand-new account.
 */
test.describe("username prompt gating", () => {
  const BASE = {
    enabled: true,
    loading: false,
    username: null as string | null | undefined,
    needsPasskeySetup: false,
    dismissed: false,
    claimed: false,
    pathname: "/app",
  };

  test("asks a signed-in user with no username", () => {
    expect(shouldPromptForHandle(BASE)).toBe(true);
  });

  test("stays shut until the handle has actually loaded", () => {
    expect(shouldPromptForHandle({ ...BASE, loading: true })).toBe(false);
    // Loaded-with-none is `null`; not-loaded-yet is `undefined`. Conflating
    // them flashes the modal at every signed-in user on every open.
    expect(shouldPromptForHandle({ ...BASE, username: undefined })).toBe(false);
  });

  test("never asks someone who already has one", () => {
    expect(shouldPromptForHandle({ ...BASE, username: "acmetraders" })).toBe(false);
  });

  test("yields to the mandatory passkey gate", () => {
    expect(shouldPromptForHandle({ ...BASE, needsPasskeySetup: true })).toBe(false);
  });

  test("yields to the email nudge via enabled", () => {
    expect(shouldPromptForHandle({ ...BASE, enabled: false })).toBe(false);
  });

  test("not now and a finished claim both close it", () => {
    expect(shouldPromptForHandle({ ...BASE, dismissed: true })).toBe(false);
    expect(shouldPromptForHandle({ ...BASE, claimed: true })).toBe(false);
  });

  test("asks on the home screen the app opens on", () => {
    expect(handlePromptAllowedOn("/app")).toBe(true);
    expect(handlePromptAllowedOn("/app/")).toBe(true);
    expect(shouldPromptForHandle({ ...BASE, pathname: "/app" })).toBe(true);
  });

  /**
   * The bug this pins: a deny-list of pages-that-already-ask also let the
   * modal land on Send, so somebody who opened a payment link had to dismiss
   * a username prompt before they could pay. Four send tests caught it.
   */
  test("never interrupts a page the user navigated to on purpose", () => {
    for (const p of ["/app/send", "/app/settings", "/app/profile", "/app/payment-links", "/app/payments", "/app/add-funds", "/app/settings/devices"]) {
      expect(handlePromptAllowedOn(p)).toBe(false);
      expect(shouldPromptForHandle({ ...BASE, pathname: p })).toBe(false);
    }
  });
});
