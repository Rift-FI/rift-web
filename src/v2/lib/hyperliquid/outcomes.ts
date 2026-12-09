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
  /**
   * Whether this template is a market in its own right or one answer
   * inside a bigger question. The venue states it, so a settled record
   * does not have to be guessed at from its shape.
   */
  role?: { questionOutcome?: unknown; standaloneOutcome?: unknown } | null;
  /**
   * The venue's own prose for how this template settles. Read for the
   * field vocabulary, never shown: it names the venue and its
   * instrument types in the first sentence.
   */
  description?: string;
}

/** `settledOutcome` -- what a market that no longer exists once was. */
interface RawSettled {
  spec?: RawOutcome;
  /** What side 0 paid per $1, as a string: "1.0", "0.0", or between. */
  settleFraction?: string;
  /** "template", or "price:78903.2" when the venue states the number. */
  details?: string;
}

/* ── templates ────────────────────────────────────────────────────── */

/**
 * The venue's templates, deduped while a read is in flight.
 *
 * WHY THIS EXISTS. Every market's title and every settlement rule is a
 * template plus a row of fields, and the settled-market reader needs
 * them too -- one call per deleted market, fired in parallel. Opening a
 * month of history therefore asked for the same thirty-one templates
 * thirty times at once. Sharing the in-flight promise collapses that
 * burst into one request.
 *
 * DELIBERATELY NOT CACHED PAST THE REQUEST. A long-lived copy is the
 * obvious version of this and it is worse in two ways: the list and the
 * archive would disagree about what a template is called for an hour
 * after the venue minted a new one, and module-level state outlives a
 * test, so one fixture's venue answered the next fixture's questions.
 * That second one is not hypothetical -- it silently dropped a market
 * from `loadMarkets` and the failure read as a broken fixture.
 */
let templatesInFlight: { net: HyperliquidNet; p: Promise<Map<string, RawTemplate>> } | null = null;

function loadTemplates(net: HyperliquidNet): Promise<Map<string, RawTemplate>> {
  const have = templatesInFlight;
  if (have && have.net === net) return have.p;
  // Never rejects: losing the vocabulary costs a title, not the read.
  const p = info<RawTemplate[]>(net, { type: "outcomeTemplates" })
    .then((list) => new Map((Array.isArray(list) ? list : []).map((t) => [t.id, t])))
    .catch(() => new Map<string, RawTemplate>());
  const entry = { net, p };
  templatesInFlight = entry;
  void p.then(() => {
    if (templatesInFlight === entry) templatesInFlight = null;
  });
  return p;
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

/**
 * The fields that carry a price level, and are therefore the only ones
 * that get thousands separators.
 *
 * It used to separate any run of four or more digits, whatever the field
 * was. The venue's tournament title is "{season} {competition} winner"
 * and the NFL's season is the bare string "2027", so the live list
 * carried a card reading "2,027 USA National Football League (NFL)
 * winner". A year is not a quantity. Whitelisting the level fields is
 * safer than blacklisting the year ones, because a strike really can be
 * four digits (SP500 at 7,310) and a season really can look like one.
 */
const LEVEL_FIELDS = new Set(["threshold", "target", "low", "high", "strike", "level"]);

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
  if (LEVEL_FIELDS.has(key)) return prettyNumber(value) ?? value;
  return value;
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
  /**
   * This answer's OWN fields, which on a ladder differ per rung: the
   * card asks one question and each rung carries its own threshold. The
   * resolution rule is read from here, so it has to be the rung's and
   * not the card's.
   */
  fields: Record<string, string>;
}

/**
 * One thing a person can put money on.
 *
 * THE ONE RULE OF THIS SCREEN: you back an answer, you never bet against
 * one. The venue sells both sides of every outcome, so a three-way
 * football match arrives as three outcomes each with its own Yes and No
 * book -- six tradeable sides, two of which the venue names "Not
 * Villarreal CF" and, on the rate decision market, "Not No change". A
 * double negative is not a thing to offer someone making their first
 * investment, and "Not Arsenal" is in any case the same bet as backing
 * the other two answers.
 *
 * So this is the flattened, buyable list, and what goes in it depends on
 * the shape:
 *
 *   question  one answer per named outcome, Yes side only. The named
 *             outcomes already span the question (team, draw, team).
 *   binary    both of the venue's own two sides. The question is "BTC
 *             above 47,810 at 1:40 AM?" and Yes and No are the answer.
 *   ladder    one answer per rung, Yes side only. Read top to bottom the
 *             rungs ARE the question ("how high will it be"), and the
 *             Below sides are the same bets inverted.
 *
 * Holdings are still valued on either side, because someone may hold a
 * No side bought before this rule existed, or minted by the venue. The
 * rule is about what we offer, not about what we are willing to name.
 */
