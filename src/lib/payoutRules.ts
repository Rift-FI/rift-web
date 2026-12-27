/**
 * Pure rules for payouts to a country, read from the payout-countries row:
 * which token + network can fund it, the local-currency limits, and the
 * init errors (minimum / liquidity) turned into what the amount step shows.
 *
 * No React and no fetches here, so the money rules can be unit-tested.
 */

export interface OfframpAsset {
  token: string;
  chain: string;
}

export interface PayoutLimits {
  min?: number;
  max?: number;
}

const CHAIN_NAMES: Record<string, string> = {
  BASE: "Base",
  ARBITRUM: "Arbitrum",
  ETHEREUM: "Ethereum",
  POLYGON: "Polygon",
  CELO: "Celo",
};

/**
 * Can this token on this chain fund a payout to the country right now?
 * No `offrampAssets` on the row means no restriction (Kenya and the rest).
 */
export function assetAllowed(assets: OfframpAsset[] | undefined, token: string, chain: string): boolean {
  if (!assets || assets.length === 0) return true;
  const t = token.toUpperCase();
  const c = chain.toUpperCase();
  return assets.some((a) => a.token.toUpperCase() === t && a.chain.toUpperCase() === c);
}

function orList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

/** "Ghana payouts accept USDC on Base, Arbitrum or Polygon" (null when unrestricted). */
export function acceptedAssetsText(assets: OfframpAsset[] | undefined, countryName: string): string | null {
  if (!assets || assets.length === 0) return null;
  const byToken = new Map<string, string[]>();
  for (const a of assets) {
    const t = a.token.toUpperCase();
    const name = CHAIN_NAMES[a.chain.toUpperCase()] ?? a.chain;
    const list = byToken.get(t) ?? [];
    if (!list.includes(name)) list.push(name);
    byToken.set(t, list);
  }
  const parts = [...byToken.entries()].map(([t, chains]) => `${t} on ${orList(chains)}`);
  return `${countryName} payouts accept ${parts.join(", or ")}`;
}

/** The tighter of the row's limits and limits the server reported after an init. */
export function mergeLimits(a?: PayoutLimits, b?: PayoutLimits): PayoutLimits {
  const nums = (xs: (number | undefined)[]) => xs.filter((x): x is number => typeof x === "number" && Number.isFinite(x) && x > 0);
  const mins = nums([a?.min, b?.min]);
  const maxs = nums([a?.max, b?.max]);
  return {
    ...(mins.length ? { min: Math.max(...mins) } : {}),
    ...(maxs.length ? { max: Math.min(...maxs) } : {}),
  };
}

/**
 * Inline message for an amount outside the country's limits, or null.
 * `fmt` renders a local-currency amount ("GH₵ 6,250").
 */
export function limitError(amount: number, limits: PayoutLimits | undefined, countryName: string, fmt: (n: number) => string): string | null {
  if (!limits || !Number.isFinite(amount) || amount <= 0) return null;
  if (typeof limits.min === "number" && limits.min > 0 && amount < limits.min) {
    return `The least you can send to ${countryName} is ${fmt(limits.min)}.`;
  }
  if (typeof limits.max === "number" && limits.max > 0 && amount > limits.max) {
    return `The most you can send to ${countryName} right now is ${fmt(limits.max)}.`;
  }
  return null;
}

export interface PayoutInitProblem {
  kind: "below_min" | "unavailable" | "other";
  message: string;
  min?: number;
  max?: number;
}

/**
 * Read an init failure. The backend's message is what the user sees; the
 * code and min / max decide whether it is about the amount.
 */
export function payoutInitProblem(err: unknown): PayoutInitProblem {
  const e = (err && typeof err === "object" ? err : {}) as { message?: unknown; code?: unknown; details?: { min?: unknown; max?: unknown } };
  const message = typeof e.message === "string" && e.message ? e.message : "We couldn't get a quote. Try again.";
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
  const min = num(e.details?.min);
  const max = num(e.details?.max);
  if (e.code === "AMOUNT_BELOW_MINIMUM") return { kind: "below_min", message, ...(min !== undefined ? { min } : {}) };
  if (e.code === "SERVICE_UNAVAILABLE") return { kind: "unavailable", message, ...(max !== undefined ? { max } : {}) };
  return { kind: "other", message };
}

/**
 * An init ticket is usable until shortly before it expires (the passkey
 * prompt and finalize need time). An unknown expiry counts as fresh: the
 * backend refuses an expired ticket (410) and the review then re-quotes.
 */
