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
 * The "≈ 3.91 USDC" under the amount box. Two decimals, not six: this is a
 * sanity check a person reads in a second, and 3.908332 reads as precision
 * that the rate does not actually have. The exact figure is what gets sent
 * and it is on the receipt.
 */
export function formatApprox(n: number): string {
  return `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${TOKEN_CURRENCY}`;
}

export function formatMoney(n: number, currency: string): string {
  if (currency === TOKEN_CURRENCY) {
    return `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 })} USDC`;
  }
  return `${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${currency}`;
}