export interface Answer {
  /** The outcome this answer belongs to, for joining to holdings. */
  outcome: number;
  /** The side a buy actually hits. */
  side: Side;
  /** What it is called on screen. */
  label: string;
  /** 0..1, and also the price. Undefined when nothing is quoted. */
  chance?: number;
}

const answerOf = (side: Side): Answer => ({
  outcome: side.outcome,
  side,
  label: side.label,
  chance: side.px,
});

/**
 * The two sides of one question, rounded so they agree.
 *
 * Yes and No are two halves of a single outcome and the venue quotes
 * them as a pair that sums to one. Rounded apart, 0.515 and 0.485 render
 * as "52%" and "49%", sitting one above the other on the same card and
 * adding to 101. That is our rounding, not the market's opinion, and on
 * a screen whose entire job is to say what a number means it reads as a
 * mistake. So the No side is shown as what is left over.
 *
 * Only when the pair already agrees. If the two books have genuinely
 * come apart, that is real and both numbers stand as quoted.
 */
function pair(yes: Side, no: Side): Answer[] {
  const a = answerOf(yes);
  const b = answerOf(no);
  if (a.chance !== undefined && b.chance !== undefined) {
    if (Math.abs(a.chance + b.chance - 1) <= 0.02) {
      // Complement of what the Yes row will SAY, not of what it holds:
      // 0.515 and 0.485 are both rounded up by a formatter that reads
      // them one at a time, and 1 minus 0.515 is still 0.485. The Yes
      // value itself is left alone.
      const shown = a.chance < 0.1 || a.chance > 0.9 ? 1000 : 100;
      b.chance = 1 - Math.round(a.chance * shown) / shown;
    }
  }
  return [a, b];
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
  /** What a person can actually put money on. See {@link Answer}. */
  answers: Answer[];
  /**
   * The answers are a price ladder, so their order is the question.
   *
   * A list card shows only the first few answers and ranks them by
   * chance, which is right for a field of named contenders and wrong
   * here: ranking a ladder printed "Above 47,702 · Above 47,952 ·
   * Above 47,657", three strikes out of sequence, which reads as a
   * broken screen rather than as a thin book.
   */
  ladder?: boolean;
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

/**
 * Side labels can themselves be templated, e.g. "{shortNameA}".
 *
 * A two-way fixture names its sides with the league's short codes, so the
 * live list carried cards reading "69% TOR" against a title about the
 * Toronto Raptors. Those codes are for people who follow the league, and
 * this product is for people who have never owned an investment. The same
 * record carries the full participant name, so where a side is nothing
 * but a short code, the full name is used instead.
 */
function sideLabels(raw: RawOutcome, fields: Record<string, string>): [string, string] {
  const expand = (spec: string | undefined, fallback: string): string => {
    const id = templateId(spec ?? fallback);
    const short = /^\{shortName([AB])\}$/.exec(id);
    if (short) {
      const full = fields["participant" + short[1]];
      if (full) return full;
    }
    return fillTemplate(id, fields) || id;
  };
  return [expand(raw.sideSpecs?.[0]?.name, "Yes"), expand(raw.sideSpecs?.[1]?.name, "No")];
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
  /**
   * A proportional market, so neither side is a yes-or-no about the
   * range.
   *
   * "Outside" was the obvious reading and it is wrong: this pays side 0
   * one dollar times how far into the window the price finished, and
   * side 1 the rest, so BOTH sides are paid on almost every settlement.
   * Labelling one of them "Outside" told somebody they had bet on the
   * price leaving a range when they had bet on which direction it
   * leaned -- and then a partial payout looked like a mistake.
   */
  if (tid === "scalarPrice") {
    const range = prettyField("low", f.low ?? "") + " to " + prettyField("high", f.high ?? "");
    return ["Higher in " + range, "Lower in " + range];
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
  const tpl = await loadTemplates(net);
  const titleOf = new Map([...tpl.values()].map((t) => [t.id, t.name]));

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
        fields: childFields,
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
      answers: choices.map((c) => answerOf(c.yes)),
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
    const seen = new Set<string>();
    const choices: Choice[] = [];
    for (const { raw, fields: f } of rungs) {
      const [label, other] = rungLabels(tid, f);
      // The venue mints rungs continuously and two can land on the same
      // level, which put "Above 81" twice on one card, at the same
      // chance. Two rows asking the identical question is the kind of
      // thing that makes a person close the app.
      if (seen.has(label)) continue;
      seen.add(label);
      const yes = sideOf(raw.outcome, YES, label, mids);
      choices.push({
        outcome: raw.outcome,
        label,
        yes,
        no: sideOf(raw.outcome, NO, other, mids),
        chance: yes.px,
        fields: f,
      });
    }
    if (choices.length < 2) {
      singles.push(rungs[0]);
      continue;
    }
    out.push({
      key: "l" + rungs[0].raw.outcome,
      kind: "multi",
      title: ladderTitle(tid, fields),
      category: categorise(rungs[0].raw.name, fields),
      closesAt: parseVenueTime(fields.time ?? fields.expiry),
      venue: rungs[0].raw.venue ?? "out",
      feeScale: Number(rungs[0].raw.deployerFeeScale ?? meta.feeScale ?? 1),
      choices,
      answers: choices.map((c) => answerOf(c.yes)),
      ladder: true,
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
    const no = sideOf(o.outcome, NO, lb, mids);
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
      choices: [{ outcome: o.outcome, label: la, yes, no, chance: yes.px, fields }],
      // A one-question market's two sides ARE its two answers: the venue
      // names them itself ("Yes"/"No" on a price question, "Arsenal"/
      // "Chelsea" on a two-way fixture) and neither is a negation of the
      // other.
      answers: pair(yes, no),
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

/* ── how a market resolves ────────────────────────────────────────── */

/**
 * The rule a price market settles by, in machine-checkable form.
 *
 * WHY IT IS COPIED OUT. A resolved market is deleted at the venue along
 * with its description and its own candles, so by the time there is a
 * result to explain there is nowhere left to read the rule from. The
 * price it points AT survives indefinitely, because that is the
 * underlying instrument's history and not the market's. So the rule is
 * written down when the position is taken and the measurement is read
 * back afterwards -- which together are the whole proof.
 *
 * Only price markets get one. A football result is not a number anybody
 * can look up, and pretending otherwise would be worse than saying
 * nothing.
 */
export interface Rule {
  /** The instrument whose price decides it, e.g. "BTC" or "xyz:CL". */
  coin: string;
  /**
   * How it settles true for the FIRST side (side 0). Taken from which
   * fields the market carries, because the venue's templates each
   * describe a different shape:
   *
   *   above  binaryPrice, `threshold` -- over the level at the time.
   *   touch  priceTouch,  `target`    -- reaches the level at any point.
   *   band   scalarPrice, `low`+`high`-- PROPORTIONAL between the two.
   *
   * `band` is not a yes-or-no about finishing inside a range, which is
   * the obvious misreading and the one the copy used to make. The venue
   * pays side 0 one dollar times (price - low) / (high - low), capped at
   * both ends -- so it settles anywhere between the two, and real
   * markets do: 0.188543 and 0.419344 both appear in the last day of
   * settled BTC ranges.
   */
  test: "above" | "touch" | "band";
  /** The level, or the bottom of the range on a band. */
  level: number;
  /** The top of the range, on a band only. */
  upper?: number;
  /** When it is measured, epoch ms. */
  at: number;
  /** The averaging window the venue uses, in seconds, when it says one. */
  seconds?: number;
  /** The venue's own words for which price feed decides it. */
  source?: string;
}

/**
 * The rule for one answer, or null when it cannot be stated exactly.
 *
 * Reads the ANSWER's fields, because a ladder's rungs each carry their
 * own level. Returns null rather than guessing for:
 *
 *  - anything that is not a price question at all (a football result is
 *    not a number anybody can look up, and dressing one up as a
 *    measurement would be worse than saying nothing);
 *  - `binaryPriceExternal`, which names a `feed` and an `instrument`
 *    instead of a `perp`, so the venue holds no price history to show.
 */
export function ruleFor(market: Market, choice: Choice): Rule | null {
  return ruleFromFields({ ...market.fields, ...choice.fields });
}

/**
 * The same rule, from a bare row of fields.
 *
 * Split out because a settled market has no `Market` and no `Choice` any
 * more -- it has only the description the venue kept -- and the rule a
 * result is checked against must be the identical arithmetic to the one
 * the ticket was bought under. Two copies of this would be two chances
 * to disagree about what a market meant.
 */
export function ruleFromFields(f: Record<string, string>): Rule | null {
  const coin = f.perp;
  if (!coin) return null;
  const at = parseVenueTime(f.time ?? f.expiry);
  if (at === undefined) return null;

  const seconds = Number(f.seconds);
  const extra = {
    ...(Number.isFinite(seconds) && seconds > 0 ? { seconds } : {}),
    ...(f.priceDescription ? { source: f.priceDescription } : {}),
  };

  const low = Number(f.low);
  const high = Number(f.high);
  if (f.low !== undefined && f.high !== undefined && Number.isFinite(low) && Number.isFinite(high)) {
    return { coin, test: "band", level: low, upper: high, at, ...extra };
  }
  const threshold = Number(f.threshold);
  if (f.threshold !== undefined && Number.isFinite(threshold)) {
    return { coin, test: "above", level: threshold, at, ...extra };
  }
  const target = Number(f.target);
  if (f.target !== undefined && Number.isFinite(target)) {
    return { coin, test: "touch", level: target, at, ...extra };
  }
  return null;
}

/**
 * What the underlying actually did around the moment of truth.
 *
 * One-minute candles on the underlying instrument, which outlive the
 * market by design. `at` is the close of the minute the rule names --
 * the venue settles on an average over `seconds`, so this is the
 * measurement a person can check rather than a claim to be the venue's
 * own arithmetic, and the screen says so.
 */
export interface Measured {
  /** Close of the minute the rule names. Undefined when nothing is served. */
  at?: number;
  /** The minutes around it, oldest first, for drawing. */
  path: { t: number; c: number }[];
  /** Highest and lowest the price went over the window drawn. */
  high?: number;
  low?: number;
}

export async function measure(
  net: HyperliquidNet,
  rule: Rule,
  spanMs = 30 * 60_000,
): Promise<Measured> {
  const raw = await info<{ t: number; c: string; h: string; l: string }[]>(net, {
    type: "candleSnapshot",
    req: {
      coin: rule.coin,
      interval: "1m",
      startTime: rule.at - spanMs,
      endTime: rule.at + 5 * 60_000,
    },
  }).catch(() => []);
  const rows = (Array.isArray(raw) ? raw : []).filter((k) => k && Number.isFinite(Number(k.c)));
  const path = rows.map((k) => ({ t: k.t, c: Number(k.c) }));
  // The candle whose minute the rule names, not merely the nearest one:
  // a gap in the feed should read as "not served" rather than quietly
  // answering with a different minute.
  // Both sides as a minute INDEX. Comparing an index against a
  // timestamp never matches, so every result read as "the venue did not
  // serve that minute" while the chart beside it drew the data fine.
  const minute = Math.floor(rule.at / 60_000);
  const hit = rows.find((k) => Math.floor(k.t / 60_000) === minute);
  return {
    ...(hit ? { at: Number(hit.c) } : {}),
    path,
    ...(rows.length
      ? {
          high: Math.max(...rows.map((k) => Number(k.h))),
          low: Math.min(...rows.map((k) => Number(k.l))),
        }
      : {}),
  };
}

/* ── what a market WAS ────────────────────────────────────────────── */

/**
 * A market the venue has deleted, recovered.
 *
 * WHY THIS IS THE WHOLE PROOF. When a market settles, the venue removes
 * it: it leaves `outcomeMeta`, leaves the spot universe, leaves
 * `allMids`, and its own candles stop being served. What survives is
 * this one call -- `settledOutcome` keeps the full specification
 * permanently, for every id, including the ones this device never
 * loaded -- plus the price history of the UNDERLYING instrument, which
 * outlives the market by design.
 *
 * Those two together are a checkable result rather than an assertion:
 * the venue states the rule and what the side paid, and the price it
 * points at can be read back independently. Neither half is Rift's
 * word for it.
 */
export interface Settled {
  outcome: number;
  /**
   * The market's question, composed exactly as the live list composed
   * it, so a result reads in the same words as the ticket did.
   * Undefined when the venue's record does not compose to a sentence.
   */
  title?: string;
  /** What the two sides were called, side 0 first. */
  sides: [string, string];
  /** How it settled, when it is a price question. */
  rule: Rule | null;
  /**
   * What side 0 paid, per $1: 1 won outright, 0 lost, between the two on
   * a proportional market. The venue's own number, not inferred from a
   * fill price.
   */
  fraction?: number;
  /**
   * The settling price, where the venue's own numbers give it exactly:
   * stated outright, or recovered from a proportional market's fraction.
   * Absent when neither applies.
   */
  price?: number;
  /** The raw record, for anything a caller needs that is not above. */
  fields: Record<string, string>;
}

export async function settledOutcome(
  net: HyperliquidNet,
  outcome: number,
): Promise<Settled | null> {
  const [raw, tpl] = await Promise.all([
    info<RawSettled | null>(net, { type: "settledOutcome", outcome }).catch(() => null),
    loadTemplates(net),
  ]);
  const spec = raw?.spec;
  if (!spec) return null;

  const fields = parseDescription(spec.description);
  const tid = templateId(spec.name);
  // A rung is titled and labelled the way the ladder titled it, because
  // that is what the person pressed: "How high will BTC be at Dec 8?"
  // with the answer "Above 47,600". Falling back to the template's own
  // phrasing here would describe the same market in different words
  // than the ticket used.
  const rung = ladderOf(tid, fields);
  const composed = rung ? ladderTitle(tid, fields) : fillTemplate(tpl.get(tid)?.name ?? "", fields);
  const named = isNamed(composed, tid) ? composed : undefined;

  /**
   * One answer inside a bigger question is called by its own name, not
   * "Yes": the venue gives such a row the generic pair because the
   * question above it supplies the meaning, and that question is not
   * part of a child's settled record. The live list does the same thing
   * ("Arsenal" / "Not Arsenal"), so this keeps a result reading in the
   * words the ticket used instead of inventing a second vocabulary for
   * history.
   */
  const child = Boolean(tpl.get(tid)?.role?.questionOutcome);
  const sides: [string, string] =
    rung ? rungLabels(tid, fields)
    : child && named ? [named, "Not " + named]
    : sideLabels(spec, fields);

  const fraction = Number(raw?.settleFraction);
  const rule = ruleFromFields(fields);

  /**
   * The settling price, where the venue's own numbers give it exactly.
   *
   * Two sources, both better than reading a minute of candles back and
   * calling it the same thing:
   *
   *  - `details: "price:78903.2"`, which some markets state outright;
   *  - a proportional market's fraction, which INVERTS. The venue pays
   *    (price - low) / (high - low), so the price is
   *    low + fraction * (high - low) -- exact arithmetic on the venue's
   *    own published number, not a measurement.
   *
   * The inversion only works strictly inside the range: at 0 or 1 the
   * payout is capped and the price is somewhere beyond the bound, which
   * is not a number anybody can recover.
   */
  const stated = /^price:/.test(raw?.details ?? "") ? Number((raw?.details ?? "").slice(6)) : NaN;
  const inverted =
    rule?.test === "band" &&
    rule.upper !== undefined &&
    Number.isFinite(fraction) &&
    fraction > 0 &&
    fraction < 1
      ? rule.level + fraction * (rule.upper - rule.level)
      : NaN;
  const price = Number.isFinite(stated) ? stated : inverted;

  return {
    outcome,
    ...(named ? { title: named } : {}),
    sides,
    rule,
    ...(Number.isFinite(fraction) ? { fraction } : {}),
    ...(Number.isFinite(price) ? { price } : {}),
    fields,
  };
}

/* ── history ──────────────────────────────────────────────────────── */

/**
 * What one line of history is.
 *
 * WHY THIS HAS TO EXIST. When a market gets its result the venue deletes
 * it: the outcome leaves `outcomeMeta`, leaves the spot universe and
 * leaves `allMids`, the position leaves the holder's balance, and a
 * winner is credited in USDC. Every one of those is correct, and
 * together they mean a settled position vanishes with nothing left
 * behind -- the balance quietly goes up and the market is simply no
 * longer there.
 *
 * To the person who was holding it, that is indistinguishable from the
 * money disappearing. Fills are the only record of any of it: the buy,
 * the sale, and the resolution. Nothing else at the venue remembers.
 */
export type TradeKind = "buy" | "sell" | "settle" | "merge";

export interface Trade {
  outcome: number;
  side: number;
  /** The info coin, so a name can be recalled for it after deletion. */
  coin: string;
  kind: TradeKind;
  /** Shares bought, sold or settled. */
  size: number;
  /**
   * Price per unit, 0 to 1.
   *
   * On a resolution this is what the side was paid per $1, so it is 1
   * or 0 on an ordinary market -- but NOT always: a proportional market
   * settles anywhere between the two. There is deliberately no `won`
   * flag here, because every short way of writing one (`px > 0.5`) is
   * wrong for that case and told somebody a real payout "paid nothing".
   * `payoutOf` in format.ts is the one place that reading lives.
   */
  px: number;
  /** USDC that moved: what went in on a buy, what came back otherwise. */
  amount: number;
  /**
   * Realised profit or loss, as the venue reports it, net of its fee.
   * Zero on a buy, which realises nothing.
   */
  pnl: number;
  fee: number;
  time: number;
  hash?: string;
}

interface RawFill {
  coin: string;
  px: string;
  sz: string;
  time: number;
  dir: string;
  closedPnl?: string;
  fee?: string;
  hash?: string;
}

/** How far back history is read. A month of a person's own trades. */
export const HISTORY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

function kindOf(dir: string, px: number): TradeKind | null {
  // The venue's own words. "Settlement" is a resolution, priced at
  // exactly 1 or 0; "Merge Outcome" is both sides of one answer
  // cancelling back into cash.
  if (dir === "Settlement") return "settle";
  if (dir === "Merge Outcome") return "merge";
  if (dir === "Buy" || dir === "Open Long") return "buy";
  if (dir === "Sell" || dir === "Close Long") return "sell";
  // An unrecognised direction is still money moving, and guessing which
  // way would put a wrong sign on somebody's history. Priced at the ends
  // it can only be a resolution; otherwise it is left out rather than
  // reported wrong.
  if (px === 1 || px === 0) return "settle";
  return null;
}

/**
 * Every trade this address made on event markets, newest first.
 *
 * `closedPnl` is the venue's own figure for what a position realised, so
 * it is reported rather than re-derived -- our own cost basis is read
 * from a balance that no longer exists by the time a result arrives.
 */
export async function outcomeFills(
  net: HyperliquidNet,
  address: string,
  since = Date.now() - HISTORY_WINDOW_MS,
): Promise<Trade[]> {
  const fills = await info<RawFill[]>(net, {
    type: "userFillsByTime",
    user: address,
    startTime: since,
    // Aggregated fills merge same-price trades, which would merge two
    // resolutions of the same market on the same tick into one line.
    aggregateByTime: false,
  });
  const out: Trade[] = [];
  for (const f of Array.isArray(fills) ? fills : []) {
    const id = outcomeFromCoin(f?.coin ?? "");
    if (!id) continue;
    const size = Number(f.sz || 0);
    if (!(size > 0)) continue;
    const px = Number(f.px);
    if (!Number.isFinite(px)) continue;
    const kind = kindOf(f.dir ?? "", px);
    if (!kind) continue;
    const fee = Number(f.fee || 0);
    out.push({
      outcome: id.outcome,
      side: id.side,
      coin: f.coin,
      kind,
      size,
      px,
      amount: size * px,
      pnl: kind === "buy" ? 0 : Number(f.closedPnl || 0) - fee,
      fee,
      time: f.time,
      hash: f.hash,
    });
  }
  return out.sort((a, b) => b.time - a.time);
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

/**
 * What selling `shares` actually returns, walking the bids.
 *
 * Not `shares * bestBid`. The top of an outcome book is routinely a
 * handful of shares deep, so the best bid is the price of the first few
 * and a worse price pays for the rest. Quoting the top bid as the whole
 * proceeds overstates a cash-out, which is the one number in this product
 * that must not be optimistic: the user is about to accept it.
 *
 * `filled` is less than `shares` when the book cannot absorb the lot.
 */
export function quoteSell(
  bids: BookLevel[],
  shares: number,
): { proceeds: number; filled: number; worst: number } | null {
  if (!(shares > 0) || !bids.length) return null;
  let left = shares;
  let proceeds = 0;
  let worst = bids[0].px;
  for (const level of bids) {
    const take = Math.min(left, level.sz);
    if (take <= 0) break;
    proceeds += take * level.px;
    worst = level.px;
    left -= take;
    if (left <= 1e-9) break;
  }
  const filled = shares - Math.max(0, left);
  if (!(filled > 0)) return null;
  return { proceeds, filled, worst };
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
