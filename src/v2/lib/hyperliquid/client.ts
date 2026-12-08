/**
 * Hyperliquid HTTP API.
 *
 * Two endpoints: /info reads (unauthenticated, just an address) and
 * /exchange writes (an action plus a recovered signature).
 *
 * /exchange ANSWERS 200 ON FAILURE. A rejected action comes back as
 * {"status":"err","response":"..."} with an HTTP 200, and some accepted
 * ones carry per-item errors inside response.data.statuses. Treating the
 * status code as success is how a "sent" order turns out never to have
 * existed, so every write goes through `exchange()` which raises instead.
 */

import { apiBase, type HyperliquidNet } from "./config";
import type { SignedAction } from "./actions";

export class HyperliquidError extends Error {
  constructor(message: string, readonly body?: unknown) {
    super(message);
    this.name = "HyperliquidError";
  }
}

async function post<T>(net: HyperliquidNet, path: string, body: unknown): Promise<T> {
  const res = await fetch(apiBase(net) + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    // No cookies, no credentials: the signature is the whole auth.
    credentials: "omit",
  });
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    throw new HyperliquidError("Markets are not answering right now (" + res.status + ").", text.slice(0, 300));
  }
  if (!res.ok) {
    throw new HyperliquidError("Markets are not answering right now (" + res.status + ").", {
      path,
      parsed,
    });
  }
  return parsed as T;
}

/* ── reads ────────────────────────────────────────────────────────── */

export function info<T>(net: HyperliquidNet, body: Record<string, unknown>): Promise<T> {
  return post<T>(net, "/info", body);
}

export interface ClearinghouseState {
  marginSummary?: { accountValue?: string; totalRawUsd?: string };
  withdrawable?: string;
  assetPositions?: unknown[];
}

/** Perp-side balances. An account that has never been funded reads as zero. */
export function perpState(net: HyperliquidNet, user: string): Promise<ClearinghouseState> {
  return info<ClearinghouseState>(net, { type: "clearinghouseState", user });
}

export interface SpotState {
  balances?: { coin: string; token?: number; total: string; hold: string }[];
}

/** Spot-side balances, where bought assets actually sit. */
export function spotState(net: HyperliquidNet, user: string): Promise<SpotState> {
  return info<SpotState>(net, { type: "spotClearinghouseState", user });
}

/**
 * Whether the address is known to Hyperliquid at all. Useful because a
 * deposit is what creates the account, so "does it exist yet" is the
 * natural thing to poll after funding.
 */
export async function accountExists(net: HyperliquidNet, user: string): Promise<boolean> {
  const [perp, spot] = await Promise.all([perpState(net, user), spotState(net, user)]);
  const value = Number(perp.marginSummary?.accountValue ?? "0");
  const spotTotal = (spot.balances ?? []).reduce((a, b) => a + Number(b.total || 0), 0);
  return value > 0 || spotTotal > 0;
}

/* ── writes ───────────────────────────────────────────────────────── */

interface ExchangeOk {
  status: "ok";
  response?: { type?: string; data?: { statuses?: unknown[] } };
}

interface ExchangeErr {
  status: "err";
  response?: unknown;
}

/**
 * Submit a signed action. Raises on a logical failure even though the
 * HTTP status was 200, and surfaces per-item errors from
 * response.data.statuses, where a batch of orders reports one rejection
 * among successes.
 */
export async function exchange(
  net: HyperliquidNet,
  signed: SignedAction,
  extra?: { vaultAddress?: string | null; expiresAfter?: number | null },
): Promise<ExchangeOk> {
  const body: Record<string, unknown> = {
    action: signed.action,
    nonce: signed.nonce,
    signature: signed.signature,
  };
  if (extra?.vaultAddress) body.vaultAddress = extra.vaultAddress;
  if (extra?.expiresAfter !== undefined && extra?.expiresAfter !== null) {
    body.expiresAfter = extra.expiresAfter;
  }

  const result = await post<ExchangeOk | ExchangeErr>(net, "/exchange", body);
  if (!result || (result as ExchangeErr).status === "err") {
    const detail = (result as ExchangeErr)?.response;
    throw new HyperliquidError(
      typeof detail === "string" ? detail : "The market would not take that. Try again.",
      result,
    );
  }

  const statuses = (result as ExchangeOk).response?.data?.statuses ?? [];
  const failed = statuses
    .map((s) => {
      if (!s || typeof s !== "object") return null;
      const err = (s as { error?: unknown }).error;
      return err === undefined ? null : String(err);
    })
    .filter((e): e is string => e !== null);
  if (failed.length) throw new HyperliquidError(failed.join("; "), result);

  return result as ExchangeOk;
}

/* ── the account's own history ────────────────────────────────────── */

/** One point: when, and the amount as the venue writes it. */
export type HistoryPoint = [number, string];

export interface PortfolioWindow {
  /** Everything the account is worth, including money not on a market. */
  accountValueHistory: HistoryPoint[];
  /** Profit only. Zero at a deposit, because a deposit is not a gain. */
  pnlHistory: HistoryPoint[];
  vlm: string;
}

/**
 * What this account has been worth, and what it has made, over time.
 *
 * One call returns every window the venue keeps -- day, week, month,
 * allTime, and perp-only variants of each -- so the range buttons on
 * the chart switch between windows already in hand rather than asking
 * again. The perp-only series are ignored: a person's money here is on
 * both sides and splitting it would be answering a question nobody
 * asked.
 *
 * The series start at zero before the account was funded, which is
 * accurate and reads correctly: it is what they had here, which was
 * nothing.
 */
export function portfolio(
  net: HyperliquidNet,
  user: string,
): Promise<[string, PortfolioWindow][]> {
  return info(net, { type: "portfolio", user });
}

/** One market's day so far, as the venue summarises it in bulk. */
export interface SpotContext {
  coin: string;
  /** Dollars traded in the last 24h. "0" means nobody traded it. */
  dayNtlVlm: string;
  markPx: string;
  midPx: string | null;
  prevDayPx: string;
}

/**
 * Every tradeable thing on the venue and what it did today, in one call.
 *
 * This is the endpoint that makes "only list markets people trade"
 * affordable. Its name says spot, and the outcome sides of an event ARE
 * spot pairs here -- #628830 and friends appear in the same list as
 * PURR/USDC. On 2026-12-08 it returned 1201 contexts, 660 of them
 * outcome sides, in 932ms.
 *
 * Shaped as [meta, contexts]; only the contexts are wanted, and a shape
 * the venue has changed returns nothing rather than throwing, because
 * the caller's fallback is to list everything.
 */
export async function spotContexts(net: HyperliquidNet): Promise<SpotContext[]> {
  const raw = await info<unknown>(net, { type: "spotMetaAndAssetCtxs" });
  if (!Array.isArray(raw) || !Array.isArray(raw[1])) return [];
  return (raw[1] as SpotContext[]).filter((c) => c && typeof c.coin === "string");
}
