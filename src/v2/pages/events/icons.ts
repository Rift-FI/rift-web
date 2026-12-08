/**
 * What a market and its answers look like: one icon per category, one
 * hue per answer, defined once.
 *
 * The list and the market page had their own copies of the icon map and
 * drifted: Crypto carried a Bitcoin glyph, so an Ethereum market was
 * labelled with Bitcoin's logo. An icon that names the wrong asset is
 * worse than no icon, so the set is generic -- a category is not a
 * ticker, and there is no football glyph here that could land on a
 * basketball game.
 *
 * Colour does the separating instead, which is the one job it can do
 * without ever being wrong. See the hue tokens in tailwind.css for why
 * there are six of them and why none of them means "good".
 */
import { Coins, Landmark, LineChart, Sparkles, Trophy, type LucideIcon } from "lucide-react";
import type { Answer, Category } from "@/v2/lib/hyperliquid/outcomes";

/**
 * The glyph and the tile colour for one category.
 *
 * One map, not two. The drift the file header describes happened because
 * the icon lived in two places; a second map holding only colours would
 * be the same mistake with a different column.
 */
export const CATEGORY_LOOK: Record<Category, { Icon: LucideIcon; fg: string; bg: string }> = {
  Sports: { Icon: Trophy, fg: "text-hue-amber", bg: "bg-hue-amber-tint" },
  Crypto: { Icon: Coins, fg: "text-hue-teal", bg: "bg-hue-teal-tint" },
  Stocks: { Icon: LineChart, fg: "text-hue-blue", bg: "bg-hue-blue-tint" },
  Economy: { Icon: Landmark, fg: "text-hue-violet", bg: "bg-hue-violet-tint" },
  Other: { Icon: Sparkles, fg: "text-hue-rose", bg: "bg-hue-rose-tint" },
};

/**
 * A dot, a bar and a label in one hue.
 *
 * The first three are Tailwind class strings, spelled out in full so the
 * compiler sees them in source; `cssVar` is the same colour for the
 * chart, which paints to a canvas and cannot be handed a class.
 */
export type Hue = { dot: string; bar: string; text: string; cssVar: string };

function hue(name: string): Hue {
  return {
    dot: `bg-hue-${name}`,
    bar: `bg-hue-${name}`,
    text: `text-hue-${name}`,
    cssVar: `--color-hue-${name}`,
  };
}

/* Written out once each so the strings above exist literally somewhere in
   the source tree, which is where Tailwind looks. */
void ["bg-hue-teal", "bg-hue-amber", "bg-hue-blue", "bg-hue-violet", "bg-hue-rose", "bg-hue-green"];
void ["text-hue-teal", "text-hue-amber", "text-hue-blue", "text-hue-violet", "text-hue-rose", "text-hue-green"];

const TEAL = hue("teal");
const AMBER = hue("amber");
const BLUE = hue("blue");
const VIOLET = hue("violet");
const ROSE = hue("rose");
const GREEN = hue("green");

/** A field of contenders. Starts at the brand hue, so the favourite is teal. */
const ROTATION: readonly Hue[] = [TEAL, AMBER, BLUE, VIOLET, ROSE, GREEN];

function isYes(label: string): boolean {
  return /^yes$/i.test(label.trim());
}
function isNo(label: string): boolean {
  return /^no$/i.test(label.trim());
}

/**
 * The hue for one answer, as drawn.
 *
 * Three cases, and the first two are the reason this is a function and
 * not an array lookup:
 *
 *  - Yes and No get green and rose, because there the colour says the
 *    same thing the word next to it already says.
 *  - A two-sided fixture gets teal and amber. Green against one team
 *    name and rose against the other would read as a tip, and we are
 *    not in the business of telling anyone which way to go.
 *  - Anything longer rotates through all six, where the only message is
 *    "this row is not that row".
 *
 * `index` is the position as rendered, not the position in the feed, so
 * the colours stay put when a list is re-sorted by chance.
 */
export function hueFor(answers: readonly Answer[], index: number): Hue {
  const label = answers[index]?.label ?? "";
  if (answers.length === 2) {
    if (isYes(label)) return GREEN;
    if (isNo(label)) return ROSE;
    return index === 0 ? TEAL : AMBER;
  }
  return ROTATION[index % ROTATION.length];
}

/** The hue for a single answer with no field around it. */
export function hueForLabel(label: string): Hue {
  if (isYes(label)) return GREEN;
  if (isNo(label)) return ROSE;
  return TEAL;
}

/* ── the thing a market is about ──────────────────────────────────── */

/**
 * The asset symbol a price market is about, or null.
 *
 * The feed carries it in `perp`, sometimes prefixed: BTC and ETH are
 * bare, while the non-crypto instruments arrive as `xyz:NVDA`,
 * `xyz:SP500`, `xyz:GOLD`. The prefix is the venue's own namespacing and
 * means nothing to a reader, so it comes off.
 */
export function symbolOf(fields: Record<string, string>): string | null {
  const raw = fields.perp ?? fields.shortName ?? fields.instrument ?? "";
  const sym = raw.split(":").pop()?.split("/")[0]?.trim().toUpperCase();
  return sym && /^[A-Z0-9]{1,6}$/.test(sym) ? sym : null;
}

/**
 * Logos, for the symbols we have one for.
 *
 * Two deliberate limits. The venue serves logos only for its crypto
 * symbols -- NVDA, SP500, GOLD, SILVER and CL all come back as its web
 * app's HTML fallback -- so it is not a source that would cover the
 * list. And these URLs are the hosts the app's image policy already
 * allows, reused from the wallet's token list rather than opening a new
 * one for four pictures.
 *
 * Everything with no entry here falls back to a monogram of the symbol
 * itself, which is never wrong and needs no network. That is the whole
 * reason the fallback is a monogram and not a generic coin: a generic
 * coin on an NVDA market says "crypto", which is a lie.
 */
const LOGO: Record<string, string> = {
  BTC: "https://coin-images.coingecko.com/coins/images/1/small/bitcoin.png",
  ETH: "https://coin-images.coingecko.com/coins/images/279/small/ethereum.png",
  SOL: "https://coin-images.coingecko.com/coins/images/4128/small/solana.png",
  ZEC: "https://coin-images.coingecko.com/coins/images/486/small/circle-zcash-color.png",
  XRP: "https://coin-images.coingecko.com/coins/images/44/small/xrp-symbol-white-128.png",
  DOGE: "https://coin-images.coingecko.com/coins/images/5/small/dogecoin.png",
};

export function logoFor(symbol: string | null): string | null {
  return symbol ? (LOGO[symbol] ?? null) : null;
}

/**
 * The symbol as it should be printed in a 36px tile.
 *
 * Four characters is what fits at a size anyone can read. Longer symbols
 * lose their tail rather than shrink, because a four letter monogram at
 * 11px beats six letters at 7px that nobody can make out.
 */
export function monogramOf(symbol: string): string {
  return symbol.length <= 4 ? symbol : symbol.slice(0, 4);
}
