/**
 * Support DM — shared presentation pieces (web port of mobile
 * `src/ui/spaces/arena-parts.tsx`, the DM-relevant subset). Identity tick,
 * animated typing dots, the big sticker view, and the composer's emoji +
 * searchable-sticker panels.
 *
 * React-Native → React DOM + Tailwind. Every colour is a theme token so light
 * and dark stay in lock-step; nothing is a hardcoded hex. The sticker library,
 * categories and search all come from `@/lib/social` (kept in lock-step with
 * mobile), so a sticker looks identical across web and native.
 */
import { useEffect, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { STICKER_CATEGORIES, searchStickers, type Sticker } from "@/lib/social";

/** The composer emoji grid — mirror of mobile's Arena set. */
const EMOJIS = [
  "😀", "😂", "🤣", "😊", "😍", "😎", "🥳", "😭", "😮", "😤", "😩", "🥺", "😅", "😉", "🙃", "😏",
  "🫡", "🤝", "🙏", "👏", "🙌", "👀", "💪", "🫶", "🤌", "✌️", "🤞", "👊", "🫰", "🤙", "👑", "🧢",
  "🔥", "💯", "⚡", "✨", "🎉", "🥶", "💀", "😈", "🤑", "💸", "💰", "💳", "🏦", "📈", "🚀", "🏆",
  "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "💔", "❤️‍🔥", "💥", "⭐", "🌟", "💫", "🎯", "🐐",
];

/**
 * Identity tick. The server stamps who is verified/admin; we only render it.
 * A verified account gets a cyan tick; the admin (@amschel) gets a gold tick,
 * matching Rift Arena so the same person reads the same across the app.
 */
export function Tick({ admin, size = 15, className }: { admin?: boolean; size?: number; className?: string }) {
  return (
    <span
      aria-label={admin ? "Admin" : "Verified"}
      className={cn(
        "inline-flex flex-shrink-0 items-center justify-center rounded-full text-on-accent",
        admin ? "bg-amber-400" : "bg-accent-solid",
        className
      )}
      style={{ width: size, height: size }}
    >
      <Check style={{ width: size * 0.62, height: size * 0.62 }} strokeWidth={3.5} aria-hidden="true" />
    </span>
  );
}

/* Typing dots — a small three-dot wave. Injected once, reduced-motion gated. */
const DOT_STYLE_ID = "rift-dm-typing-style";
function ensureDotStyle() {
  if (typeof document === "undefined" || document.getElementById(DOT_STYLE_ID)) return;
  const el = document.createElement("style");
  el.id = DOT_STYLE_ID;
  el.textContent =
    "@keyframes rift-dm-dot{0%,80%,100%{transform:translateY(0);opacity:.35}40%{transform:translateY(-3px);opacity:1}}" +
    ".rift-dm-dot{animation:rift-dm-dot 1.1s ease-in-out infinite}" +
    "@media (prefers-reduced-motion: reduce){.rift-dm-dot{animation:none;opacity:.7}}";
  document.head.appendChild(el);
}

export function TypingDots({ className }: { className?: string }) {
  useEffect(ensureDotStyle, []);
  return (
    <span className={cn("inline-flex items-end gap-[3px]", className)} aria-hidden="true">
      {[0, 140, 280].map((delay) => (
        <span
          key={delay}
          className="rift-dm-dot h-[4.5px] w-[4.5px] rounded-full bg-accent-solid"
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  );
}

/** A sticker rendered big (emoji + optional meme caption). */
export function StickerView({ emoji, label, size = 54 }: { emoji: string; label?: string; size?: number }) {
  return (
    <span className="flex flex-col items-center gap-0.5 py-0.5 leading-none">
      <span style={{ fontSize: size, lineHeight: 1.1 }} aria-hidden={!!label}>
        {emoji}
      </span>
      {label ? (
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.08em] text-ink-2">{label}</span>
      ) : null}
    </span>
  );
}

/** Emoji picker panel — tap to append to the draft. */
export function EmojiPanel({ onPick }: { onPick: (e: string) => void }) {
  return (
    <div className="h-[220px] overflow-y-auto overscroll-contain border-t border-hairline bg-canvas p-2">
      <div className="grid grid-cols-8 gap-0.5">
        {EMOJIS.map((e, i) => (
          <button
            key={`${e}-${i}`}
            type="button"
            aria-label={e}
            onClick={() => onPick(e)}
            className="flex aspect-square items-center justify-center rounded-md text-[24px] leading-none hover:bg-surface-subtle active:scale-95 cursor-pointer"
          >
            {e}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Searchable sticker library: a search bar, category chips, results grid. */
export function StickerPanel({ onSend }: { onSend: (s: Sticker) => void }) {
  const [q, setQ] = useState("");
  const results = searchStickers(q);
  return (
    <div className="flex h-[320px] flex-col border-t border-hairline bg-canvas">
      {/* search bar */}
      <div className="px-3 pt-3 pb-2">
        <div className="flex h-10 items-center gap-2 rounded-full border border-hairline bg-card px-3.5">
          <Search className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search stickers & memes…"
            autoCapitalize="none"
            autoCorrect="off"
            aria-label="Search stickers"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink placeholder:text-ink-3 focus:outline-none"
          />
          {q ? (
            <button type="button" aria-label="Clear" onClick={() => setQ("")} className="flex-shrink-0 text-ink-3 hover:text-ink cursor-pointer">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      {/* category chips */}
      <div className="flex gap-2 overflow-x-auto px-3 pb-2 [scrollbar-width:none]">
        {STICKER_CATEGORIES.map((cat) => {
          const active = q === cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setQ(active ? "" : cat)}
              className={cn(
                "flex h-8 flex-shrink-0 items-center rounded-full border px-3.5 text-[13px] font-bold capitalize cursor-pointer",
                active ? "border-accent-solid bg-accent-solid text-on-accent" : "border-hairline bg-card text-ink-2 hover:text-ink"
              )}
            >
              {cat}
            </button>
          );
        })}
      </div>
      {/* results */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-4 pt-1">
        {results.length === 0 ? (
          <p className="py-6 text-center text-[14px] text-ink-3">No stickers for {"“"}{q}{"”"}.</p>
        ) : (
          <div className="grid grid-cols-4 gap-1">
            {results.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-label={s.label ?? s.emoji}
                onClick={() => onSend(s)}
                className="flex items-center justify-center rounded-lg py-2.5 hover:bg-surface-subtle active:scale-95 cursor-pointer"
              >
                <StickerView emoji={s.emoji} label={s.label} size={40} />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
