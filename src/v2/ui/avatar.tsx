/**
 * UserAvatar — a deterministic, generative profile picture (pfp).
 *
 * The same seed always produces the same avatar, so a person reads as the
 * same person on every screen and on every device. The Rift mobile app
 * implements the EXACT same algorithm (FNV-1a hash + this fixed palette, same
 * c1/c2/angle maths), so a handle renders identically on web and native — do
 * NOT "improve" the maths here without changing it there too.
 *
 * Pure presentation: a disc filled with a two-colour linear gradient at a
 * hashed angle, a 2px midnight ring, and the initials in cream with a thin
 * midnight outline (paint-order: stroke) so they stay legible over any
 * gradient. When `animated`, a translucent conic-gradient sheen rotates slowly
 * (~9s) behind the initials; it is disabled under prefers-reduced-motion.
 */
import { type CSSProperties, useEffect, useId } from "react";

/** Fixed palette — order is part of the contract (shared with mobile). */
const PALETTE = ["#B7FF32", "#9254E9", "#E8683C", "#5B74C9", "#2BB9A8", "#F2B33D"];

const MIDNIGHT = "var(--color-midnight)";
const CREAM = "var(--color-cream)";

/** FNV-1a 32-bit hash over the lowercased seed. */
function fnv1a(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** First 1–2 alphanumerics of the label, uppercased. */
function initialsFrom(label: string): string {
  return label.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase();
}

/**
 * Inject the shimmer keyframes + reduced-motion guard once. Kept as a global
 * stylesheet (rather than inline styles) so the `prefers-reduced-motion`
 * media query can switch the animation off — an inline `animation` could not
 * be overridden that way.
 */
const SHIMMER_STYLE_ID = "rift-avatar-shimmer-style";
function ensureShimmerStyle() {
  if (typeof document === "undefined" || document.getElementById(SHIMMER_STYLE_ID)) return;
  const el = document.createElement("style");
  el.id = SHIMMER_STYLE_ID;
  el.textContent =
    "@keyframes rift-avatar-spin{to{transform:rotate(360deg)}}" +
    ".rift-avatar-shimmer{animation:rift-avatar-spin 9s linear infinite}" +
    "@media (prefers-reduced-motion: reduce){.rift-avatar-shimmer{animation:none}}";
  document.head.appendChild(el);
}

export function UserAvatar({
  seed,
  size = 36,
  displayName,
  animated = false,
  className,
  style,
}: {
  /** Stable identity seed: handle/username, else wallet address, else "rift". */
  seed: string;
  size?: number;
  /** Source for the initials (falls back to `seed`). */
  displayName?: string;
  /** Slow conic-gradient sheen behind the initials (off under reduced motion). */
  animated?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const uid = useId();
  const gradId = `rift-av-${uid.replace(/:/g, "")}`;

  useEffect(() => {
    if (animated) ensureShimmerStyle();
  }, [animated]);

  const base = (seed || "").trim().toLowerCase() || "rift";
  const hash = fnv1a(base);

  const c1 = PALETTE[hash % 6];
  let j = Math.floor(hash / 6) % 6;
  if (j === hash % 6) j = (j + 1) % 6;
  const c2 = PALETTE[j];
  const angle = Math.floor(hash / 36) % 360;

  const label = (displayName && displayName.trim()) || seed || "";
  const initials = initialsFrom(label);

  // Gradient vector through the centre at `angle` (objectBoundingBox units).
  const rad = (angle * Math.PI) / 180;
  const x1 = 0.5 - Math.cos(rad) / 2;
  const y1 = 0.5 - Math.sin(rad) / 2;
  const x2 = 0.5 + Math.cos(rad) / 2;
  const y2 = 0.5 + Math.sin(rad) / 2;

  const r = size / 2 - 1; // leave room for the 2px ring
  const fontSize = initials.length >= 2 ? size * 0.4 : size * 0.48;

  return (
    <span
      role="img"
      aria-label={`${label || "Rift"} avatar`}
      className={className}
      style={{
        position: "relative",
        display: "inline-block",
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: "50%",
        overflow: "hidden",
        ...style,
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden="true"
        style={{ position: "absolute", inset: 0, display: "block" }}
      >
        <defs>
          <linearGradient id={gradId} x1={x1} y1={y1} x2={x2} y2={y2}>
            <stop offset="0%" stopColor={c1} />
            <stop offset="100%" stopColor={c2} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill={`url(#${gradId})`} stroke={MIDNIGHT} strokeWidth={2} />
      </svg>

      {animated && (
        <span
          aria-hidden="true"
          className="rift-avatar-shimmer"
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: "50%",
            opacity: 0.55,
            background:
              "conic-gradient(from 0deg, transparent 0deg, rgba(245,240,223,0.55) 60deg, transparent 150deg, transparent 230deg, rgba(11,10,15,0.45) 300deg, transparent 360deg)",
          }}
        />
      )}

      {initials && (
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          aria-hidden="true"
          style={{ position: "absolute", inset: 0, display: "block" }}
        >
          <text
            x={size / 2}
            y={size / 2}
            textAnchor="middle"
            dominantBaseline="central"
            fontFamily="var(--font-sans)"
            fontWeight={800}
            fontSize={fontSize}
            fill={CREAM}
            stroke={MIDNIGHT}
            strokeWidth={Math.max(1, size * 0.06)}
            paintOrder="stroke"
            style={{ userSelect: "none" }}
          >
            {initials}
          </text>
        </svg>
      )}
    </span>
  );
}

export default UserAvatar;
