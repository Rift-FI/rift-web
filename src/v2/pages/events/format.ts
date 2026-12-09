/**
 * Shared number and time wording for the Markets screens.
 *
 * One place, because the list and the detail page showing the same market
 * at two different precisions is how a user decides a price moved when it
 * did not.
 *
 * Everything here is money or a chance, and nothing here is a share, a
 * price per share, or a number of cents. The people these screens are
 * for recognise "shares" at a rate of about one in six; they recognise
 * dollars. The venue's units stay inside lib/hyperliquid.
 */

import type { Answer, Market, TradeKind } from "@/v2/lib/hyperliquid/outcomes";

/**
 * What a value slot shows when there is nothing to show.
 *
 * A middot rather than an em dash: this product's copy carries no dashes,
 * and a dash in a money slot also reads as a minus at a glance.
 */
export const UNKNOWN = "·";

/**
 * A chance, as a whole percent.
 *
 * Rounded to the nearest percent in the middle and to a tenth at the
 * edges, where the difference between 0.4% and 1.4% is the difference
 * between a longshot and a coin flip in payout terms. Never "0%" for
 * something still quoted: a market that can be bought has not happened.
 */
export function chancePct(px: number | undefined): string {
  if (px === undefined || !Number.isFinite(px)) return UNKNOWN;
  const v = Math.min(1, Math.max(0, px));
  if (v > 0 && v < 0.005) return "under 1%";
  if (v < 1 && v > 0.995) return "over 99%";
  if (v < 0.1 || v > 0.9) return (v * 100).toFixed(1) + "%";
  return Math.round(v * 100) + "%";
}

/** The same chance where there is only room for a number. */
export function chanceShort(px: number | undefined): string {
  if (px === undefined || !Number.isFinite(px)) return UNKNOWN;
  const v = Math.min(1, Math.max(0, px));
  if (v > 0 && v < 0.005) return "<1%";
  if (v < 1 && v > 0.995) return ">99%";
  if (v < 0.1 || v > 0.9) return (v * 100).toFixed(1) + "%";
  return Math.round(v * 100) + "%";
}

export function usd(n: number | undefined, dp = 2): string {
  if (n === undefined || !Number.isFinite(n)) return UNKNOWN;
  const abs = Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: dp,
    maximumFractionDigits: dp,
  });
  return (n < 0 ? "−$" : "$") + abs;
}

/**
 * Up or down, in words and money.
 *
 * Deliberately not "+$4.40" / "−$4.40". A sign glyph carries the whole
 * meaning of the number, which fails anyone who cannot see the colour it
 * is paired with, and reads as punctuation next to a dollar sign. "Up
 * $4.40" survives being read aloud.
 *
 * Returns null when the venue quotes nothing, which is NOT the same as
 * even: a position we cannot mark has an unknown result, and saying
 * "even" about it would be an invention.
 */
export interface Movement {
  /** "up" | "down" | "even" */
  word: string;
  /** The size of the move, unsigned. */
  amount: string;
  tone: "up" | "down" | "flat";
}

/** Under this, the two numbers are the same number as far as anyone cares. */
const FLAT = 0.005;

export function movement(pnl: number | undefined): Movement | null {
  if (pnl === undefined || !Number.isFinite(pnl)) return null;
  if (Math.abs(pnl) < FLAT) return { word: "even", amount: usd(0), tone: "flat" };
  const up = pnl > 0;
  return { word: up ? "up" : "down", amount: usd(Math.abs(pnl)), tone: up ? "up" : "down" };
}

/**
 * The whole answer to "am I up or down", as two sentences.
 *
 * Phrased after the two best precedents for this audience: Robinhood
 * defines its return as the gain or loss "if sold at the current market
 * price", and the UK's statutory pension statement template writes a full
 * past-tense sentence per row rather than a grid of nouns. "Worth about",
 * never "worth": the mark is the middle of the book and a sale pays the
 * near side of it.
 */
export function moneySentence(cost: number, pnl: number | undefined): string {
  const m = movement(pnl);
  const put = `You put in ${usd(cost)}.`;
  if (!m) return put;
  if (m.tone === "flat") return `${put} You are even.`;
  return `${put} You are ${m.word} ${m.amount}.`;
}

/**
 * "2h", "3d", "4m", "under a minute", "closed".
 *
 * The span only, because every caller prints it after "Closes in". Terse,
 * because it sits under a title next to a column of percentages, and the
 * one thing it must not do there is look like another quantity to
 * compare, which is why the words in front of it are not optional.
 */
