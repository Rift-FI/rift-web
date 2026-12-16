/**
 * UserAvatar — the Rift profile picture (pfp), powered by DiceBear "Open Peeps"
 * (CC0, no attribution required) rendered locally from the bundled library.
 *
 * Not initials, not a gradient: every person is an illustrated character driven
 * by a small config. Given only an identity `seed` the whole character is
 * derived from it (stable, recognisable, nothing stored). Given an explicit
 * `config` (customised in Settings) each chosen part is pinned: hairstyle,
 * expression, facial hair, glasses, mask, and skin / hair / clothing / backdrop
 * colours. Because DiceBear is deterministic we store only the tiny config —
 * never an image.
 *
 * The Rift mobile app renders the SAME style from the same config, so a handle
 * looks identical on web and native and on a rift→rift send. If you change the
 * style, the palettes, the variant lists, or the config shape, mirror it in
 * mobile `src/ui/brand/Avatar`.
 */
import { type CSSProperties, useEffect, useMemo } from "react";
import { Avatar, Style } from "@dicebear/core";
import openPeeps from "@dicebear/styles/open-peeps.json";

/* ─ Palettes (hex WITHOUT '#', the form DiceBear expects) ─ */
/** Backdrop — brand hues. */
export const BG_COLORS = ["b7ff32", "9254e9", "e8683c", "5b74c9", "2bb9a8", "f2b33d"];
/** Skin tones (from the Open Peeps definition). */
export const SKIN_COLORS = ["ffdbb4", "edb98a", "d08b5b", "ae5d29", "694d3d"];
/** Hair colours (Open Peeps "headContrast"). */
export const HAIR_COLORS = ["2c1b18", "724133", "4a312c", "ae5d29", "b58143", "d6b370", "ecdcbf", "e8e1e1", "f59797", "c93305"];
/** Clothing colours. */
export const CLOTHING_COLORS = ["8fa7df", "78e185", "ffcf77", "e279c7", "e78276", "9ddadb", "fdea6b"];

/* ─ Component variant lists (from the Open Peeps definition) ─ */
export const HEADS = [
  "afro", "bangs", "bangs2", "bantuKnots", "bear", "bun", "bun2", "buns", "cornrows", "cornrows2", "dreads1", "dreads2",
  "flatTop", "flatTopLong", "grayBun", "grayMedium", "grayShort", "hatBeanie", "hatHip", "hijab", "long", "longAfro",
  "longBangs", "longCurly", "medium1", "medium2", "medium3", "mediumBangs", "mediumBangs2", "mediumBangs3",
  "mediumStraight", "mohawk", "mohawk2", "noHair1", "noHair2", "noHair3", "pomp", "shaved1", "shaved2", "shaved3",
  "short1", "short2", "short3", "short4", "short5", "turban", "twists", "twists2",
];
export const EXPRESSIONS = [
  "smile", "smileBig", "smileLOL", "smileTeethGap", "lovingGrin1", "lovingGrin2", "cute", "cheeky", "calm", "awe",
  "blank", "eyesClosed", "eatingHappy", "driven", "explaining", "serious", "solemn", "suspicious", "contempt", "concerned",
  "concernedFear", "fear", "hectic", "tired", "old", "angryWithFang", "rage", "veryAngry", "monster", "cyclops",
];
export const FACIAL_HAIR = [
  "chin", "full", "full2", "full3", "full4", "goatee1", "goatee2", "moustache1", "moustache2", "moustache3",
  "moustache4", "moustache5", "moustache6", "moustache7", "moustache8", "moustache9",
];
export const ACCESSORIES = ["glasses", "glasses2", "glasses3", "glasses4", "glasses5", "sunglasses", "sunglasses2", "eyepatch"];
export const MASKS = ["medicalMask", "respirator"];

/** Built once; immutable and reused for every avatar. */
const STYLE = new Style(openPeeps);