export const QUOTE_SAFETY_MS = 20_000;
export function quoteFresh(expiresAtMs: number | undefined, now = Date.now()): boolean {
  if (typeof expiresAtMs !== "number" || !Number.isFinite(expiresAtMs)) return true;
  return expiresAtMs - QUOTE_SAFETY_MS > now;
}

/**
 * The numbers the review shows and the user approves must all be there.
 * A quote missing any of them is not shown as if it were complete.
 */
export function quoteComplete(q: { fiatAmount: number; feeFiat: number; totalDeductedFiat: number; transferAmount: number; exchangeRate: number }): boolean {
  const fin = (n: number) => typeof n === "number" && Number.isFinite(n);
  return fin(q.fiatAmount) && q.fiatAmount > 0 && fin(q.feeFiat) && q.feeFiat >= 0 && fin(q.totalDeductedFiat) && q.totalDeductedFiat > 0 && fin(q.transferAmount) && q.transferAmount > 0 && fin(q.exchangeRate) && q.exchangeRate > 0;
}

const PAYOUT_LIMIT_CODES = new Set(["AMOUNT_BELOW_MINIMUM", "SERVICE_UNAVAILABLE"]);

/**
 * Payout init refusals about the amount: below the corridor minimum (400) or
 * more than any provider can pay right now (503). The init route answers
 * `{ error: <message>, code, min?, max? }`; the wallet-error shape is
 * `{ error: <code>, message, details: { min?, max? } }`. Read both.
 */
export function payoutLimitInfo(b: Record<string, unknown>): { code: string; details?: { min?: number; max?: number; currency?: string } } | undefined {
  const code = [b.code, b.error].find((v): v is string => typeof v === "string" && PAYOUT_LIMIT_CODES.has(v));
  if (!code) return undefined;
  const d = (b.details && typeof b.details === "object" ? b.details : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const min = num(b.min) ?? num(d.min);
  const max = num(b.max) ?? num(d.max);
  const currency = typeof b.currency === "string" ? b.currency : typeof d.currency === "string" ? d.currency : undefined;
  const details = { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), ...(currency ? { currency } : {}) };
  return { code, ...(Object.keys(details).length ? { details } : {}) };
}

/** Mobile numbers with a fixed 9-digit national part, by currency. */
const PHONE_RULES: Record<string, { cc: string; country: string; example: string }> = {
  GHS: { cc: "233", country: "Ghana", example: "024 123 4567" },
  TZS: { cc: "255", country: "Tanzania", example: "0651 234 567" },
  RWF: { cc: "250", country: "Rwanda", example: "0788 123 456" },
};

/** The 9 national digits of a GHS / TZS / RWF mobile number, or null if it isn't one. */
export function nationalDigits(currency: string, phone: string): string | null {
  const rule = PHONE_RULES[currency];
  if (!rule) return null;
  let d = phone.replace(/\D/g, "");
  if (d.startsWith("00" + rule.cc)) d = d.slice(2 + rule.cc.length);
  else if (d.startsWith(rule.cc) && d.length === rule.cc.length + 9) d = d.slice(rule.cc.length);
  if (d.length === 10 && d.startsWith("0")) d = d.slice(1);
  return /^\d{9}$/.test(d) ? d : null;
}

/** Inline error for a mobile number in a country with a 9-digit rule, or null when fine / not checked. */
export function phoneError(currency: string, phone: string): string | null {
  const rule = PHONE_RULES[currency];
  if (!rule || !phone.trim()) return null;
  return nationalDigits(currency, phone) ? null : `Enter a ${rule.country} mobile number, e.g. ${rule.example}`;
}

export function phonePlaceholder(currency: string): string | undefined {
  return PHONE_RULES[currency]?.example;
}

/**
 * Paycrest payouts that fail are refunded by the provider on its own, back to
 * the wallet that paid. Nothing for the user to do, so the receipt says that.
 */
export function autoRefundMessage(payment: { kind?: string; status?: string; raw?: unknown }): string | null {
  const raw = payment.raw as { provider?: string | null } | undefined;
  if (payment.kind !== "payout" || String(raw?.provider ?? "").toLowerCase() !== "paycrest") return null;
  if (payment.status === "failed" || payment.status === "refunding" || payment.status === "expired") {
    return "This payout didn't go through. The money returns to your wallet automatically. You don't need to do anything.";
  }
  if (payment.status === "refunded") return "This payout didn't go through. The money is back in your wallet.";
  return null;
}
