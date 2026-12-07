/**
 * Shared number and time wording for the Markets screens.
 *
 * One place, because the list and the detail page showing the same market
 * at two different precisions is how a user decides a price moved when it
 * did not.
 */

import type { Market } from "@/v2/lib/hyperliquid/outcomes";

/**
 * A chance, as a whole percent.
 *
 * Rounded to the nearest percent in the middle and to a tenth at the
 * edges, where the difference between 0.4% and 1.4% is the difference
 * between a longshot and a coin flip in payout terms. Never "0%" for
 * something still quoted: a market that can be bought has not happened.
 */
export function chancePct(px: number | undefined): string {
  if (px === undefined || !Number.isFinite(px)) return "—";
  const v = Math.min(1, Math.max(0, px));
  if (v > 0 && v < 0.005) return "<1%";
  if (v < 1 && v > 0.995) return ">99%";
  if (v < 0.1 || v > 0.9) return (v * 100).toFixed(1) + "%";
  return Math.round(v * 100) + "%";
}

/** A price as cents, which is how a share actually feels: "63c to win $1". */
export function cents(px: number | undefined): string {
  if (px === undefined || !Number.isFinite(px)) return "—";
  return (Math.min(1, Math.max(0, px)) * 100).toFixed(0) + "c";
}

export function usd(n: number | undefined, dp = 2): string {
  if (n === undefined || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: dp,
    maximumFractionDigits: dp,
  });
  return (n < 0 ? "−$" : "$") + abs;
}

export function signedUsd(n: number | undefined, dp = 2): string {
  if (n === undefined || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: dp,
    maximumFractionDigits: dp,
  });
  return (n < 0 ? "−$" : "+$") + abs;
}

/**
 * "2h", "3d", "in 4m", "closed".
 *
 * Deliberately terse: it sits in a corner of a card next to a price, and
 * "closes in about three hours" there is noise, not information.
 */
export function until(ms: number | undefined): string | null {
  if (!ms || !Number.isFinite(ms)) return null;
  const d = ms - Date.now();
  if (d <= 0) return "closed";
  const mins = Math.round(d / 60_000);
  if (mins < 60) return mins + "m";
  const hours = Math.round(mins / 60);
  // 24, not 48: "47h" is not a span anyone says out loud, and next to a
  // price it reads as a number to compare rather than a time.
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

/** The choice a reader would lead with: the likeliest one that is quoted. */
export function leadChoice(m: Market) {
  const quoted = m.choices.filter((c) => c.chance !== undefined);
  if (!quoted.length) return m.choices[0];
  return quoted.reduce((best, c) => ((c.chance ?? 0) > (best.chance ?? 0) ? c : best));
}