export type AvatarConfig = {
  /** DiceBear seed — seeds every part that is not pinned below. */
  seed: string;
  /** Index into BG_COLORS. */
  bg: number;
  head?: string;
  expression?: string;
  /** "" = none (pinned off); undefined = seed-derived. */
  facialHair?: string;
  accessories?: string;
  mask?: string;
  /** hex (no '#'); undefined = seed-derived. */
  skin?: string;
  hair?: string;
  clothing?: string;
};

/** FNV-1a 32-bit hash over the lowercased seed. */
function fnv1a(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** The default character for an identity: seed drives everything, brand backdrop. */
export function configFromSeed(seed: string): AvatarConfig {
  const base = (seed || "").trim().toLowerCase() || "rift";
  return { seed: base, bg: fnv1a(base) % BG_COLORS.length };
}

/** A fresh random seed (used by "shuffle" in the customiser). */
export function randomSeed(): string {
  return Math.random().toString(36).slice(2, 10);
}

const stripHash = (v: unknown): string => (Array.isArray(v) ? String(v[0] ?? "") : String(v ?? "")).replace(/^#/, "");

/**
 * Expand a seed into a FULLY-pinned config by reading the parts DiceBear
 * resolves for it. Used to seed the customiser so every picker shows a definite
 * current selection and edits are WYSIWYG.
 */
export function resolveConfig(seed: string, bg: number): AvatarConfig {
  const base = (seed || "").trim().toLowerCase() || "rift";
  const o = new Avatar(STYLE, { seed: base }).toJSON().options as Record<string, unknown>;
  return {
    seed: base,
    bg,
    head: typeof o.headVariant === "string" ? o.headVariant : undefined,
    expression: typeof o.expressionVariant === "string" ? o.expressionVariant : undefined,
    facialHair: typeof o.facialHairVariant === "string" ? o.facialHairVariant : "",
    accessories: typeof o.accessoriesVariant === "string" ? o.accessoriesVariant : "",
    mask: typeof o.maskVariant === "string" ? o.maskVariant : "",
    skin: stripHash(o.skinColor) || undefined,
    hair: stripHash(o.headContrastColor) || undefined,
    clothing: stripHash(o.clothingColor) || undefined,
  };
}

/** DiceBear options for a config. */
function optionsFromConfig(c: AvatarConfig, size: number): Record<string, unknown> {
  const o: Record<string, unknown> = {
    seed: c.seed,
    size,
    backgroundColor: [BG_COLORS[c.bg] ?? BG_COLORS[0]],
    borderRadius: 50,
  };
  if (c.head) o.headVariant = [c.head];
  if (c.expression) o.expressionVariant = [c.expression];
  if (c.facialHair === "") o.facialHairProbability = 0;
  else if (c.facialHair) {
    o.facialHairVariant = [c.facialHair];
    o.facialHairProbability = 100;
  }
  if (c.accessories === "") o.accessoriesProbability = 0;
  else if (c.accessories) {
    o.accessoriesVariant = [c.accessories];
    o.accessoriesProbability = 100;
  }
  if (c.mask === "") o.maskProbability = 0;
  else if (c.mask) {
    o.maskVariant = [c.mask];
    o.maskProbability = 100;
  }
  if (c.skin) o.skinColor = [c.skin];
  if (c.hair) o.headContrastColor = [c.hair];
  if (c.clothing) o.clothingColor = [c.clothing];
  return o;
}

/** Module-level cache so the customiser's many previews stay snappy. */
const uriCache = new Map<string, string>();
const MAX_CACHE = 800;

/** Render a config to an SVG data URI (cached). */
export function avatarDataUri(config: AvatarConfig, size: number): string {
  const opts = optionsFromConfig(config, size);
  const key = JSON.stringify(opts);
  const hit = uriCache.get(key);
  if (hit) return hit;
  const uri = new Avatar(STYLE, opts).toDataUri();
  if (uriCache.size >= MAX_CACHE) uriCache.delete(uriCache.keys().next().value as string);
  uriCache.set(key, uri);
  return uri;
}

/** Compact JSON for the user record; omits seed-derived parts. */
export function serializeConfig(c: AvatarConfig): string {
  const o: Record<string, unknown> = { s: c.seed, bg: c.bg };
  if (c.head) o.h = c.head;
  if (c.expression) o.e = c.expression;
  if (c.facialHair !== undefined) o.f = c.facialHair;
  if (c.accessories !== undefined) o.a = c.accessories;
  if (c.mask !== undefined) o.m = c.mask;
  if (c.skin) o.sk = c.skin;
  if (c.hair) o.hc = c.hair;
  if (c.clothing) o.cl = c.clothing;
  return JSON.stringify(o);
}

/** Parse a stored config; null (→ fall back to seed) if malformed. */
export function parseConfig(raw: string | AvatarConfig | null | undefined): AvatarConfig | null {
  if (!raw) return null;
  try {
    const o: any = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!o || typeof o !== "object") return null;
    const seed = typeof o.seed === "string" ? o.seed : typeof o.s === "string" ? o.s : null;
    if (!seed) return null;
    const n = Number(o.bg);
    const bg = Number.isFinite(n) ? ((n % BG_COLORS.length) + BG_COLORS.length) % BG_COLORS.length : 0;
    const str = (v: unknown) => (typeof v === "string" ? v : undefined);
    return {
      seed,
      bg,
      head: str(o.h ?? o.head),
      expression: str(o.e ?? o.expression),
      facialHair: str(o.f ?? o.facialHair),
      accessories: str(o.a ?? o.accessories),
      mask: str(o.m ?? o.mask),
      skin: str(o.sk ?? o.skin),
      hair: str(o.hc ?? o.hair),
      clothing: str(o.cl ?? o.clothing),
    };
  } catch {
    return null;
  }
}

/**
 * Inject a subtle bob keyframe once, reduced-motion gated. Used only when
 * `animated` (the large account/preview avatar), never in dense lists.
 */
const BOB_STYLE_ID = "rift-avatar-bob-style";
function ensureBobStyle() {
  if (typeof document === "undefined" || document.getElementById(BOB_STYLE_ID)) return;
  const el = document.createElement("style");
  el.id = BOB_STYLE_ID;
  el.textContent =
    "@keyframes rift-avatar-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-5%)}}" +
    ".rift-avatar-bob{animation:rift-avatar-bob 3.2s ease-in-out infinite}" +
    "@media (prefers-reduced-motion: reduce){.rift-avatar-bob{animation:none}}";
  document.head.appendChild(el);
}

export function UserAvatar({
  seed,
  config,
  size = 36,
  displayName,
  animated = false,
  className,
  style,
}: {
  /** Stable identity seed: handle/username, else wallet address, else "rift". */
  seed?: string;
  /** Explicit character (customised). Overrides `seed` when present. */
  config?: AvatarConfig | null;
  size?: number;
  /** Used for the accessible label. */
  displayName?: string;
  /** Subtle idle bob (off under reduced motion). */
  animated?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  useEffect(() => {
    if (animated) ensureBobStyle();
  }, [animated]);

  const cfg = config ?? configFromSeed(seed ?? "");
  const label = (displayName && displayName.trim()) || seed || "Rift";
  const renderSize = Math.max(size, 96);
  const src = useMemo(() => avatarDataUri(cfg, renderSize), [serializeConfig(cfg), renderSize]);

  return (
    <span
      className={className}
      style={{ display: "inline-block", width: size, height: size, flexShrink: 0, lineHeight: 0, ...style }}
    >
      <img
        src={src}
        width={size}
        height={size}
        alt={`${label} avatar`}
        className={animated ? "rift-avatar-bob" : undefined}
        style={{ display: "block", width: size, height: size, borderRadius: "50%" }}
        draggable={false}
      />
    </span>
  );
}

export default UserAvatar;
