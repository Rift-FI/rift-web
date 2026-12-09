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
 *
 * THE PLUMBING LIVES HERE, NOT ON THE SCREENS. The venue keeps two
 * wallets: bridge deposits land on one and shares are bought with the
 * other. That is an implementation detail of a venue nobody using this
 * has heard of, so the screens read ONE balance (`useMarketsCash`) and
 * call ONE action, and the shuffling between the two wallets happens
 * inside the mutation that needs it, in the same unlocked session, for
 * the same single passkey prompt.
 */

import { useCallback, useMemo } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { exchange, perpState, portfolio, spotContexts, spotState } from "./client";
import { NET, useTradingKey } from "./use-hyperliquid";
import { rpId } from "./submit";
import { listSealed, withTradingKey, type SealedTradingKey } from "./trading-key";
import { nonceNow, signUserAction, usdClassTransfer, withdraw3 } from "./actions";
import {
  book,
  candles,
  holdings,
  loadMarkets,
  placeOrder,
  quoteSell,
  measure,
  outcomeFills,
  roundPx,
  roundSz,
  ruleFor,
  settledOutcome,
  type BookLevel,
  type Candle,
  type Holding,
  type Market,
  type Measured,
  type Rule,
  type Settled,
  type Side,
  type Trade,
} from "./outcomes";

/**
 * Pricing lives in ./outcomes with the rest of the venue maths, so the
 * unit tests can import it without dragging the React app in. Re-exported
 * here because the screens want one import for "markets".
 */
export { quoteSpend, quoteSell, roundPx, roundSz, type Quote } from "./outcomes";

/** What the venue charges to move money off it, in dollars. */
export const TAKE_OUT_COST = 1;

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

/**
 * The same book, read at a pace a label can afford.
 *
 * Deliberately the same query key as `useBook`, so the two share one
 * cache entry: a badge on a card and the sheet quoting that same market
 * fetch once between them. React Query polls at the shortest interval
 * any live observer asks for, which lands exactly right -- four seconds
 * while a buy sheet is open and a number is moving under someone's
 * thumb, a minute when all that is mounted is a row of labels.
 *
 * `enabled` is how the list keeps this cheap: a card passes false until
 * it has been scrolled into view, so a hundred markets do not open a
 * hundred requests to decorate rows nobody has looked at.
 */
