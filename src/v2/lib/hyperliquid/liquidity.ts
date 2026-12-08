/**
 * Whether a person could get their money back out of a market today.
 *
 * This is the question the product was missing. The chance on a card is
 * the midpoint of a book, and a midpoint says nothing about whether
 * anyone is standing on either side of it. Measured against the live
 * venue on 2026-12-08, across 140 outcomes that had a quoted mid:
 *
 *   - 13 had no bid at all. Nobody is buying at any price, so the only
 *     way out is to wait for the result.
 *   - The rest split cleanly in two. The median round trip -- buy at the
 *     ask, sell straight back at the bid -- cost 4% of the stake. The
 *     75th percentile cost 65%. There is almost nothing in between, so a
 *     threshold at 20% sits in an empty valley rather than cutting
 *     through a crowd.
 *
 * Depth was measured too and turned out to add nothing: every outcome
 * with under $50 of bids was already over the 20% line. One number does
 * the whole job, so the label is that number and nothing else.
 *
 * The figure here is top of book, which is the right one for a $10
 * ticket. The cash out sheet walks the levels for the real proceeds of a
 * real size; this is the label, not the quote.
 */
import type { BookLevel } from "./outcomes";

export type Exit = "easy" | "hard" | "none";

/** Above this share of the stake lost on a round trip, call it hard. */
export const HARD_LOSS = 0.2;

export interface ExitRead {
  how: Exit;
  /** Share of the stake a buy-then-sell loses now. null when no bid. */
  loss: number | null;
  bid: number | null;
  ask: number | null;
}

export function readExit(depth: { bids: BookLevel[]; asks: BookLevel[] } | undefined): ExitRead | null {
  if (!depth) return null;
  const bid = depth.bids[0]?.px ?? null;
  const ask = depth.asks[0]?.px ?? null;
  // No bid means no buyer. That is not "expensive to leave", it is
  // "cannot leave", and the two deserve different words.
  if (bid === null || bid <= 0) return { how: "none", loss: null, bid: null, ask };
  if (ask === null || ask <= 0) return { how: "easy", loss: 0, bid, ask: null };
  const loss = Math.max(0, Math.min(1, (ask - bid) / ask));
  return { how: loss > HARD_LOSS ? "hard" : "easy", loss, bid, ask };
}

/**
 * What to tell someone, in the words the rest of these screens use.
 *
 * "Cash out" and not "sell", because that is the verb on the button they
 * would press.
 *
 * The short lines name what the market is FOR rather than what is wrong
 * with it. "Hard to cash out" was the first draft and it reads as a
 * verdict on the reader's judgement -- you have picked a bad one -- when
 * the fact underneath is only that this market wants patience. A label
 * that feels like an accusation gets dismissed, and a dismissed warning
 * warns nobody.
 *
 * The softening is in the tone and not in the substance. "Best left to
 * the result" says the same operational thing as the first draft, which
 * is that the money is not coming back before the market settles, and
 * the long line still spells out that leaving early costs most of the
 * stake. Anything vaguer than that would be the kind of label consumer
 * finance writes to avoid alarming people, which is how people end up
 * surprised.
 */
export function exitWords(read: ExitRead): { short: string; long: string } {
  switch (read.how) {
    case "none":
      return {
        short: "No early exit yet",
        long: "Nobody is buying this one yet, so there is no way to take your money out before the result. If you turn out to be right, you still get paid when it settles.",
      };
    case "hard":
      return {
        short: "Best left to the result",
        long: "Only a few buyers right now. You can still take your money out early, but today you would get back much less than you put in, so plan on waiting for the result.",
      };
    default:
      return {
        short: "Easy to cash out",
        long: "There are buyers, so you can take your money out before the result without losing much to do it.",
      };
  }
}
