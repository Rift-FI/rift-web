/**
 * React state for event markets.
 *
 * Reads are public and cheap, so they poll. Writes cost a passkey prompt
 * each, so they are explicit mutations and never fire on render.
 *
 * Polling intervals are chosen per endpoint rather than globally: the
 * market list barely changes, the order book changes constantly, and a
 * candle only closes once per interval. One shared number would either
 * hammer the list or show a stale book.
 */

import { useCallback, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { spotState } from "./client";
import { NET } from "./use-hyperliquid";
import { rpId } from "./submit";
import { withTradingKey } from "./trading-key";
import {
  book,
  candles,
  holdings,
  loadMarkets,
  placeOrder,
  roundPx,
  roundSz,
  type BookLevel,
  type Candle,
  type Holding,
  type Market,
  type Side,
} from "./outcomes";

/**
 * Pricing lives in ./outcomes with the rest of the venue maths, so the
 * unit tests can import it without dragging the React app in. Re-exported
 * here because the screens want one import for "markets".
 */
export { quoteSpend, roundPx, roundSz, type Quote } from "./outcomes";

/* ── reads ────────────────────────────────────────────────────────── */

export function useMarkets() {
  return useQuery<Market[]>({
    queryKey: ["hl", "outcomes", "markets", NET],
    queryFn: () => loadMarkets(NET),
    // Prices ride along with the list, so this is also the list's refresh.
    staleTime: 15_000,
    refetchInterval: 20_000,
  });
}

/** One market by key, from the same cached list the index page uses. */
export function useMarket(key: string | undefined) {
  const q = useMarkets();
  const market = useMemo(
    () => (key ? q.data?.find((m) => m.key === key) : undefined),
    [q.data, key],
  );
  return { ...q, market };
}

export function useBook(coin: string | undefined) {
  return useQuery<{ bids: BookLevel[]; asks: BookLevel[] }>({
    queryKey: ["hl", "outcomes", "book", NET, coin ?? ""],
    enabled: Boolean(coin),
    queryFn: () => book(NET, coin!),
    refetchInterval: 4_000,
  });
}

export type ChartRange = "1H" | "6H" | "1D" | "1W" | "1M";

const RANGE: Record<ChartRange, { interval: "1m" | "15m" | "1h" | "4h"; ms: number }> = {
  "1H": { interval: "1m", ms: 60 * 60 * 1000 },
  "6H": { interval: "1m", ms: 6 * 60 * 60 * 1000 },
  "1D": { interval: "15m", ms: 24 * 60 * 60 * 1000 },
  "1W": { interval: "1h", ms: 7 * 24 * 60 * 60 * 1000 },
  "1M": { interval: "4h", ms: 30 * 24 * 60 * 60 * 1000 },
};

/**
 * Which ranges a market can honestly offer, from how long it has left.
 *
 * The venue mints fifteen-minute price markets, and asking one of those
 * for hourly candles over a week returns a single bar -- which the chart
 * can only render as "no price history yet". The window has to be cut to
 * the market's own life or the chart is empty for a market that has been
 * trading briskly for twenty minutes.
 */
export function rangesFor(closesAt: number | undefined): ChartRange[] {
  const left = closesAt === undefined ? Infinity : closesAt - Date.now();
  if (left < 2 * 60 * 60 * 1000) return ["1H", "6H", "1D"];
  if (left < 2 * 24 * 60 * 60 * 1000) return ["6H", "1D", "1W"];
  return ["1D", "1W", "1M"];
}

/** The one to open on: the middle of what is offered. */
export const defaultRange = (closesAt: number | undefined): ChartRange => rangesFor(closesAt)[1];

export function useCandles(coin: string | undefined, range: ChartRange = "1W") {
  const { interval, ms } = RANGE[range];
  return useQuery<Candle[]>({
    queryKey: ["hl", "outcomes", "candles", NET, coin ?? "", range],
    enabled: Boolean(coin),
    queryFn: () => candles(NET, coin!, interval, ms),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

/** Shares held, straight from the venue. */
export function useHoldings(address: string | undefined) {
  return useQuery<Holding[]>({
    queryKey: ["hl", "outcomes", "holdings", NET, address ?? ""],
    enabled: Boolean(address),
    queryFn: () => holdings(NET, address!),
    refetchInterval: 15_000,
  });
}

/**
 * Spendable USDC on the venue's spot side. Shares are bought with spot
 * USDC, not perp margin, so this -- not account value -- is what gates a
 * trade. Showing perp value here was the old build's most confusing bug:
 * the balance read fine and every buy failed.
 */
export function useSpotUsdc(address: string | undefined) {
  return useQuery<number>({
    queryKey: ["hl", "outcomes", "spot-usdc", NET, address ?? ""],
    enabled: Boolean(address),
    queryFn: async () => {
      const st = await spotState(NET, address!);
      const usdc = (st.balances ?? []).find((b) => b.coin === "USDC");
      return Number(usdc?.total ?? 0);
    },
    refetchInterval: 15_000,
  });
}

/* ── positions ────────────────────────────────────────────────────── */

export interface Position extends Holding {
  market?: Market;
  /** The side held, so the screen can name it without re-deriving. */
  sideInfo?: Side;
  choiceLabel: string;
  /** Live mark, 0..1. Undefined when the venue quotes nothing. */
  mark?: number;
  /** size x mark, in USDC. */
  value?: number;
  /** value - cost. Undefined when unmarked, NOT zero. */
  pnl?: number;
}

/**
 * Holdings joined to the markets they belong to.
 *
 * A share with no matching market is still listed, with whatever the
 * venue knows: dropping it would hide real money from its owner.
 */
export function usePositions(address: string | undefined) {
  const holdingsQ = useHoldings(address);
  const marketsQ = useMarkets();

  const positions = useMemo<Position[]>(() => {
    const list = holdingsQ.data ?? [];
    const markets = marketsQ.data ?? [];
    return list.map((h) => {
      let market: Market | undefined;
      let sideInfo: Side | undefined;
      let choiceLabel = "";
      for (const m of markets) {
        const choice = m.choices.find((c) => c.outcome === h.outcome);
        if (!choice) continue;
        market = m;
        sideInfo = h.side === 0 ? choice.yes : choice.no;
        choiceLabel = choice.label;
        break;
      }
      const mark = sideInfo?.px;
      const value = mark === undefined ? undefined : h.size * mark;
      return {
        ...h,
        market,
        sideInfo,
        choiceLabel,
        mark,
        value,
        pnl: value === undefined ? undefined : value - h.cost,
      };
    });
  }, [holdingsQ.data, marketsQ.data]);

  const total = useMemo(() => {
    let value = 0;
    let cost = 0;
    let marked = true;
    for (const p of positions) {
      if (p.value === undefined) marked = false;
      value += p.value ?? 0;
      cost += p.cost;
    }
    return { value, cost, pnl: value - cost, marked };
  }, [positions]);

  return {
    positions,
    total,
    isLoading: holdingsQ.isLoading || marketsQ.isLoading,
    isError: holdingsQ.isError,
    refetch: holdingsQ.refetch,
  };
}

/** Shares of one outcome side held by this address. */
export function sharesHeld(positions: Position[], outcome: number, side: number): number {
  return positions.find((p) => p.outcome === outcome && p.side === side)?.size ?? 0;
}

/* ── pricing a trade ──────────────────────────────────────────────── */

/* ── writes ───────────────────────────────────────────────────────── */

export interface TradeArgs {
  outcome: number;
  side: number;
  isBuy: boolean;
  /** Shares. */
  sz: number;
  /** Limit price. For a buy this is the ceiling, for a sell the floor. */
  px: number;
}

/**
 * Place one order with the device key.
 *
 * Immediate-or-cancel, always: a resting order the user cannot see or
 * cancel from this screen would be a trap, and an unfilled IOC is a
 * clear "nothing happened" rather than a surprise fill tomorrow.
 */
export function useTrade(owner: string) {
  const qc = useQueryClient();
  const invalidate = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["hl"] });
  }, [qc]);

  return useMutation({
    mutationFn: (args: TradeArgs) =>
      withTradingKey({ owner, rpId: rpId() }, (wallet) =>
        placeOrder({
          wallet,
          net: NET,
          outcome: args.outcome,
          side: args.side,
          isBuy: args.isBuy,
          px: roundPx(args.px),
          sz: roundSz(args.sz),
          tif: "Ioc",
        }),
      ),
    onSuccess: invalidate,
  });
}
