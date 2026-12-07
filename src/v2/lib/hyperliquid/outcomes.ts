/**
 * Event markets.
 *
 * A market asks a question and sells two sides of the answer. Each side
 * is a share that settles at 1 USDC if it happens and 0 if it does not,
 * so the price IS the probability and the most anyone can lose is what
 * they paid. That is the whole reason this is the instrument we put in
 * front of people rather than perps: no leverage, no liquidation, no
 * funding draining a position that is merely waiting.
 *
 * Shapes, which the venue distinguishes and the UI has to as well:
 *
 *   binary  one question, Yes and No. "BTC above 90000 at 21:00".
 *   multi   one question, several named answers, each with its own Yes
 *           and No book. "2026/27 Premier League winner" with a side per
 *           club. Chances across the named answers do NOT sum to 1,
 *           because each is an independent book and there is a fallback
 *           answer for "none of these".
 *
 * Identifiers, from the venue's documented encoding:
 *
 *   encoding = outcome * 10 + side        side 0 = Yes/first, 1 = No
 *   info coin   = "#<encoding>"           l2Book, candles, allMids
 *   order asset = 100_000_000 + encoding  the `a` field on an order
 *   balance coin = "+<encoding>"          spotClearinghouseState
 *
 * Titles are composed the way the venue composes its own: a template
 * carries "{competition} {stage}: {participantA} v {participantB}" and
 * the market's description carries the fields. We interpolate rather
 * than inventing our own wording, so a market reads the same here as
 * everywhere else it is quoted.
 */

import type { Wallet } from "ethers";
import { signL1Action, nonceNow } from "./actions";
import type { HyperliquidNet } from "./config";

const MAINNET = "https://api.hyperliquid.xyz";
const TESTNET = "https://api.hyperliquid-testnet.xyz";

export function apiBase(net: HyperliquidNet): string {
  return net === "Testnet" ? TESTNET : MAINNET;
}

/* ── identifiers ──────────────────────────────────────────────────── */

export const YES = 0;
export const NO = 1;

export const encodingFor = (outcome: number, side: number) => outcome * 10 + side;
export const coinFor = (outcome: number, side: number) => "#" + encodingFor(outcome, side);
export const assetIdFor = (outcome: number, side: number) => 100_000_000 + encodingFor(outcome, side);
export const balanceCoinFor = (outcome: number, side: number) => "+" + encodingFor(outcome, side);

/** The outcome a balance coin or info coin refers to. */
export function outcomeFromCoin(coin: string): { outcome: number; side: number } | null {
  const m = /^[#+](\d+)$/.exec(coin);
  if (!m) return null;
  const enc = Number(m[1]);
  return { outcome: Math.floor(enc / 10), side: enc % 10 };
}

/* ── raw venue shapes ─────────────────────────────────────────────── */

interface RawOutcome {
  outcome: number;
  name: string;
  description: string;
  sideSpecs: { name: string }[];
  quoteToken: string;
  venue?: string;
  deployerFeeScale?: string;
}

interface RawQuestion {
  question: number;
  name: string;
  description: string;
  fallbackOutcome: number;
  namedOutcomes: number[];
  settledNamedOutcomes: number[];
}

interface RawTemplate {
  id: string;
  name: string;
  role: unknown;
}

/* ── parsing ──────────────────────────────────────────────────────── */

/** `a:1|b:two` -> { a: "1", b: "two" }. Values may contain colons. */
export function parseDescription(desc: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (desc || "").split("|")) {
    const i = part.indexOf(":");
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

/** `20261208-1745` -> epoch ms, treated as UTC. */
export function parseVenueTime(s: string | undefined): number | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(s ?? "");
  if (!m) return undefined;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
}

const templateId = (name: string) => (name || "").replace(/^template:/, "");

/**
 * Fill `{field}` placeholders. A field the description does not carry is
 * dropped along with the space before it, rather than left as a literal
 * brace, so a partial record degrades to a shorter title instead of a
 * broken one.
 */
export function fillTemplate(tpl: string, fields: Record<string, string>): string {
  return (tpl || "")
    .replace(/\s*\{(\w+)\}/g, (whole, key: string) => {
      const v = fields[key];
      if (v === undefined) return "";
      return (whole.startsWith(" ") ? " " : "") + prettyField(key, v);
    })
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * A venue timestamp, as a reader wants it.
 *
 * The clock is dropped when the market settles at midnight UTC, which is
 * most of them. Rendered in local time, that midnight becomes "Dec 31,
 * 3:00 AM" in Nairobi and "Dec 30, 7:00 PM" in New York -- a precise
 * looking time that means nothing, and two markets a day apart that read
 * as the same one. A date is both shorter and more honest.
 */
function prettyTime(value: string): string | null {
  const t = parseVenueTime(value);
  if (t === undefined) return null;
  const d = new Date(t);
  const midnightUtc = d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    ...(midnightUtc ? {} : { hour: "numeric", minute: "2-digit" }),
  });
}