export function until(ms: number | undefined): string | null {
  if (!ms || !Number.isFinite(ms)) return null;
  const d = ms - Date.now();
  if (d <= 0) return "closed";
  const mins = Math.round(d / 60_000);
  // Rounding put "Closes in 0m" on the live list, which reads as a
  // broken clock rather than as "any second now".
  if (mins < 1) return "under a minute";
  if (mins < 60) return mins + "m";
  const hours = Math.round(mins / 60);
  // 24, not 48: "47h" is not a span anyone says out loud, and next to a
  // number it reads as another number to compare rather than a time.
  if (hours < 24) return hours + "h";
  const days = Math.round(hours / 24);
  if (days < 30) return days + "d";
  return Math.round(days / 30) + "mo";
}

/** The deadline a card should count down to. */
export function deadline(m: Market): number | undefined {
  return m.startsAt ?? m.closesAt;
}

/** Already resolved or past its deadline: nothing left to trade. */
export function isClosed(m: Market): boolean {
  const t = deadline(m);
  return t !== undefined && t <= Date.now();
}

/** The answer a reader would lead with: the likeliest one that is quoted. */
export function leadAnswer(m: Market): Answer | undefined {
  const quoted = m.answers.filter((a) => a.chance !== undefined);
  if (!quoted.length) return m.answers[0];
  return quoted.reduce((best, a) => ((a.chance ?? 0) > (best.chance ?? 0) ? a : best));
}

/**
 * A venue title split into the bit that identifies the market and the bit
 * that frames it.
 *
 * The live feed titles run to seventy characters: "UEFA Champions League
 * Matchday 6: Slovan Bratislava v Shakhtar Donetsk". The competition
 * takes the whole first line of a card and the fixture, which is the only
 * part anyone scans for, truncates. Split on the LAST colon, so the CS2
 * titles with two of them ("CS2: PGL Major Singapore Playoffs
 * Quarterfinal: G2 v Ninjas in Pyjamas") still lead with the match.
 *
 * Only split when both halves are worth reading. "BTC above 47,810 at Dec
 * 8, 1:40 AM?" contains a colon inside a clock time, which is why the
 * split needs a space after it and a minimum length on each side.
 */
export function splitTitle(title: string): { eyebrow: string | null; headline: string } {
  const i = title.lastIndexOf(": ");
  if (i < 4) return { eyebrow: null, headline: title };
  const eyebrow = title.slice(0, i).trim();
  const headline = title.slice(i + 2).trim();
  if (headline.length < 4 || eyebrow.length < 4) return { eyebrow: null, headline: title };
  return { eyebrow, headline };
}

/**
 * What a market wants to be called in one line, without its framing.
 * Used where there is a heading above it already carrying the context.
 */
export function shortTitle(title: string): string {
  return splitTitle(title).headline;
}

/* ── what a finished market paid ──────────────────────────────────── */

/**
 * How much of the dollar a settled side was paid.
 *
 * WHY THIS IS A FUNCTION AND NOT AN `if`. There are three outcomes, not
 * two, and the obvious reading of a fill -- "did my side win" -- gets
 * the third one wrong. A proportional market (the venue's `scalarPrice`)
 * pays $1 times how far the price travelled between two bounds, so a
 * side can settle at 0.35 and pay out real money while every test of
 * the form `px > 0.5` calls it a loss. Written as an inline condition it
 * was wrong in three places at once, each of which told somebody their
 * $4 payout "paid nothing".
 *
 * `amount` decides whether anything arrived, because that is the money;
 * `px` only separates paid-in-full from paid-in-part. Below half a cent
 * is nothing: the venue settles in fractions that round to zero.
 */
export type Payout = "full" | "part" | "none";

export function payoutOf(amount: number, px: number): Payout {
  if (!(amount > 0.005)) return "none";
  return px >= 0.999 ? "full" : "part";
}

/**
 * What happened, in money, in the words the rest of the product uses.
 *
 * Never "shares", never a price in cents: the line says what left the
 * account or came back, and the chance is given as a percentage because
 * that is the number the ticket showed when the money went in.
 *
 * Lives here rather than on the screen so the two platforms cannot
 * drift: this text is read off a phone and a browser and should be the
 * same sentence in both.
 */
export function tradeSays(e: { kind: TradeKind; amount: number; px: number }): string {
  switch (e.kind) {
    case "buy":
      return `You put in ${usd(e.amount)} when it was a ${Math.round(e.px * 100)}% chance.`;
    case "sell":
      return `You took out ${usd(e.amount)} before the result.`;
    case "merge":
      return `Both sides cancelled out and ${usd(e.amount)} came back as cash.`;
    case "settle":
      switch (payoutOf(e.amount, e.px)) {
        case "none":
          return "It did not happen, so this one paid nothing.";
        case "full":
          return `It happened. You were paid ${usd(e.amount)}, which is in your money here.`;
        case "part":
          return `It landed part of the way, so you were paid ${usd(e.amount)}, which is in your money here.`;
      }
  }
}