export function useExit(coin: string | undefined, enabled = true) {
  return useQuery<{ bids: BookLevel[]; asks: BookLevel[] }>({
    queryKey: ["hl", "outcomes", "book", NET, coin ?? ""],
    enabled: Boolean(coin) && enabled,
    queryFn: () => book(NET, coin!),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

/**
 * The history window, chosen from how long the market has left.
 *
 * There used to be five ranges and a line/candle switch above the chart.
 * Four controls over one line, for people who have never owned an
 * investment, existed because the venue has intervals. The window is now
 * picked for them: a market closing this afternoon gets the last six
 * hours, one closing next month gets the last month, and the caption says
 * which.
 */
export function windowFor(closesAt: number | undefined): {
  interval: "1m" | "15m" | "1h" | "4h";
  ms: number;
  caption: string;
} {
  const left = closesAt === undefined ? Infinity : closesAt - Date.now();
  if (left < 2 * 60 * 60 * 1000) {
    return { interval: "1m", ms: 6 * 60 * 60 * 1000, caption: "over the last few hours" };
  }
  if (left < 2 * 24 * 60 * 60 * 1000) {
    return { interval: "15m", ms: 24 * 60 * 60 * 1000, caption: "over the last day" };
  }
  if (left < 14 * 24 * 60 * 60 * 1000) {
    return { interval: "1h", ms: 7 * 24 * 60 * 60 * 1000, caption: "over the last week" };
  }
  return { interval: "4h", ms: 30 * 24 * 60 * 60 * 1000, caption: "over the last month" };
}

/**
 * Windows to fall back through, widest last, when the preferred one is
 * empty. Each is a real resolution the venue serves.
 */
const WIDER: [("1m" | "15m" | "1h" | "4h"), number][] = [
  ["1h", 7 * 24 * 60 * 60 * 1000],
  ["4h", 30 * 24 * 60 * 60 * 1000],
];

/**
 * The ranges someone can ask for by hand.
 *
 * The automatic window above is still the default and still right for
 * browsing: it picks the resolution from how long the market has left,
 * so nobody has to know what a four hour bar is. But a person with money
 * on a market asks a question browsing never does -- "what has it done
 * today" -- and on a question that settles in May, the automatic answer
 * is a month of four hour bars where a day is four pixels wide.
 *
 * So the control appears once you are holding, and not before. Three
 * ranges, named in days and weeks rather than in intervals.
 */
export type RangeId = "day" | "week" | "month";

export const RANGES: readonly {
  id: RangeId;
  label: string;
  interval: "1m" | "15m" | "1h" | "4h";
  ms: number;
}[] = [
  { id: "day", label: "Today", interval: "15m", ms: 24 * 60 * 60 * 1000 },
  { id: "week", label: "Week", interval: "1h", ms: 7 * 24 * 60 * 60 * 1000 },
  { id: "month", label: "Month", interval: "4h", ms: 30 * 24 * 60 * 60 * 1000 },
];

export function useCandles(
  coin: string | undefined,
  closesAt: number | undefined,
  /**
   * An explicit range, when the person picked one. It is NOT widened on
   * an empty answer: they asked what happened today, and quietly
   * answering with the month would be a different question wearing the
   * same label.
   */
  range?: RangeId,
) {
  const chosen = range ? RANGES.find((r) => r.id === range) : undefined;
  const auto = windowFor(closesAt);
  const interval = chosen?.interval ?? auto.interval;
  const ms = chosen?.ms ?? auto.ms;
  return useQuery<Candle[]>({
    queryKey: ["hl", "outcomes", "candles", NET, coin ?? "", interval, ms],
    enabled: Boolean(coin),
    /**
     * Ask for the window that suits the market, and if there is nothing to
     * draw, ask wider before concluding anything.
     *
     * Picking the window from how long a market has left is right for one
     * that trades: a question closing within the hour wants minutes, not a
     * month of four hour bars. But these books are thin and trade in
     * bursts, so a market whose last trade was yesterday has nothing at
     * all in the last six hours while having plenty in the last week.
     * Asking once and giving up told 3 markets in a sample of 40 that
     * nobody had ever traded them, when somebody had.
     *
     * The extra calls only happen when the first window is empty, and the
     * caption is computed from the bars themselves, so widening cannot
     * make the chart claim a span it is not showing.
     */
    queryFn: async () => {
      const preferred = await candles(NET, coin!, interval, ms);
      if (chosen || preferred.length >= 2) return preferred;
      for (const [wide, span] of WIDER) {
        if (wide === interval && span === ms) continue;
        const rows = await candles(NET, coin!, wide, span);
        if (rows.length >= 2) return rows;
      }
      return preferred;
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

/** Shares held, straight from the venue. */
/**
 * The address the venue knows this person by.
 *
 * NOT the Safe. The Safe is who they are in Rift; the venue has never
 * heard of it. Every balance, holding and fill at the venue belongs to
 * the trading EOA, because that is the address the bridge deposit
 * credits and the address whose signature the venue recovers.
 *
 * This translation is done here, at the bottom, rather than at the dozen
 * screens that ask for a balance. It was missing, and the write path had
 * it -- `openTradingAccount` deposits to `sealed.address` -- so money
 * went to the right place and then every screen looked for it at the
 * wrong one and printed $0.00. A deposit that lands correctly and shows
 * as nothing is the worst failure this product has, so the translation
 * belongs somewhere a new screen cannot forget it.
 *
 * Undefined while the record is still being read, which leaves the
 * queries disabled rather than firing them at the Safe.
 */
function useVenueAddress(owner: string | undefined): string | undefined {
  const { data: key } = useTradingKey(owner ?? "");
  return key?.address;
}

export function useHoldings(owner: string | undefined) {
  const address = useVenueAddress(owner);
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
export function useSpotUsdc(owner: string | undefined) {
  const address = useVenueAddress(owner);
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

/** Where a bridge deposit lands, before anything sweeps it. */
function useParkedUsdc(owner: string | undefined) {
  const address = useVenueAddress(owner);
  return useQuery<number>({
    queryKey: ["hl", "outcomes", "parked-usdc", NET, address ?? ""],
    enabled: Boolean(address),
    queryFn: async () => {
      const st = await perpState(NET, address!);
      return Number(st.marginSummary?.accountValue ?? 0);
    },
    refetchInterval: 15_000,
  });
}

export interface MarketsCash {
  /** Everything the person has as cash here. The ONLY number a screen shows. */
  cash: number;
  /** Already on the side a buy spends from. */
  ready: number;
  /** Landed, on the other side, swept by whatever action needs it. */
  parked: number;
}

/**
 * One cash balance.
 *
 * The screens used to show "Cash" and "Arriving" with a button between
 * them, because that is how the venue holds it. Nobody has an opinion
 * about which of a venue's two wallets their money sits in, and offering
 * them a button to move it between them invites them to form one. Both
 * are added up here and swept on demand, which is what Robinhood does
 * with its own second balance and what the savings products in this
 * market do with theirs.
 */
export function useMarketsCash(owner: string | undefined) {
  const ready = useSpotUsdc(owner);
  const parked = useParkedUsdc(owner);
  const r = ready.data ?? 0;
  const p = parked.data ?? 0;
  return {
    data:
      ready.data === undefined && parked.data === undefined
        ? undefined
        : ({ cash: r + p, ready: r, parked: p } satisfies MarketsCash),
    isLoading: ready.isLoading || parked.isLoading,
  };
}

/* ── positions ────────────────────────────────────────────────────── */

export interface Position extends Holding {
  market?: Market;
  /** The side held, so the screen can name it without re-deriving. */
  sideInfo?: Side;
  choiceLabel: string;
  /** What this position is called on screen, in one phrase. */
  label: string;
  /** Live mark, 0..1. Undefined when the venue quotes nothing. */
  mark?: number;
  /**
   * size x mark, in USDC. "About": the mark is the middle of the book and
   * a sale pays the near side of it, so every screen says "worth about".
   */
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
export function usePositions(owner: string | undefined) {
  const holdingsQ = useHoldings(owner);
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
        label: sideInfo?.label || choiceLabel || "this market",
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
    return { value, cost, pnl: marked ? value - cost : undefined, marked };
  }, [positions]);

  return {
    positions,
    total,
    isLoading: holdingsQ.isLoading || marketsQ.isLoading,
    isError: holdingsQ.isError,
    refetch: holdingsQ.refetch,
  };
}

/**
 * Every markets account stored in this browser.
 *
 * Owner-independent and local, which is the whole point: it is the one
 * answer that cannot flip with how the user record spells the Safe
 * address, needs no network, and is therefore what the screens ask
 * before concluding that somebody has no account.
 */
export function useDeviceAccounts() {
  return useQuery<SealedTradingKey[]>({
    queryKey: ["hl", "device-accounts"],
    queryFn: () => listSealed(),
    staleTime: 10_000,
  });
}

/* ── results ──────────────────────────────────────────────────────── */

export interface Entry extends Trade {
  /** The market's question, in the words the ticket used. */
  title?: string;
  /** The side traded, in the words it was bought under. */
  label?: string;
  /** How it settles, on a price market. */
  rule?: Rule;
  /**
   * The venue's permanent record, once the market has been deleted:
   * what it paid, and the price it settled on where the venue states
   * one. Absent while the market is still trading, because then the
   * live list is the better source and there is nothing to prove yet.
   */
  settled?: Settled;
}

export interface History {
  /** Everything, newest first. */
  entries: Entry[];
  /** Resolutions only: the answer to "the market closed, where is it". */
  results: Entry[];
  /** Money actually made or lost on closed positions, over the window. */
  realised: number;
  /** What was put in over the window, and what came back out. */
  spent: number;
  returned: number;
}

const EMPTY: History = { entries: [], results: [], realised: 0, spent: 0, returned: 0 };

/** How many deleted markets one history will look up names for. */
const MAX_NAMED = 60;

/**
 * This account's own trades.
 *
 * ONE read for the whole screen. Results, realised profit and the list
 * of trades are three views of the same fills, and splitting them into
 * three queries would let them disagree -- which is the exact failure
 * this is here to fix, where holdings said one thing and nothing else
 * said anything.
 *
 * It refetches on the same cadence as the holdings read because the two
 * have to agree: the moment a position leaves `usePositions` it should
 * appear here, and a gap between the two is a gap where the money looks
 * missing.
 */
export function useHistory(owner: string | undefined) {
  const address = useVenueAddress(owner);
  const q = useQuery<Trade[]>({
    queryKey: ["hl", "outcomes", "history", NET, address ?? ""],
    enabled: Boolean(address),
    queryFn: () => outcomeFills(NET, address!),
    staleTime: 20_000,
    refetchInterval: 20_000,
  });

  // Anything still trading is named by the list the screen already
  // loaded, for free. Only the markets that have since been deleted
  // cost a request each, and those are cached for the session.
  const marketsQ = useMarkets();
  const live = useMemo(() => {
    const by = new Map<number, { title: string; label: string; rule: Rule | null }>();
    for (const m of marketsQ.data ?? []) {
      for (const c of m.choices) {
        // The ANSWER's rule, not the card's: a ladder's rungs each carry
        // their own level, and the card's fields hold only the first.
        by.set(c.outcome, { title: m.title, label: c.label, rule: ruleFor(m, c) });
      }
    }
    return by;
  }, [marketsQ.data]);

  const needed = useMemo(() => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (const t of q.data ?? []) {
      if (seen.has(t.outcome) || live.has(t.outcome)) continue;
      seen.add(t.outcome);
      out.push(t.outcome);
      // A ceiling so one very heavy account cannot open a hundred
      // requests at once. Thirty days of trading is far short of this.
      if (out.length >= MAX_NAMED) break;
    }
    return out;
  }, [q.data, live]);

  /**
   * What each deleted market WAS, read back from the venue.
   *
   * A resolved market is deleted: by the time there is a result to
   * show, `outcomeMeta` no longer carries it and there is nowhere left
   * to read a title from. `settledOutcome` is the exception -- the
   * venue keeps every settled specification permanently -- so a result
   * can be named, and its rule stated, without this device having had
   * to write anything down beforehand.
   *
   * That matters more than it sounds: a remembered label only ever
   * names the markets THIS device happened to render while they were
   * live. Reading it back names all of them, on a new device, in a
   * cleared browser, and for trades made before this screen existed.
   *
   * One query per market rather than one for the list, so a new trade
   * costs exactly one request and every market already looked up is a
   * cache hit. Cached for the day on purpose: a settled market cannot
   * change.
   */
  const specs = useQueries({
    queries: needed.map((outcome) => ({
      queryKey: ["hl", "settled", NET, outcome],
      queryFn: () => settledOutcome(NET, outcome),
      staleTime: Infinity,
      gcTime: 24 * 60 * 60_000,
      retry: 1,
    })),
  });

  // `useQueries` hands back a fresh array every render, so the memo
  // below is keyed on what actually arrived rather than on its identity.
  const arrived = specs.map((r) => (r.data ? "1" : r.isPending ? "?" : "0")).join("");
  const gone = useMemo(() => {
    const by = new Map<number, Settled>();
    specs.forEach((r, i) => {
      if (r.data) by.set(needed[i], r.data);
    });
    return by;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needed, arrived]);

  const data = useMemo<History>(() => {
    const trades = q.data;
    if (!trades) return EMPTY;
    const entries: Entry[] = trades.map((t) => {
      const l = live.get(t.outcome);
      if (l) {
        return { ...t, title: l.title, label: l.label, ...(l.rule ? { rule: l.rule } : {}) };
      }
      const g = gone.get(t.outcome);
      if (!g) return { ...t };
      return {
        ...t,
        ...(g.title ? { title: g.title } : {}),
        label: g.sides[t.side] ?? g.sides[0],
        ...(g.rule ? { rule: g.rule } : {}),
        settled: g,
      };
    });
    let realised = 0;
    let spent = 0;
    let returned = 0;
    for (const e of entries) {
      realised += e.pnl;
      if (e.kind === "buy") spent += e.amount;
      else returned += e.amount;
    }
    return { entries, results: entries.filter((e) => e.kind === "settle"), realised, spent, returned };
  }, [q.data, live, gone]);

  return { ...data, isLoading: q.isLoading, isError: q.isError, refetch: q.refetch };
}

/**
 * What the underlying did at the moment a market was decided.
 *
 * Read only when somebody opens the proof, because it is one request
 * per settled market and nobody needs all of them at once. Cached hard:
 * the answer is a minute of history that happened and cannot change.
 */
export function useMeasured(rule: Rule | undefined) {
  return useQuery<Measured>({
    queryKey: ["hl", "measured", NET, rule?.coin ?? "", rule?.at ?? 0],
    enabled: Boolean(rule),
    queryFn: () => measure(NET, rule!),
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: 1,
  });
}

/** Shares of one outcome side held by this address. */
export function sharesHeld(positions: Position[], outcome: number, side: number): number {
  return positions.find((p) => p.outcome === outcome && p.side === side)?.size ?? 0;
}

/** The position in one market, if any, summed over its answers. */
export function positionsIn(positions: Position[], market: Market | undefined) {
  const mine = market
    ? positions.filter((p) => market.choices.some((c) => c.outcome === p.outcome))
    : [];
  let value = 0;
  let cost = 0;
  let marked = true;
  for (const p of mine) {
    if (p.value === undefined) marked = false;
    value += p.value ?? 0;
    cost += p.cost;
  }
  return { mine, value, cost, pnl: marked ? value - cost : undefined, marked };
}

/* ── writes ───────────────────────────────────────────────────────── */

export interface TradeArgs {
  outcome: number;
  side: number;
  isBuy: boolean;
  /** Shares. */
  sz: number;
  /** Limit price. For a buy this is the ceiling, for a sell the floor. */
  px: number;
  /**
   * Cash the buy needs. When the spendable side is short of it and the
   * other side has it, it is swept first, inside this same unlock.
   */
  needs?: number;
}

/**
 * Place one order with the device key.
 *
 * Immediate-or-cancel, always: a resting order the user cannot see or
 * cancel from this screen would be a trap, and an unfilled IOC is a
 * clear "nothing happened" rather than a surprise fill tomorrow.
 *
 * A buy may sweep first. `withTradingKey` reuses the unlocked session, so
 * the sweep and the order together still cost exactly one passkey prompt
 * -- which is the whole reason the user never has to know the sweep
 * happened.
 */
export function useTrade(owner: string) {
  const qc = useQueryClient();
  const ready = useSpotUsdc(owner);
  const parked = useParkedUsdc(owner);
  const invalidate = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["hl"] });
  }, [qc]);

  const spendable = ready.data ?? 0;
  const held = parked.data ?? 0;

  return useMutation({
    mutationFn: async (args: TradeArgs) => {
      const short = (args.needs ?? 0) - spendable;
      const sweep = args.isBuy && short > 0.004 ? Math.min(held, Math.ceil(short * 100) / 100) : 0;
      return withTradingKey({ owner, rpId: rpId() }, async (wallet) => {
        if (sweep > 0) {
          const signed = await signUserAction({
            wallet,
            net: NET,
            nonce: nonceNow(),
            ...usdClassTransfer(sweep.toFixed(2), false),
          });
          await exchange(NET, signed);
        }
        return placeOrder({
          wallet,
          net: NET,
          outcome: args.outcome,
          side: args.side,
          isBuy: args.isBuy,
          px: roundPx(args.px),
          sz: roundSz(args.sz),
          tif: "Ioc",
        });
      });
    },
    onSuccess: invalidate,
  });
}

/**
 * Sell one position back, whole.
 *
 * No size field. Someone who wants out wants out, and a quantity box is
 * the thing that makes getting out feel like an advanced action. The
 * price floor is a little under what the book walk already showed them,
 * so a book that moves between tap and fill cannot surprise them.
 */
export function useCashOut(owner: string) {
  const trade = useTrade(owner);
  return {
    ...trade,
    cashOut: (p: { outcome: number; side: number; size: number; floor: number }) =>
      trade.mutateAsync({
        outcome: p.outcome,
        side: p.side,
        isBuy: false,
        sz: Math.floor(p.size),
        px: p.floor * 0.98,
      }),
  };
}

/**
 * Take money back to the Rift wallet.
 *
 * The venue only pays out from one of its two wallets, so cash has to go
 * back there first. Done for them, in one action, inside one unlock,
 * rather than explained as two steps.
 */
export function useTakeOut(owner: string) {
  const qc = useQueryClient();
  const parked = useParkedUsdc(owner);
  const held = parked.data ?? 0;

  return useMutation({
    mutationFn: async (amount: string) => {
      const n = Number(amount);
      const need = Math.max(0, n - held);
      return withTradingKey({ owner, rpId: rpId() }, async (wallet) => {
        if (need > 0.004) {
          const moved = await signUserAction({
            wallet,
            net: NET,
            nonce: nonceNow(),
            ...usdClassTransfer(need.toFixed(2), true),
          });
          await exchange(NET, moved);
        }
        const out = await signUserAction({
          wallet,
          net: NET,
          nonce: nonceNow(),
          ...withdraw3(owner, amount),
        });
        await exchange(NET, out);
        return out;
      });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["hl"] }),
  });
}

export interface ExitAllResult {
  /** Positions sold. */
  sold: number;
  /** Positions nobody would buy, which are still held. */
  stuck: number;
  /** Dollars sent back to the wallet, or 0 when there was nothing to send. */
  sent: number;
}

/**
 * Sell everything and send it all back.
 *
 * The single most important action on these screens, because a product
 * that is easy to get into and fiddly to get out of is a trap. One tap,
 * one passkey prompt, and it reports what it could not do rather than
 * claiming a clean exit: a position with no bid cannot be sold at any
 * price, and saying otherwise would leave someone looking for money that
 * is still in a market.
 */
export function useExitAll(owner: string) {
  const qc = useQueryClient();
  const { positions } = usePositions(owner);

  return useMutation<ExitAllResult>({
    mutationFn: async () => {
      let sold = 0;
      let stuck = 0;
      await withTradingKey({ owner, rpId: rpId() }, async (wallet) => {
        for (const p of positions) {
          const size = Math.floor(p.size);
          if (size < 1) continue;
          let depth: { bids: BookLevel[]; asks: BookLevel[] } | null = null;
          try {
            depth = await book(NET, p.sideInfo?.coin ?? "");
          } catch {
            depth = null;
          }
          const q = depth ? quoteSell(depth.bids, size) : null;
          if (!q) {
            stuck += 1;
            continue;
          }
          try {
            await placeOrder({
              wallet,
              net: NET,
              outcome: p.outcome,
              side: p.side,
              isBuy: false,
              px: roundPx(q.worst * 0.98),
              sz: roundSz(size),
              tif: "Ioc",
            });
            sold += 1;
          } catch {
            stuck += 1;
          }
        }
      });

      // Re-read rather than trusting the sum: a partial fill is normal,
      // and withdrawing a number we computed instead of one the venue
      // confirms is how a withdrawal fails for the whole amount.
      await qc.invalidateQueries({ queryKey: ["hl"] });
      const [spot, perp] = await Promise.all([spotState(NET, owner), perpState(NET, owner)]);
      const spendable = Number(
        (spot.balances ?? []).find((b) => b.coin === "USDC")?.total ?? 0,
      );
      const parked = Number(perp.marginSummary?.accountValue ?? 0);
      const all = spendable + parked;
      if (all <= TAKE_OUT_COST) return { sold, stuck, sent: 0 };

      const amount = all.toFixed(2);
      await withTradingKey({ owner, rpId: rpId() }, async (wallet) => {
        if (spendable > 0.004) {
          const moved = await signUserAction({
            wallet,
            net: NET,
            nonce: nonceNow(),
            ...usdClassTransfer(spendable.toFixed(2), true),
          });
          await exchange(NET, moved);
        }
        const out = await signUserAction({
          wallet,
          net: NET,
          nonce: nonceNow(),
          ...withdraw3(owner, amount),
        });
        await exchange(NET, out);
      });
      return { sold, stuck, sent: Number(amount) };
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["hl"] }),
  });
}


/* ── the account's own curve ──────────────────────────────────────── */

/**
 * How far back the account chart looks.
 *
 * The venue keeps exactly these windows and returns all of them in one
 * answer, so switching is free and nothing is refetched.
 */
export type AccountRange = "day" | "week" | "month" | "allTime";

export const ACCOUNT_RANGES: readonly { id: AccountRange; label: string }[] = [
  { id: "day", label: "Today" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
  { id: "allTime", label: "All" },
];

export interface Curve {
  /** Everything this account is worth, money not on a market included. */
  value: { t: number; v: number }[];
  /** Profit alone. Flat across a deposit, because a deposit is not a gain. */
  profit: { t: number; v: number }[];
}

function points(raw: [number, string][] | undefined): { t: number; v: number }[] {
  return (raw ?? [])
    .map(([t, v]) => ({ t: Number(t), v: Number(v) }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
    .sort((a, z) => a.t - z.t);
}

/**
 * Every window of the account's history, keyed by range.
 *
 * Read for the venue account, not the Safe -- the same rule as every
 * other balance on these screens, and the one whose breach made a real
 * deposit read as zero.
 */
export function useAccountCurve(owner: string | undefined) {
  const address = useVenueAddress(owner);
  return useQuery<Partial<Record<AccountRange, Curve>>>({
    queryKey: ["hl", "portfolio", NET, address ?? ""],
    enabled: Boolean(address),
    staleTime: 30_000,
    refetchInterval: 60_000,
    queryFn: async () => {
      const raw = await portfolio(NET, address!);
      const out: Partial<Record<AccountRange, Curve>> = {};
      for (const [period, w] of raw ?? []) {
        // The perp-only twins of each window are a split this product
        // does not make: money here is on both sides at once.
        if (!ACCOUNT_RANGES.some((r) => r.id === period)) continue;
        out[period as AccountRange] = {
          value: points(w?.accountValueHistory),
          profit: points(w?.pnlHistory),
        };
      }
      return out;
    },
  });
}

/* ── markets people actually trade ───────────────────── */

/**
 * Which markets have been traded today, in one request.
 *
 * The venue quotes far more than it trades. On 2026-12-08 it quoted 660
 * outcome sides and only 368 of them had seen a single dollar change
 * hands that day; the median side had traded $14. A list that shows the
 * other half next to real markets is selling a door as a market: you
 * can walk in, and then there is nobody to sell to.
 *
 * THE FIRST VERSION OF THIS WAS THE BUG. It read one order book per
 * side -- 660 requests -- because spotMetaAndAssetCtxs looked like it
 * covered trading pairs and not outcomes. It covers both: 1201
 * contexts, 660 of them outcome sides, each carrying dayNtlVlm. The
 * sweep did not merely take seven seconds, it got rate limited, every
 * book came back as an error, every error counted as "cannot leave",
 * and the list rendered EMPTY for minutes. One request, under a second,
 * and no rate limit to hit.
 *
 * A market is listed only if EVERY answer on it has traded. Hiding the
 * market rather than the answer is the point: a person reads the
 * question, picks the side they believe, and the dead one is whichever
 * side that happens to be.
 *
 * Volume is a proxy for "somebody will buy this back", not a proof of
 * it. The proof is the book, which the market page and the ticket both
 * read live before anybody commits -- and which still labels a thin
 * answer as thin there. This filter only decides what is worth putting
 * in front of somebody.
 */
export function useTraded() {
  return useQuery<Set<string>>({
    queryKey: ["hl", "traded", NET],
    // Volume moves slowly and nothing is committed on the strength of
    // it, so a two minute old answer to "is this worth listing" is
    // free.
    staleTime: 2 * 60_000,
    gcTime: 10 * 60_000,
    queryFn: async () => {
      const ok = new Set<string>();
      for (const c of await spotContexts(NET)) {
        if (Number(c.dayNtlVlm) > 0) ok.add(c.coin);
      }
      return ok;
    },
  });
}

/**
 * True when every answer on this market has traded today.
 *
 * Unknown counts as yes. The old version had this the other way round,
 * reasoning that hiding a market is safer than offering a dead one --
 * which is true of one market and catastrophic for all of them. When
 * the volume read failed, "no" for everything emptied the entire app.
 * An app with a few thin markets in it is a worse app; an app with
 * nothing in it is a broken one.
 */
export function hasTraded(m: Market, ok: Set<string> | undefined): boolean {
  if (!ok) return true;
  return m.answers.length > 0 && m.answers.every((a) => ok.has(a.side.coin));
}