/** Thousands separators. "120000" in a headline reads as 1200 at a glance. */
function prettyNumber(value: string): string | null {
  if (!/^-?\d{4,}(\.\d+)?$/.test(value)) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n.toLocaleString(undefined, { maximumFractionDigits: 8 });
}

function prettyField(key: string, value: string): string {
  if (key === "time" || key === "dateTime" || key === "expiry" || key === "scheduledStart") {
    const t = prettyTime(value);
    if (t) return t;
  }
  // "xyz:SP500" is a venue-internal name; people read "SP500".
  if (key === "perp") return value.replace(/^[a-z]+:/, "");
  // A strike or a level, which is the number the whole question turns on.
  // Truncated on a phone, an unseparated "120000" reads as "1200..." --
  // not merely ugly, a different number.
  return prettyNumber(value) ?? value;
}

/* ── categories ───────────────────────────────────────────────────── */

export type Category = "Sports" | "Crypto" | "Stocks" | "Economy" | "Other";

export const CATEGORIES: Category[] = ["Sports", "Crypto", "Stocks", "Economy", "Other"];

function categorise(templateName: string, fields: Record<string, string>): Category {
  const id = templateId(templateName);
  if (/^sports/i.test(id) || fields.sport) return "Sports";
  if (/^policyRate/i.test(id) || fields.institution) return "Economy";
  const perp = fields.perp ?? fields.instrument ?? fields.shortName ?? "";
  // Builder dexes prefix their markets; those carry the equities and
  // commodities, while the bare names are crypto on the main book.
  if (/^xyz:/.test(fields.perp ?? "")) return "Stocks";
  if (perp) return "Crypto";
  return "Other";
}

/* ── the model the UI uses ────────────────────────────────────────── */

export interface Side {
  outcome: number;
  side: number;
  coin: string;
  assetId: number;
  label: string;
  /** 0..1, and also the probability. Undefined when nothing is quoted. */
  px?: number;
}

export interface Choice {
  outcome: number;
  label: string;
  yes: Side;
  no: Side;
  /** Price of Yes, i.e. the implied chance. */
  chance?: number;
}

export interface Market {
  key: string;
  kind: "binary" | "multi";
  title: string;
  category: Category;
  /** Scheduled start or expiry, whichever the market carries. */
  startsAt?: number;
  closesAt?: number;
  venue: string;
  /** Multiplies the venue's base trading fee for this market. */
  feeScale: number;
  choices: Choice[];
  /** Raw fields, for the detail screen to show provenance. */
  fields: Record<string, string>;
  templateId: string;
}

