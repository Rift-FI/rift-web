/**
 * One icon per category, defined once.
 *
 * The list and the market page had their own copies and drifted: Crypto
 * carried a Bitcoin glyph, so an Ethereum market was labelled with
 * Bitcoin's logo. An icon that names the wrong asset is worse than no
 * icon, so the set is generic -- a category is not a ticker.
 */
import { Coins, Landmark, LineChart, Sparkles, Trophy, type LucideIcon } from "lucide-react";
import type { Category } from "@/v2/lib/hyperliquid/outcomes";

export const CATEGORY_ICON: Record<Category, LucideIcon> = {
  Sports: Trophy,
  Crypto: Coins,
  Stocks: LineChart,
  Economy: Landmark,
  Other: Sparkles,
};
