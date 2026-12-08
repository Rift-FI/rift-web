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
