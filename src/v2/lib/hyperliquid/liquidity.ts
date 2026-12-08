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
 * would press. The long line is the reason, so the short one never has
 * to carry the whole meaning on its own.
 */
export function exitWords(read: ExitRead): { short: string; long: string } {
  switch (read.how) {
    case "none":
      return {
        short: "Cannot cash out yet",
        long: "Nobody is buying this right now, so you could not take your money out early. You would have to wait for the result.",
      };
    case "hard":
      return {
        short: "Hard to cash out",
        long: "Very few buyers right now. If you changed your mind today you would get back a small part of what you put in, so treat this as money you leave until the result.",
      };
    default:
      return {
        short: "Easy to cash out",
        long: "There are buyers, so you can take your money out before the result without losing much to do it.",
      };
  }
}