async function info<T>(net: HyperliquidNet, body: unknown): Promise<T> {
  const res = await fetch(apiBase(net) + "/info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error("market data unavailable (" + res.status + ")");
  return res.json() as Promise<T>;
}

/**
 * A market nobody is making, which the venue still quotes.
 *
 * `allMids` reports the midpoint of the book. When no one has posted a
 * real quote the book is a token pair -- bid 0.00031, ask 0.99969 -- and
 * the midpoint of that is exactly 0.5 on BOTH sides. Measured against the
 * live venue on 2026-12-08: 80 of 316 quoted outcomes, a quarter of the
 * list, every one of them with a bid/ask spanning the whole 0-1 range.
 *
 * Shown as written that reads "50% chance", which is not a cautious
 * estimate but an invented one, on exactly the markets where the only
 * available fill is ~0.9997 -- pay a dollar to win a dollar. So they are
 * dropped rather than displayed, and the heuristic is the one thing the
 * midpoint can actually tell us: both sides at exactly 0.5.
 *
 * A genuinely balanced market prices as 0.5036/0.4964, not as two exact
 * halves, so the cost of being wrong here is at most one hidden card.
 */
function unpriced(outcome: number, mids: Record<string, string>): boolean {
  const yes = mids[coinFor(outcome, YES)];
  const no = mids[coinFor(outcome, NO)];
  return Number(yes) === 0.5 && Number(no) === 0.5;
}

function sideOf(
  outcome: number,
  side: number,
  label: string,
  mids: Record<string, string>,
): Side {
  const coin = coinFor(outcome, side);
  const raw = mids[coin];
  return {
    outcome,
    side,
    coin,
    assetId: assetIdFor(outcome, side),
    label,
    px: raw === undefined ? undefined : Number(raw),
  };
}

/** Side labels can themselves be templated, e.g. "{shortNameA}". */
function sideLabels(raw: RawOutcome, fields: Record<string, string>): [string, string] {
  const a = raw.sideSpecs?.[0]?.name ?? "Yes";
  const b = raw.sideSpecs?.[1]?.name ?? "No";
  return [
    fillTemplate(templateId(a), fields) || templateId(a),
    fillTemplate(templateId(b), fields) || templateId(b),
  ];
}

/* ── strike ladders ───────────────────────────────────────────────── */

/**
 * The four templates the venue mints in ladders, and what each rung is
 * ordered by. Anything not listed here is left alone: grouping a market
 * that is not a rung would invent a question nobody asked.
 */
function ladderOf(
  tid: string,
  f: Record<string, string>,
): { key: string; rung: number } | null {
  const when = f.time ?? f.expiry ?? "";
  // The underlying, however this template happens to name it.
  const who = f.perp ?? f.instrument ?? f.shortName ?? "";
  if (!when || !who) return null;
  if (tid === "binaryPrice" || tid === "binaryPriceExternal") {
    if (f.threshold === undefined) return null;
    return { key: tid + "|" + who + "|" + when, rung: Number(f.threshold) };
  }
  if (tid === "scalarPrice") {
    if (f.low === undefined) return null;
    return { key: tid + "|" + who + "|" + when, rung: Number(f.low) };
  }
  if (tid === "priceTouch") {
    if (f.target === undefined) return null;
    return { key: tid + "|" + who + "|" + when, rung: Number(f.target) };
  }
  return null;
}

const underlying = (f: Record<string, string>) =>
  (f.perp ?? f.instrument ?? f.shortName ?? "").replace(/^[a-z]+:/, "");

function ladderTitle(tid: string, f: Record<string, string>): string {
  const who = underlying(f);
  const when = prettyField("time", f.time ?? f.expiry ?? "");
  if (tid === "scalarPrice") return `Where will ${who} be at ${when}?`;
  if (tid === "priceTouch") return `Will ${who} touch a level by ${when}?`;
  return `How high will ${who} be at ${when}?`;
}

/** What one rung of a ladder is called, and what its other side is called. */
function rungLabels(tid: string, f: Record<string, string>): [string, string] {
  if (tid === "scalarPrice") {
    const range = prettyField("low", f.low ?? "") + " to " + prettyField("high", f.high ?? "");
    return [range, "Outside"];
  }
  if (tid === "priceTouch") {
    return ["Touches " + prettyField("target", f.target ?? ""), "Does not touch"];
  }
  // "Not Above 47,452" is both longer than the button and clumsier than
  // the word the venue itself uses for this side everywhere else.
  const level = prettyField("threshold", f.threshold ?? "");
  return ["Above " + level, "Below " + level];
}

/**
 * Every tradeable market, with live prices.
 *
 * One round trip for metadata and one for prices, joined here, because
 * the venue does not offer a combined call for outcomes the way it does
 * for spot and perps.
 */
export async function loadMarkets(net: HyperliquidNet = "Mainnet"): Promise<Market[]> {
  const [meta, mids] = await Promise.all([
    info<{ outcomes: RawOutcome[]; questions: RawQuestion[]; feeScale?: string }>(net, {
      type: "outcomeMeta",
    }),
    info<Record<string, string>>(net, { type: "allMids" }),
  ]);
  const templates = await info<RawTemplate[]>(net, { type: "outcomeTemplates" }).catch(
    () => [] as RawTemplate[],
  );
  const titleOf = new Map(templates.map((t) => [t.id, t.name]));

  const byId = new Map(meta.outcomes.map((o) => [o.outcome, o]));
  const claimed = new Set<number>();
  const out: Market[] = [];

  // Questions first, so their children are not also listed on their own.
  for (const q of meta.questions ?? []) {
    const fields = parseDescription(q.description);
    const tid = templateId(q.name);
    const choices: Choice[] = [];
    for (const id of q.namedOutcomes ?? []) {
      claimed.add(id);
      const child = byId.get(id);
      if (!child) continue;
      if (unpriced(id, mids)) continue;
      const childFields = { ...fields, ...parseDescription(child.description) };
      const label =
        fillTemplate(titleOf.get(templateId(child.name)) ?? "", childFields) ||
        childFields.participant ||
        childFields.bucketLabel ||
        templateId(child.name);
      const yes = sideOf(id, YES, label, mids);
      choices.push({
        outcome: id,
        label,
        yes,
        no: sideOf(id, NO, "Not " + label, mids),
        chance: yes.px,
      });
    }
    if (q.fallbackOutcome) claimed.add(q.fallbackOutcome);
    if (!choices.length) continue;

    out.push({
      key: "q" + q.question,
      kind: "multi",
      title: fillTemplate(titleOf.get(tid) ?? "", fields) || tid,
      category: categorise(q.name, fields),
      startsAt: parseVenueTime(fields.scheduledStart),
      closesAt: parseVenueTime(fields.resolutionDeadline),
      venue: byId.get(q.namedOutcomes?.[0] ?? -1)?.venue ?? "out",
      feeScale: Number(byId.get(q.namedOutcomes?.[0] ?? -1)?.deployerFeeScale ?? meta.feeScale ?? 1),
      choices,
      fields,
      templateId: tid,
    });
  }

  /**
   * Strike ladders become ONE market.
   *
   * The venue lists each rung as its own outcome: seven `scalarPrice`
   * rows for BTC 56-57k, 57-58k ... 62-63k all expiring together, and
   * dozens of `binaryPrice` rows for the same perp at adjacent
   * thresholds. Listed one per card that is twenty near-identical rows
   * saying "BTC above 47,650", "BTC above 47,653.9" -- a wall nobody can
   * read, and it buries everything else.
   *
   * Grouped, it is the card this product wants: one question about one
   * asset at one time, with the levels as the answers.
   */
  const ladders = new Map<string, { raw: RawOutcome; fields: Record<string, string>; rung: number }[]>();
  const singles: { raw: RawOutcome; fields: Record<string, string> }[] = [];

  for (const o of meta.outcomes) {
    if (claimed.has(o.outcome)) continue;
    const fields = parseDescription(o.description);
    if (mids[coinFor(o.outcome, YES)] === undefined) continue; // nothing quoted
    if (unpriced(o.outcome, mids)) continue; // quoted, but by nobody
    const spec = ladderOf(templateId(o.name), fields);
    if (spec) {
      const list = ladders.get(spec.key) ?? [];
      list.push({ raw: o, fields, rung: spec.rung });
      ladders.set(spec.key, list);
    } else {
      singles.push({ raw: o, fields });
    }
  }

  for (const [key, rungs] of ladders) {
    // A ladder of one is just a market; grouping it would hide its own
    // question behind a generic "price at" heading for no gain.
    if (rungs.length < 2) {
      singles.push(rungs[0]);
      continue;
    }
    rungs.sort((a, b) => a.rung - b.rung);
    const fields = rungs[0].fields;
    const tid = templateId(rungs[0].raw.name);
    const choices: Choice[] = rungs.map(({ raw, fields: f }) => {
      const [label, other] = rungLabels(tid, f);
      const yes = sideOf(raw.outcome, YES, label, mids);
      return {
        outcome: raw.outcome,
        label,
        yes,
        no: sideOf(raw.outcome, NO, other, mids),
        chance: yes.px,
      };
    });
    out.push({
      key: "l" + rungs[0].raw.outcome,
      kind: "multi",
      title: ladderTitle(tid, fields),
      category: categorise(rungs[0].raw.name, fields),
      closesAt: parseVenueTime(fields.time ?? fields.expiry),
      venue: rungs[0].raw.venue ?? "out",
      feeScale: Number(rungs[0].raw.deployerFeeScale ?? meta.feeScale ?? 1),
      choices,
      fields,
      templateId: tid,
    });
    void key;
  }

  for (const { raw: o, fields } of singles) {
    const tid = templateId(o.name);
    const [la, lb] = sideLabels(o, fields);
    const yes = sideOf(o.outcome, YES, la, mids);
    if (yes.px === undefined) continue; // nothing quoted, nothing to trade
    out.push({
      key: "o" + o.outcome,
      kind: "binary",
      title: fillTemplate(titleOf.get(tid) ?? "", fields) || tid,
      category: categorise(o.name, fields),
      // scheduledStart is what a fixture carries instead of an expiry.
      // Without it every match sorted to the bottom of the list with no
      // countdown, which is exactly backwards: those are the soonest.
      startsAt: parseVenueTime(fields.scheduledStart),
      closesAt: parseVenueTime(fields.time ?? fields.expiry),
      venue: o.venue ?? "out",
      feeScale: Number(o.deployerFeeScale ?? meta.feeScale ?? 1),
      choices: [
        { outcome: o.outcome, label: la, yes, no: sideOf(o.outcome, NO, lb, mids), chance: yes.px },
      ],
      fields,
      templateId: tid,
    });
  }

  // A market we cannot name is a market we cannot honestly show. When
  // composition falls through to the bare template id ("Recurring",
  // "Recurring Named Outcome") the reader learns nothing, so drop it
  // rather than put a database row on screen.
  return out.filter((m) => isNamed(m.title, m.templateId) && m.choices.every((c) => isNamed(c.label)));
}

/** A title that is still just the template's own id has not been composed. */
function isNamed(text: string, templateId?: string): boolean {
  if (!text || /[{}]/.test(text)) return false;
  if (templateId && text === templateId) return false;
  return !/^(Recurring|Recurring Named Outcome|Recurring Fallback|template fallback|other)$/i.test(text);
}

/* ── depth and history ────────────────────────────────────────────── */

export interface BookLevel { px: number; sz: number }

export async function book(
  net: HyperliquidNet,
  coin: string,
): Promise<{ bids: BookLevel[]; asks: BookLevel[] }> {
  const res = await info<{ levels?: { px: string; sz: string }[][] }>(net, {
    type: "l2Book",
    coin,
  });
  const map = (xs?: { px: string; sz: string }[]) =>
    (xs ?? []).map((l) => ({ px: Number(l.px), sz: Number(l.sz) }));
  return { bids: map(res.levels?.[0]), asks: map(res.levels?.[1]) };
}

export interface Candle { t: number; o: number; h: number; l: number; c: number; v: number }

export async function candles(
  net: HyperliquidNet,
  coin: string,
  interval: "1m" | "15m" | "1h" | "4h" | "1d" = "1h",
  lookbackMs = 7 * 24 * 60 * 60 * 1000,
): Promise<Candle[]> {
  const endTime = Date.now();
  const raw = await info<{ t: number; o: string; h: string; l: string; c: string; v: string }[]>(
    net,
    { type: "candleSnapshot", req: { coin, interval, startTime: endTime - lookbackMs, endTime } },
  );
  return (raw ?? []).map((k) => ({
    t: k.t,
    o: Number(k.o),
    h: Number(k.h),
    l: Number(k.l),
    c: Number(k.c),
    v: Number(k.v),
  }));
}

/* ── holdings ─────────────────────────────────────────────────────── */

export interface Holding {
  outcome: number;
  side: number;
  /** Shares held. Each settles at 1 USDC if it happens. */
  size: number;
  /** What they were bought for, in USDC. */
  cost: number;
}

/**
 * What this address holds. Outcome shares arrive as ordinary balances
 * under `+<encoding>`, mixed in with spot tokens, so they are filtered
 * out by shape rather than by a dedicated endpoint.
 */
export async function holdings(net: HyperliquidNet, address: string): Promise<Holding[]> {
  const res = await info<{ balances?: { coin: string; total: string; entryNtl?: string }[] }>(net, {
    type: "spotClearinghouseState",
    user: address,
  });
  const out: Holding[] = [];
  for (const b of res.balances ?? []) {
    const id = outcomeFromCoin(b.coin);
    if (!id || !b.coin.startsWith("+")) continue;
    const size = Number(b.total || 0);
    if (!(size > 0)) continue;
    out.push({ outcome: id.outcome, side: id.side, size, cost: Number(b.entryNtl || 0) });
  }
  return out;
}

/* ── trading ──────────────────────────────────────────────────────── */

export class OrderRejected extends Error {}

/**
 * Buy or sell shares of one side.
 *
 * Field order is load bearing. The action is msgpack encoded and hashed
 * before signing, so a reordered key changes the hash and the node
 * recovers a different address. Do not sort these.
 */
export async function placeOrder(opts: {
  wallet: Wallet;
  net: HyperliquidNet;
  outcome: number;
  side: number;
  isBuy: boolean;
  /** Limit price in USDC per share, 0 to 1. */
  px: string;
  /** Number of shares. */
  sz: string;
  /** Immediate-or-cancel by default: a resting order a user cannot see is a bug. */
  tif?: "Ioc" | "Gtc" | "Alo";
}): Promise<unknown> {
  const action = {
    type: "order",
    orders: [
      {
        a: assetIdFor(opts.outcome, opts.side),
        b: opts.isBuy,
        p: opts.px,
        s: opts.sz,
        r: false,
        t: { limit: { tif: opts.tif ?? "Ioc" } },
      },
    ],
    grouping: "na",
  };

  const signed = await signL1Action({
    wallet: opts.wallet,
    net: opts.net,
    action,
    nonce: nonceNow(),
  });

  const res = await fetch(apiBase(opts.net) + "/exchange", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(signed),
  });
  const body = await res.json();

  // A rejection arrives as HTTP 200 with status "err", and a partial
  // rejection hides inside statuses[]. Both have to raise, or a failed
  // trade reads as a successful one.
  if (body?.status === "err") throw new OrderRejected(String(body.response));
  const statuses = body?.response?.data?.statuses;
  if (Array.isArray(statuses)) {
    const bad = statuses.find((s: unknown) => typeof s === "object" && s && "error" in s);
    if (bad) throw new OrderRejected(String((bad as { error: unknown }).error));
  }
  return body;
}

