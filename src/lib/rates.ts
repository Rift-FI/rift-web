/**
 * Local-currency rates for a Rift-to-Rift payment.
 *
 * A Rift payment always moves USDC on Base. But somebody in Nairobi thinks in
 * shillings: they want to send "50", meaning fifty bob, not fifty dollars. So
 * the amount box takes a currency, and we convert to the USDC that actually
 * moves.
 *
 *   usdc = fiatAmount / offramp
 *
 * The OFFRAMP side, not onramp: offramp is what the receiver would actually
 * get if they cashed out, so "I sent you 50 KES" is a promise that survives
 * them withdrawing it. Using the onramp (buy) rate would quietly send ~5%
 * less than the number on screen.
 *
 * GET /v1/rates is public and deliberately unauthenticated — no bearer and NO
 * x-api-key. A resolved project flips corsMiddlewareForV1 from reflecting the
 * origin to the project's known_origins, and this is also read on the public
 * pay page by people who do not have Rift yet.
 */
import { getApiBase } from "./apiBase";

export interface RateRow {
  currency: string;
  onramp: number | null;
  offramp: number | null;
  offrampAvailable?: boolean;
}

export interface Rates {
  base: string;
  defaultCurrency: string | null;
  detectedCountry: string | null;
  currencies: RateRow[];
}

/** The token itself, offered alongside the fiat currencies. */
export const TOKEN_CURRENCY = "USDC";

export async function fetchRates(): Promise<Rates> {
  const res = await fetch(`${getApiBase()}/v1/rates`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error("Couldn't load exchange rates.");
  return (await res.json()) as Rates;
}

/** Only currencies we can actually quote, in the order the server sent them. */
export function quotable(r: Rates | undefined): RateRow[] {
  if (!r) return [];
  return r.currencies.filter((c) => typeof c.offramp === "number" && c.offramp > 0 && c.offrampAvailable !== false);
}

export function rateFor(r: Rates | undefined, currency: string): number | null {
  if (currency === TOKEN_CURRENCY) return 1;
  const hit = quotable(r).find((c) => c.currency === currency);
  return hit?.offramp ?? null;
}

/**
 * Fiat → the USDC that will actually move. `null` when there is no rate, so
 * a caller can never silently send an unconverted number.
 */
export function toUsdc(amount: string | number, currency: string, r: Rates | undefined): number | null {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (currency === TOKEN_CURRENCY) return n;
  const rate = rateFor(r, currency);
  if (!rate) return null;
  // 6dp is USDC's own precision; more would be dropped on chain anyway.
  return Math.round((n / rate) * 1e6) / 1e6;
}

/** USDC → fiat, for showing a balance in the currency being typed. */
export function fromUsdc(usdc: number, currency: string, r: Rates | undefined): number | null {
  if (currency === TOKEN_CURRENCY) return usdc;
  const rate = rateFor(r, currency);
  if (!rate) return null;
  return Math.round(usdc * rate * 100) / 100;
}

/**
 * The typed amount, re-denominated when the currency picker changes.
 *
 * Without this the picker changed the UNIT and left the NUMBER: "2000" picked
 * in KES stayed "2000" when switched to USDC, which is about 129x what the
 * person meant to send. The old "we can't convert KES right now, try USDC"
 * error invited exactly that switch.
 *
 * Returns "" when the value cannot be carried across honestly - a cleared box
 * asks for a number again, which is safe; a stale number is not. The caller
 * must apply the result even when it is empty.
 */
export function redenominate(
  amount: string,
  from: string,
  to: string,
  r: Rates | undefined
): string {
  if (!amount.trim() || from === to) return amount;
  const usdc = toUsdc(amount, from, r);
  if (usdc === null) return "";
  if (to === TOKEN_CURRENCY) {
    // Trailing zeros trimmed: "15.50" is right, "15.500000" is noise.
    return String(Math.round(usdc * 1e6) / 1e6);
  }
  const out = fromUsdc(usdc, to, r);
  return out === null ? "" : String(out);
}

/**
 * The biggest amount, in `currency`, that still converts to <= `maxUsdc`.
 *
 * fromUsdc rounds to the nearest cent, so it rounds UP half the time: the
 * figure the Max button produced converted back to MORE USDC than the balance
 * could cover, and the only thing standing between the user and a failed
 * transfer was an error message on the amount they had just been handed.
 * Stepping down to the cent below keeps Max sendable.
 */
export function maxInCurrency(maxUsdc: number, currency: string, r: Rates | undefined): number | null {
  const n = fromUsdc(maxUsdc, currency, r);
  if (n === null) return null;
  if (currency === TOKEN_CURRENCY) return n;
  const back = toUsdc(n, currency, r);
  if (back !== null && back <= maxUsdc) return n;
  const stepped = Math.round((n - 0.01) * 100) / 100;
  return stepped > 0 ? stepped : 0;
}

/**
 * The "≈ 3.91 USDC" under the amount box. Two decimals, not six: this is a
 * sanity check a person reads in a second, and 3.908332 reads as precision
 * that the rate does not actually have. The exact figure is what gets sent
 * and it is on the receipt.
 */
export function formatApprox(n: number): string {
  return `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${TOKEN_CURRENCY}`;
}

/**
 * The currency to pre-select in an amount box.
 *
 * Only ever a local currency when the server actually knows where the caller
 * is. GET /rates falls back to KES when its IP lookup fails, which is fine as
 * a display default but not for the box somebody types a payment into:
 * someone in Lagos whose IP did not resolve would find KES pre-selected and
 * type 5000 meaning naira, sending about 12x what they meant. USDC is never
 * ambiguous, so it is what we fall back to.
 */
export function localCurrency(r: Rates | undefined): string {
  if (!r || !r.detectedCountry) return TOKEN_CURRENCY;
  const c = r.defaultCurrency;
  return c && rateFor(r, c) ? c : TOKEN_CURRENCY;
}

/**
 * A currency code off a URL, or null.
 *
 * One rule for every entry point - the public pay page, the send screen and a
 * pasted link all used to apply their own, so the same link could mean three
 * different things depending on how it was opened. Shape-checked rather than
 * trusted: these arrive on links anyone can hand-edit, and whatever comes out
 * is rendered as the amount somebody is about to pay.
 *
 * USDC returns null because a link without a currency already means USDC; the
 * caller supplies that default itself.
 */
export function parseCurrencyParam(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const c = raw.trim().toUpperCase();
  return /^[A-Z]{3,5}$/.test(c) && c !== TOKEN_CURRENCY ? c : null;
}

export function formatMoney(n: number, currency: string): string {
  if (currency === TOKEN_CURRENCY) {
    return `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 })} USDC`;
  }
  return `${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${currency}`;
}
