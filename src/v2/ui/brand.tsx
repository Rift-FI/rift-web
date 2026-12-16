/**
 * Rift brand-v2 primitives.
 *
 * Distinctive, poster-grade building blocks for the brand-v2 redesign:
 * poster headlines, mono micro-labels, original CSS/SVG blobs + doodles, a
 * marked mascot slot, the cream hero balance card, quick-action squircles,
 * promo banner, speech bubble, address display, number keypad and
 * hold-to-confirm. Pure presentation — no data fetching, no network, no
 * business logic. Phase-3 screens (Home, Advanced, flows) consume these.
 *
 * Tokens (styles/tailwind.css):
 *  - surfaces/text that FLIP with theme → `bg-card`, `bg-canvas`, `text-ink`,
 *    `text-ink-2`, `text-ink-3`, `border-hairline(-strong)`.
 *  - lime action fill → `bg-accent-solid`; text on lime → `text-on-accent`.
 *  - violet accent text → `text-accent-primary`.
 *  - raw, theme-INDEPENDENT palette → `--color-lime`, `--color-violet`,
 *    `--color-cream`, `--color-midnight`, `--color-on-accent`,
 *    `--color-lime-soft`, `--color-violet-soft`. Surfaces that are ALWAYS
 *    cream/lime (hero card, cream promo, speech bubble, hold-to-confirm
 *    track) use these + `text-midnight`, never `text-ink`, so they stay
 *    legible in dark mode.
 *  - radius → `rounded-hero` (36), `rounded-3xl` (28); hard sticker shadow
 *    → `shadow-hard`; display face → `font-display` (Bricolage); mono →
 *    `font-mono` (JetBrains Mono).
 *
 * Note on the poster/display/balance/amount type scale: the matching
 * `--font-*` tokens store a `size line-height weight` shorthand (e.g.
 * `72px 64px 800`) which is not a usable Tailwind font-family utility, so
 * the scale is applied here via the `TYPE` inline-style presets below,
 * which mirror those token values exactly (see §2 of the brand spec).
 */
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { ArrowRight, Check, Copy, Delete, Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";

/* ── Raw palette (theme-independent) ───────────────────────────────── */

const LIME = "var(--color-lime)";
const VIOLET = "var(--color-violet)";
const CREAM = "var(--color-cream)";
const MIDNIGHT = "var(--color-midnight)";

type AccentColor = "lime" | "violet";
type DoodleColor = "lime" | "violet" | "cream" | "midnight";

const COLOR: Record<string, string> = {
  lime: LIME,
  violet: VIOLET,
  cream: CREAM,
  midnight: MIDNIGHT,
};
/** Map a brand name to its CSS value; pass any other string through as-is. */
function colorValue(c: string): string {
  return COLOR[c] ?? c;
}

/* ── Type scale (mirrors styles/tailwind.css --font-* tokens, §2) ───── */

const DISPLAY = "var(--font-display)"; // Bricolage Grotesque 800
const MONO = "var(--font-mono)"; // JetBrains Mono
const UI = "var(--font-sans)"; // Plus Jakarta Sans

/** Named type presets. Family + size + line-height + weight + tracking. */
export const TYPE = {
  poster: { fontFamily: DISPLAY, fontSize: 72, lineHeight: "64px", fontWeight: 800, letterSpacing: "-0.04em" },
  "display-xl": { fontFamily: DISPLAY, fontSize: 56, lineHeight: "52px", fontWeight: 800, letterSpacing: "-0.03em" },
  "display-l": { fontFamily: DISPLAY, fontSize: 40, lineHeight: "40px", fontWeight: 800, letterSpacing: "-0.025em" },
  "display-m": { fontFamily: DISPLAY, fontSize: 28, lineHeight: "30px", fontWeight: 800, letterSpacing: "-0.02em" },
  balance: { fontFamily: UI, fontSize: 56, lineHeight: "56px", fontWeight: 800, letterSpacing: "-0.03em", fontVariantNumeric: "tabular-nums lining-nums" },
  "amount-xl": { fontFamily: UI, fontSize: 64, lineHeight: "64px", fontWeight: 800, letterSpacing: "-0.03em", fontVariantNumeric: "tabular-nums lining-nums" },
  micro: { fontFamily: MONO, fontSize: 11, lineHeight: "14px", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase" },
} satisfies Record<string, CSSProperties>;

export type PosterSize = "poster" | "display-xl" | "display-l" | "display-m";

/* ── prefers-reduced-motion ────────────────────────────────────────── */

/** Live `prefers-reduced-motion: reduce` flag. */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

/* ── Emphasis + PosterTitle ────────────────────────────────────────── */

export type EmphasisMark = "ellipse" | "squiggle" | "color";

/**
 * One emphasized word inside a poster headline. Either wrapped with a
 * hand-drawn ellipse, underlined with a squiggle, or recolored — one per
 * headline (brand rule). Inline; keeps the word on one line.
 */
export function Emphasis({
  children,
  mark = "ellipse",
  color = "lime",
  className,
}: {
  children: ReactNode;
  /** `ellipse` draws around, `squiggle` underlines, `color` recolors. */
  mark?: EmphasisMark;
  /** Accent used for the mark (and the text when `mark="color"`). */
  color?: AccentColor;
  className?: string;
}) {
  const stroke = color === "violet" ? VIOLET : LIME;

  if (mark === "color") {
    return (
      <span className={cn("whitespace-nowrap", className)} style={{ color: stroke }}>
        {children}
      </span>
    );
  }

  return (
    <span className={cn("relative inline-block whitespace-nowrap", className)}>
      <span className="relative z-[1]">{children}</span>
      {mark === "ellipse" ? (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 200 80"
          preserveAspectRatio="none"
          className="pointer-events-none absolute z-0"
          style={{ inset: "-8px -14px" }}
        >
          <path
            d="M20 45C10 15 90 5 150 10S205 40 180 62 40 78 22 55"
            stroke={stroke}
            strokeWidth={4}
            fill="none"
            strokeLinecap="round"
          />
        </svg>
      ) : (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 120 12"
          preserveAspectRatio="none"
          className="pointer-events-none absolute left-0 z-0"
          style={{ bottom: "-0.14em", width: "100%", height: "0.26em" }}
        >
          <path d="M2 9C30 3 60 2 118 5" stroke={stroke} strokeWidth={4} fill="none" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
}

/**
 * Poster headline (Bricolage, huge, tight). Pass plain `children`; to mark
 * one word either wrap it in <Emphasis> inline, or set the `emphasis`
 * string prop (auto-wraps the first match when `children` is a string).
 */
export function PosterTitle({
  children,
  emphasis,
  mark = "ellipse",
  emphasisColor = "lime",
  size = "poster",
  as: Tag = "h1",
  className,
  style,
}: {
  children: ReactNode;
  /** Word to emphasize; only used when `children` is a plain string. */
  emphasis?: string;
  mark?: EmphasisMark;
  emphasisColor?: AccentColor;
  size?: PosterSize;
  as?: "h1" | "h2" | "h3" | "p";
  className?: string;
  style?: CSSProperties;
}) {
  let content: ReactNode = children;
  if (emphasis && typeof children === "string") {
    const i = children.indexOf(emphasis);
    if (i >= 0) {
      content = (
        <>
          {children.slice(0, i)}
          <Emphasis mark={mark} color={emphasisColor}>
            {emphasis}
          </Emphasis>
          {children.slice(i + emphasis.length)}
        </>
      );
    }
  }
  return (
    <Tag className={cn("text-pretty", className)} style={{ ...TYPE[size], ...style }}>
      {content}
    </Tag>
  );
}

/* ── MicroLabel ────────────────────────────────────────────────────── */

/** `YOUR MONEY` — uppercase mono micro-label. Muted by default. */
export function MicroLabel({
  children,
  brackets = false,
  as: Tag = "span",
  className,
  style,
}: {
  children: ReactNode;
  /** Opt-in `[ … ]` wrap (off by default). */
  brackets?: boolean;
  as?: "span" | "p" | "div";
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <Tag className={cn("inline-block text-ink-2", className)} style={{ ...TYPE.micro, ...style }}>
      {brackets ? <>{"[ "}{children}{" ]"}</> : children}
    </Tag>
  );
}

/* ── Blob (organic violet/lime shape, bleeds off edges) ────────────── */

/** Blob paths are centered on the origin; drawn inside translate(100 100). */
const BLOB_PATHS = [
  "M53.6,-62.6C68.4,-51.5,78.4,-33.9,80.9,-15.3C83.4,3.3,78.4,22.9,67.9,38.2C57.4,53.5,41.4,64.5,23.9,70.6C6.4,76.7,-12.6,77.9,-29.9,71.8C-47.2,65.7,-62.8,52.3,-71.6,35.3C-80.4,18.3,-82.4,-2.3,-76.9,-20.3C-71.4,-38.3,-58.4,-53.7,-43.1,-64.3C-27.8,-74.9,-10.2,-80.7,4.9,-86.6C20,-92.5,38.8,-73.7,53.6,-62.6Z",
  "M50.9,-57.3C65.2,-46.4,75.4,-29.7,77.9,-12.1C80.4,5.5,75.2,24,64.6,38.5C54,53,38,63.5,20.3,69.9C2.6,76.3,-16.8,78.6,-33.9,72.3C-51,66,-65.8,51.1,-73.4,33.3C-81,15.5,-81.4,-5.2,-74.6,-22.6C-67.8,-40,-53.8,-54.1,-38.1,-64.6C-22.4,-75.1,-5,-82,10.9,-80.8C26.8,-79.6,36.6,-68.2,50.9,-57.3Z",
  "M46.4,-54.8C59.3,-44.1,68.3,-29.2,71.6,-12.8C74.9,3.6,72.5,21.5,63.5,35.3C54.5,49.1,38.9,58.8,22.1,64.8C5.3,70.8,-12.7,73.1,-29.3,67.8C-45.9,62.5,-61.1,49.6,-69.4,33.3C-77.7,17,-79.1,-2.7,-73.1,-19.7C-67.1,-36.7,-53.7,-51,-38.4,-61.3C-23.1,-71.6,-5.9,-77.9,9.4,-77.3C24.7,-76.7,33.5,-65.5,46.4,-54.8Z",
];

/**
 * Decorative organic blob. Position it yourself (absolute) via `className`;
 * it bleeds off edges by design. Purely decorative (aria-hidden).
 */
export function Blob({
  color = "violet",
  variant = 1,
  size = 240,
  opacity = 1,
  className,
  style,
}: {
  color?: AccentColor | (string & {});
  /** 1 | 2 | 3 — three organic shapes. */
  variant?: 1 | 2 | 3;
  size?: number;
  opacity?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 200 200"
      width={size}
      height={size}
      className={cn("pointer-events-none", className)}
      style={{ opacity, ...style }}
    >
      <g transform="translate(100 100)">
        <path d={BLOB_PATHS[(variant - 1) % BLOB_PATHS.length]} fill={colorValue(color)} />
      </g>
    </svg>
  );
}

/* ── Doodle (sparkles, bursts, crowns, squiggles, ellipse, star) ───── */

export type DoodleKind = "sparkle" | "star" | "crown" | "burst" | "squiggle" | "ellipse";

/** viewBox + width:height aspect ratio per doodle. */
const DOODLE_META: Record<DoodleKind, { vb: string; aspect: number; filled: boolean }> = {
  sparkle: { vb: "0 0 24 24", aspect: 1, filled: true },
  star: { vb: "0 0 24 24", aspect: 1, filled: true },
  crown: { vb: "0 0 24 20", aspect: 24 / 20, filled: false },
  burst: { vb: "0 0 24 24", aspect: 1, filled: false },
  squiggle: { vb: "0 0 120 12", aspect: 10, filled: false },
  ellipse: { vb: "0 0 200 80", aspect: 2.5, filled: false },
};

/**
 * Decorative sticker-bomb doodle. One shape, brand color, your size.
 * Purely decorative (aria-hidden); position via `className`.
 */
export function Doodle({
  kind = "sparkle",
  color = "lime",
  size = 28,
  strokeWidth = 3,
  className,
  style,
}: {
  kind?: DoodleKind;
  color?: DoodleColor | (string & {});
  size?: number;
  /** Stroke width for the outline kinds (crown, burst, squiggle, ellipse). */
  strokeWidth?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const meta = DOODLE_META[kind];
  const fill = colorValue(color);
  const height = Math.round(size / meta.aspect);
  const strokeProps = { stroke: fill, strokeWidth, fill: "none", strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={meta.vb}
      width={size}
      height={height}
      className={cn("pointer-events-none", className)}
      style={style}
    >
      {kind === "sparkle" && (
        <path
          d="M12 0.5C13 6.8 17.2 11 23.5 12C17.2 13 13 17.2 12 23.5C11 17.2 6.8 13 0.5 12C6.8 11 11 6.8 12 0.5Z"
          fill={fill}
        />
      )}
      {kind === "star" && (
        <path
          d="M12 1.5l2.9 6.6 7.1.7-5.3 4.8 1.5 7-6.2-3.7-6.2 3.7 1.5-7L2 8.8l7.1-.7L12 1.5Z"
          fill={fill}
        />
      )}
      {kind === "crown" && <path d="M3 16l-1.3-9.5 6 4L12 3l4.3 7.5 6-4L21 16H3Z" {...strokeProps} />}
      {kind === "burst" &&
        Array.from({ length: 8 }).map((_, i) => {
          const a = (i * Math.PI) / 4;
          const c = 12;
          return (
            <line
              key={i}
              x1={c + Math.cos(a) * 4.5}
              y1={c + Math.sin(a) * 4.5}
              x2={c + Math.cos(a) * 11}
              y2={c + Math.sin(a) * 11}
              {...strokeProps}
            />
          );
        })}
      {kind === "squiggle" && <path d="M2 9C30 3 60 2 118 5" {...strokeProps} strokeWidth={4} />}
      {kind === "ellipse" && (
        <path d="M20 45C10 15 90 5 150 10S205 40 180 62 40 78 22 55" {...strokeProps} strokeWidth={4} />
      )}
    </svg>
  );
}

/* ── MascotSlot (clearly-marked commissioned-art placeholder) ──────── */

export type MascotPose =
  | "home"
  | "activity"
  | "advanced"
  | "settings"
  | "send"
  | "success"
  | "error"
  | "empty"
  | "loading"
  | "kyc";

const POSE_HINT: Record<MascotPose, string> = {
  home: "waving hello",
  activity: "watching a pulse line",
  advanced: "examining a cog, thinking",
  settings: "holding a little gear",
  send: "leaning forward, arm extended",
  success: "arms up, cheering",
  error: "worried, with a sweat bead",
  empty: "shrugging",
  loading: "glancing up, waiting",
  kyc: "holding an ID shield",
};

/**
 * The Rift character — rendered from the brand illustration: a streetwear kid
 * (afro, shades, oversized tee with the Rift tennis-ball logo, chain, cargos)
 * cropped to a half-body so he "emerges" from the bottom edge of the slot —
 * shoes and lower legs sit below the fold. Two outfits ship so he always reads
 * against his background:
 *   • public/mascot-light.png — WHITE outfit, for dark / midnight surfaces
 *   • public/mascot-dark.png  — BLACK outfit, for light / cream surfaces
 * `tone` chooses which: "auto" (default) swaps with the app theme (`html.dark`);
 * "on-light" pins the black outfit (cream/lime cards that stay light in both
 * themes); "on-dark" pins the white outfit. The `pose` prop is kept for the API
 * and the accessible label; the artwork is currently pose-independent. Any
 * unknown pose falls through to "home".
 */
/** width ÷ height of the half-body crop — the slot box matches it so the
 *  figure fills the box with no dead headroom (`size` is the figure height). */
const MASCOT_ASPECT = 1.34;

export function MascotSlot({
  pose = "home",
  size = 120,
  tone = "auto",
  fill = false,
  className,
  style,
}: {
  pose?: MascotPose;
  /** Figure height in px; the box auto-widens to the art's aspect. */
  size?: number;
  /** Which outfit to show against the slot's background. */
  tone?: "auto" | "on-light" | "on-dark";
  /** Stretch to the parent instead of using `size` (e.g. the hero blob). */
  fill?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const p: MascotPose = pose in POSE_HINT ? pose : "home";
  // The cutout fills the slot and sits flush on the bottom edge (emerging).
  const imgCls = "pointer-events-none absolute inset-0 h-full w-full select-none object-contain object-bottom";
  return (
    <div
      data-mascot-slot=""
      data-pose={pose}
      role="img"
      aria-label={`Rift character — ${p} pose (${POSE_HINT[p]})`}
      className={cn("relative flex items-end justify-center overflow-hidden", fill && "h-full w-full", className)}
      style={fill ? style : { width: Math.round(size * MASCOT_ASPECT), height: size, ...style }}
    >
      {tone === "on-light" ? (
        <img src="/mascot-dark.png" alt="" aria-hidden="true" draggable={false} className={imgCls} />
      ) : tone === "on-dark" ? (
        <img src="/mascot-light.png" alt="" aria-hidden="true" draggable={false} className={imgCls} />
      ) : (
        <>
          {/* dark theme → white outfit; light theme → black outfit */}
          <img src="/mascot-light.png" alt="" aria-hidden="true" draggable={false} className={cn(imgCls, "hidden dark:block")} />
          <img src="/mascot-dark.png" alt="" aria-hidden="true" draggable={false} className={cn(imgCls, "dark:hidden")} />
        </>
      )}
    </div>
  );
}

/* ── HeroBalanceCard ───────────────────────────────────────────────── */

/**
 * The home hero: a cream card (radius 36, 2px midnight outline + hard
 * shadow) with a wavy right edge bleeding into a lime blob, a mascot slot
 * breaking out top-right, the balance (label + eye toggle + big tabular
 * number), a currency-pill slot and a secondary ≈KSh line.
 *
 * Presentation only — pass the already-formatted `balance` and `secondary`.
 * `hidden`/`onToggleHidden` are optional; if `onToggleHidden` is omitted the
 * eye toggle manages its own state so the card still works in mockups.
 */
export function HeroBalanceCard({
  balance,
  label = "Balance",
  handle,
  hidden,
  onToggleHidden,
  secondary,
  currencyPill,
  mascot,
  hiddenPlaceholder = "••••••",
  className,
  style,
}: {
  /** Formatted balance, e.g. "$6.05". */
  balance: ReactNode;
  label?: ReactNode;
  /** The owner's handle (without "@"). Rendered as a small mono identity pill;
   *  omit (or pass empty) to hide it gracefully. */
  handle?: string;
  /** Controlled hidden state. Omit to let the card manage it internally. */
  hidden?: boolean;
  onToggleHidden?: () => void;
  /** Secondary currency line, e.g. "≈ KSh 781.30". */
  secondary?: ReactNode;
  /** Currency selector pill (flag + code + chevron). */
  currencyPill?: ReactNode;
  /** Mascot slot, top-right. Usually <MascotSlot pose="home" />. */
  mascot?: ReactNode;
  hiddenPlaceholder?: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const [internalHidden, setInternalHidden] = useState(false);
  const controlled = onToggleHidden !== undefined;
  const isHidden = controlled ? !!hidden : internalHidden;
  const toggle = controlled ? onToggleHidden! : () => setInternalHidden((v) => !v);

  return (
    <section
      data-testid="hero-balance-card"
      className={cn(
        "relative overflow-hidden rounded-hero border-2 border-midnight p-5 shadow-hard",
        className,
      )}
      style={{ background: CREAM, color: MIDNIGHT, ...style }}
    >
      {/* Wavy right edge into a lime blob. */}
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 100 300"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-y-0 right-0 h-full"
        style={{ width: "42%" }}
      >
        <path d="M34 0C14 48 52 92 26 150S12 250 38 300L100 300L100 0Z" fill={LIME} />
      </svg>

      {/* Mascot filling the lime blob, bottom-right, emerging from the floor.
          Sized by card height so it stays big on desktop and sane on mobile;
          sits below the content (z-[5]) so the balance always wins. */}
      {mascot && <div className="pointer-events-none absolute bottom-0 right-0 top-0 z-[5] w-[46%] max-w-[360px]">{mascot}</div>}

      <div className="relative z-10 max-w-[68%]">
        {handle && (
          <span
            data-testid="hero-handle"
            className="mb-2.5 inline-flex max-w-full items-center truncate rounded-pill border px-2.5 py-[3px]"
            style={{
              fontFamily: MONO,
              fontSize: 11,
              lineHeight: "14px",
              fontWeight: 700,
              letterSpacing: "0.01em",
              color: MIDNIGHT,
              borderColor: "rgba(11,10,15,0.18)",
              background: "rgba(11,10,15,0.04)",
            }}
          >
            @{handle}
          </span>
        )}
        <div className="flex items-center gap-2">
          <span style={{ ...TYPE.micro, color: MIDNIGHT, opacity: 0.6 }}>{label}</span>
          <button
            type="button"
            onClick={toggle}
            aria-pressed={isHidden}
            aria-label={isHidden ? "Show balance" : "Hide balance"}
            data-testid="hero-balance-toggle"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-midnight/5"
            style={{ color: MIDNIGHT }}
          >
            {isHidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>

        <div className="mt-2 tabular-numeric" style={{ ...TYPE.balance, color: MIDNIGHT }} data-testid="hero-balance-value">
          {isHidden ? hiddenPlaceholder : balance}
        </div>

        {currencyPill && <div className="mt-3">{currencyPill}</div>}

        {secondary && (
          <div className="mt-2 text-[14px] font-medium tabular-numeric" style={{ color: MIDNIGHT, opacity: 0.6 }}>
            {secondary}
          </div>
        )}
      </div>
    </section>
  );
}

/* ── QuickActions ──────────────────────────────────────────────────── */

export type QuickActionItem = {
  icon: ReactNode;
  label: ReactNode;
  onClick?: () => void;
  href?: string;
  disabled?: boolean;
  testId?: string;
  "aria-label"?: string;
};

/**
 * Four equal squircles (radius 28) — lime icon over an ink label. Classic
 * home-screen quick actions (Send, Add funds, Withdraw, More). Pass exactly
 * the items you want; the grid sizes to `items.length` columns.
 */
export function QuickActions({ items, className }: { items: QuickActionItem[]; className?: string }) {
  return (
    <div
      className={cn("grid gap-3", className)}
      style={{ gridTemplateColumns: `repeat(${Math.max(items.length, 1)}, minmax(0, 1fr))` }}
    >
      {items.map((item, i) => {
        const inner = (
          <>
            <span className="flex h-6 w-6 items-center justify-center" style={{ color: LIME }} aria-hidden="true">
              {item.icon}
            </span>
            <span className="text-center text-[13px] font-semibold leading-tight text-ink">{item.label}</span>
          </>
        );
        const cls = cn(
          "flex aspect-square flex-col items-center justify-center gap-1.5 overflow-hidden rounded-3xl border border-hairline bg-card px-1.5",
          "transition-transform duration-150 active:scale-[0.97]",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
          item.disabled ? "pointer-events-none opacity-50" : "cursor-pointer",
        );
        return item.href ? (
          <a key={i} href={item.href} data-testid={item.testId} aria-label={item["aria-label"]} className={cls}>
            {inner}
          </a>
        ) : (
          <button
            key={i}
            type="button"
            onClick={item.onClick}
            disabled={item.disabled}
            data-testid={item.testId}
            aria-label={item["aria-label"]}
            className={cls}
          >
            {inner}
          </button>
        );
      })}
    </div>
  );
}

/* ── PromoBanner ───────────────────────────────────────────────────── */

export type PromoCTA = {
  /** Omit for a lime circular arrow button; provide for a lime pill. */
  label?: ReactNode;
  onClick?: () => void;
  href?: string;
  "aria-label"?: string;
};

/**
 * Full-width promo (radius 36). Cream or violet takeover, display-m
 * headline, optional sub-line, and a lime CTA (circular arrow or pill).
 * `art` bleeds off the right edge (blob/doodle/mascot).
 */
export function PromoBanner({
  variant = "cream",
  headline,
  description,
  cta,
  art,
  className,
}: {
  variant?: "cream" | "violet";
  headline: ReactNode;
  description?: ReactNode;
  cta?: PromoCTA;
  art?: ReactNode;
  className?: string;
}) {
  const onCream = variant === "cream";
  const fg = onCream ? MIDNIGHT : CREAM;

  const ctaPill = cta && (
    <span
      className="inline-flex items-center gap-2 rounded-pill px-4 py-2 text-[14px] font-bold"
      style={{ background: LIME, color: MIDNIGHT }}
    >
      {cta.label}
      <ArrowRight className="h-4 w-4" />
    </span>
  );
  const ctaCircle = cta && (
    <span
      className="inline-flex h-11 w-11 items-center justify-center rounded-full"
      style={{ background: LIME, color: MIDNIGHT }}
    >
      <ArrowRight className="h-5 w-5" />
    </span>
  );
  const ctaNode = cta ? (cta.label ? ctaPill : ctaCircle) : null;

  return (
    <section
      data-testid="promo-banner"
      className={cn(
        "relative flex items-center justify-between gap-4 overflow-hidden rounded-hero border-2 border-midnight p-5 shadow-hard",
        className,
      )}
      style={{ background: onCream ? CREAM : VIOLET, color: fg }}
    >
      <div className="relative z-10 min-w-0">
        <h3 style={{ ...TYPE["display-m"], color: fg }} className="text-pretty">
          {headline}
        </h3>
        {description && (
          <p className="mt-1.5 text-[14px] font-medium" style={{ color: fg, opacity: 0.72 }}>
            {description}
          </p>
        )}
      </div>

      {art && <div className="pointer-events-none absolute right-0 top-0 z-0 h-full">{art}</div>}

      {ctaNode && (
        <div className="relative z-10 flex-shrink-0">
          {cta?.href ? (
            <a href={cta.href} aria-label={cta["aria-label"] ?? (typeof cta.label === "string" ? cta.label : "Open")} className="inline-flex cursor-pointer">
              {ctaNode}
            </a>
          ) : (
            <button
              type="button"
              onClick={cta?.onClick}
              aria-label={cta?.["aria-label"] ?? (typeof cta?.label === "string" ? cta.label : "Open")}
              className="inline-flex cursor-pointer"
            >
              {ctaNode}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/* ── SpeechBubble ──────────────────────────────────────────────────── */

export type BubbleTail = "bottom-left" | "bottom-right" | "top-left" | "top-right" | "none";

/**
 * Cream speech bubble (2px midnight outline, hard shadow) with a small tail.
 * Mascot talk — keep it to a few words. Always midnight text on cream.
 */
export function SpeechBubble({
  children,
  tail = "bottom-left",
  className,
  style,
}: {
  children: ReactNode;
  tail?: BubbleTail;
  className?: string;
  style?: CSSProperties;
}) {
  const bottom = tail.startsWith("bottom");
  const left = tail.endsWith("left");
  const tailPos: CSSProperties = {
    [bottom ? "bottom" : "top"]: -7,
    [left ? "left" : "right"]: 22,
  };
  // Show the two outer borders of the rotated square so the outline reads.
  const tailBorder: CSSProperties = bottom
    ? { borderRight: `2px solid ${MIDNIGHT}`, borderBottom: `2px solid ${MIDNIGHT}` }
    : { borderLeft: `2px solid ${MIDNIGHT}`, borderTop: `2px solid ${MIDNIGHT}` };

  return (
    <div
      className={cn("relative inline-block rounded-[18px] border-2 px-4 py-2.5 shadow-hard", className)}
      style={{ background: CREAM, color: MIDNIGHT, borderColor: MIDNIGHT, ...style }}
    >
      <span className="text-[14px] font-semibold leading-[20px]">{children}</span>
      {tail !== "none" && (
        <span
          aria-hidden="true"
          className="absolute h-3 w-3 rotate-45"
          style={{ background: CREAM, ...tailBorder, ...tailPos }}
        />
      )}
    </div>
  );
}

/* ── AddressDisplay ────────────────────────────────────────────────── */

function truncateMiddle(value: string, head: number, tail: number): string {
  if (!value) return "";
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

/**
 * Mono, middle-truncated address (`0x8f3a…2b19`) with a copy button and a
 * transient copied state. The full value is in `title`/aria for a11y.
 */
export function AddressDisplay({
  address,
  head = 6,
  tail = 4,
  label = "address",
  onCopy,
  className,
}: {
  address: string;
  head?: number;
  tail?: number;
  /** Used in the copy button's aria-label, e.g. "Copy address". */
  label?: string;
  onCopy?: () => void;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const copy = async () => {
    try {
      await navigator.clipboard?.writeText(address);
    } catch {
      /* clipboard blocked */
    }
    onCopy?.();
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };

  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 rounded-pill border border-hairline bg-card px-3 py-1.5",
        className,
      )}
    >
      <span className="font-mono text-[13px] text-ink" title={address}>
        {truncateMiddle(address, head, tail)}
      </span>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : `Copy ${label}`}
        data-testid="address-copy"
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-surface-subtle hover:text-ink cursor-pointer"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-accent-primary" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
    </span>
  );
}

/* ── Keypad ────────────────────────────────────────────────────────── */

const KEYS: (string | "." | "back")[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"];

/**
 * Presentational 3×4 number pad (64px keys). It edits the `value` string and
 * calls `onChange` — nothing else. It does NO validation (no max/min/balance
 * checks); the consumer owns those. Set `decimal={false}` to drop the dot key.
 */
export function Keypad({
  value,
  onChange,
  decimal = true,
  disabled = false,
  className,
  testId,
}: {
  value: string;
  onChange: (next: string) => void;
  decimal?: boolean;
  disabled?: boolean;
  className?: string;
  testId?: string;
}) {
  const press = (k: string) => {
    if (disabled) return;
    if (k === "back") {
      onChange(value.slice(0, -1));
      return;
    }
    if (k === ".") {
      if (!decimal || value.includes(".")) return;
      onChange((value === "" ? "0" : value) + ".");
      return;
    }
    // digit
    if (value === "0") {
      if (k === "0") return;
      onChange(k);
      return;
    }
    onChange(value + k);
  };

  return (
    <div className={cn("grid grid-cols-3 gap-1", className)} data-testid={testId} role="group" aria-label="Number pad">
      {KEYS.map((k) => {
        if (k === "." && !decimal) return <span key="dot-empty" aria-hidden="true" className="h-16" />;
        const content = k === "back" ? <Delete className="mx-auto h-6 w-6" /> : k;
        return (
          <button
            key={k}
            type="button"
            disabled={disabled}
            onClick={() => press(k)}
            aria-label={k === "back" ? "Delete" : k === "." ? "Decimal point" : k}
            data-testid={testId ? `${testId}-key-${k}` : undefined}
            className={cn(
              "h-16 rounded-full text-[24px] font-semibold text-ink transition-colors duration-100",
              "active:bg-surface-subtle disabled:opacity-40",
              !disabled && "cursor-pointer",
            )}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}

/* ── HoldToConfirm ─────────────────────────────────────────────────── */

/**
 * Hold-to-confirm button: a lime fill sweeps left→right over `duration`
 * (~1s); completing the hold fires `onConfirm` once; releasing early resets.
 * Under prefers-reduced-motion it degrades to a single tap-to-confirm button
 * (no sweep). Cream/midnight sticker styling, stays legible in both themes.
 */
export function HoldToConfirm({
  label,
  onConfirm,
  disabled = false,
  duration = 1000,
  className,
  testId,
}: {
  label: ReactNode;
  onConfirm: () => void;
  disabled?: boolean;
  /** Hold time in ms before confirming. */
  duration?: number;
  className?: string;
  testId?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const [progress, setProgress] = useState(0);
  const raf = useRef<number | null>(null);
  const startAt = useRef(0);
  const done = useRef(false);

  const stop = () => {
    if (raf.current != null) cancelAnimationFrame(raf.current);
    raf.current = null;
  };
  useEffect(() => stop, []);

  const tick = () => {
    const elapsed = performance.now() - startAt.current;
    const p = Math.min(1, elapsed / Math.max(1, duration));
    setProgress(p);
    if (p >= 1) {
      stop();
      if (!done.current) {
        done.current = true;
        onConfirm();
      }
      return;
    }
    raf.current = requestAnimationFrame(tick);
  };

  const begin = () => {
    if (disabled) return;
    done.current = false;
    startAt.current = performance.now();
    stop();
    raf.current = requestAnimationFrame(tick);
  };
  const cancel = () => {
    stop();
    if (!done.current) setProgress(0);
  };

  const baseCls = cn(
    "relative inline-flex h-14 w-full select-none items-center justify-center overflow-hidden rounded-pill border-2 text-[16px] font-bold shadow-hard",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
    disabled ? "opacity-50" : "cursor-pointer",
    className,
  );

  // Reduced motion: plain tap-to-confirm (lime fill, no sweep).
  if (reduced) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && onConfirm()}
        data-testid={testId}
        className={baseCls}
        style={{ background: LIME, color: MIDNIGHT, borderColor: MIDNIGHT }}
      >
        {label}
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={begin}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      data-testid={testId}
      aria-label={typeof label === "string" ? `Hold to confirm: ${label}` : "Hold to confirm"}
      className={cn(baseCls, "touch-none")}
      style={{ background: CREAM, color: MIDNIGHT, borderColor: MIDNIGHT }}
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0"
        style={{ width: `${progress * 100}%`, background: LIME }}
      />
      <span className="relative z-[1]">{label}</span>
    </button>
  );
}