/**
 * The worst price a market order would pay for `shares`, walking the
 * book. Shown to the user instead of a slippage percentage, because
 * "you pay up to 0.63" is a number and "8% max slippage" is a shrug.
 */
export function quoteBuy(asks: BookLevel[], shares: number): { cost: number; worst: number } | null {
  let left = shares;
  let cost = 0;
  let worst = 0;
  for (const level of asks) {
    const take = Math.min(left, level.sz);
    cost += take * level.px;
    worst = level.px;
    left -= take;
    if (left <= 1e-9) return { cost, worst };
  }
  return null; // book cannot fill it
}

export interface Quote {
  /** Shares the spend buys at the prices actually on offer. */
  shares: number;
  /** USDC it costs. */
  cost: number;
  /** Worst price paid, i.e. the top of the walk. */
  worst: number;
  /** What it pays back if the event happens: one USDC per share. */
  payout: number;
  /** Average price per share. Also the break-even chance. */
  avg: number;
}

/**
 * What `spend` USDC buys, by walking the asks.
 *
 * Solved by bisection rather than algebraically because the book is a
 * step function: the closed form has to special-case every level
 * boundary, and getting one of those wrong overstates what the user gets.
 * Twenty-eight halvings puts the error below a millionth of a share.
 */
export function quoteSpend(asks: BookLevel[], spend: number): Quote | null {
  if (!(spend > 0) || !asks.length) return null;
  const depth = asks.reduce((n, l) => n + l.sz, 0);
  const max = quoteBuy(asks, depth);
  if (!max) return null;
  // More money than the book can absorb: the honest answer is the whole book.
  if (spend >= max.cost) {
    return {
      shares: depth,
      cost: max.cost,
      worst: max.worst,
      payout: depth,
      avg: max.cost / depth,
    };
  }
  let lo = 0;
  let hi = depth;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    const q = quoteBuy(asks, mid);
    if (q && q.cost <= spend) lo = mid;
    else hi = mid;
  }
  const q = quoteBuy(asks, lo);
  if (!q || !(lo > 0)) return null;
  return { shares: lo, cost: q.cost, worst: q.worst, payout: lo, avg: q.cost / lo };
}

/** Price precision the venue accepts on outcome books. */
export function roundPx(px: number): string {
  return Math.min(0.999, Math.max(0.001, px)).toFixed(3);
}

/** Share precision. Whole shares keep the maths legible for everyone. */
export function roundSz(sz: number): string {
  return String(Math.max(0, Math.floor(sz)));
}
