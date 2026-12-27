/**
 * Rift Arena UI — the slick public-chat pieces (web port of mobile
 * `src/ui/spaces/arena-parts.tsx`): identity ticks (KYC cyan / admin gold),
 * soft avatar message rows, the reaction picker, the "who reacted" sheet, the
 * composer emoji panel and the searchable sticker panel, plus the typing dots.
 *
 * Threading is Instagram-style: this file renders ONE message (root or reply).
 * The screen (./index.tsx) flattens a reply-of-a-reply to a single indent and
 * passes `replyingTo` so the deeper reply @mentions whoever it answered — no
 * ever-deepening columns, no vertical rails.
 *
 * A message's tick comes from its own server-stamped flags (`verified`/`admin`),
 * never recomputed on the client — see lib/social.ts.
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Check, ChevronDown, CornerUpLeft, ExternalLink, Search, SmilePlus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { UserAvatar, parseConfig } from "@/v2/ui/avatar";
import {
  QUICK_REACTIONS,
  REACTIONS,
  STICKER_CATEGORIES,
  reactionCount,
  searchStickers,
  type ArenaMsg,
  type LinkPreview,
  type Reaction,
  type Sticker,
} from "@/lib/social";

/** The identity you render with your OWN messages (your real, customised pfp). */
export interface Self {
  seed: string;
  config?: ReturnType<typeof parseConfig>;
}

/** Composer emoji palette (insert into the draft). Mirror of mobile. */
const EMOJIS = [
  "😀", "😂", "🤣", "😊", "😍", "😎", "🥳", "😭", "😮", "😤", "😩", "🥺", "😅", "😉", "🙃", "😏",
  "🫡", "🤝", "🙏", "👏", "🙌", "👀", "💪", "🫶", "🤌", "✌️", "🤞", "👊", "🫰", "🤙", "👑", "🧢",
  "🔥", "💯", "⚡", "✨", "🎉", "🥶", "💀", "😈", "🤑", "💸", "💰", "💳", "🏦", "📈", "🚀", "🏆",
  "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "💔", "❤️‍🔥", "💥", "⭐", "🌟", "💫", "🎯", "🐐",
];

/**
 * Verified = cyan tick, admin = gold tick. Admin outranks, so it shows gold.
 * The check uses `text-on-accent` (dark teal-ink) so it reads on both fills.
 */
export function Tick({ admin, size = 15 }: { admin?: boolean; size?: number }) {
  return (
    <span
      className={cn(
        "inline-flex flex-shrink-0 items-center justify-center rounded-full text-on-accent",
        admin ? "bg-amber-400" : "bg-accent-solid",
      )}
      style={{ width: size, height: size }}
      aria-label={admin ? "Admin" : "Verified"}
    >
      <Check style={{ width: size * 0.66, height: size * 0.66 }} strokeWidth={3.5} aria-hidden="true" />
    </span>
  );
}

/** Handle token inside a message body — mirrors the backend's mention parser. */
const MENTION_RE = /@([a-zA-Z0-9_]{2,30})/g;

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;

/**
 * Message text with @handles highlighted. With `linkify` (team posts only)
 * URLs become links too; everyone else's URLs stay plain text.
 */
export function renderRichText(text: string | null | undefined, linkify: boolean): ReactNode {
  if (!text) return null;
  if (!linkify) return renderWithMentions(text);
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  URL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = URL_RE.exec(text)) !== null) {
    const url = m[0].replace(/[),.;:!?\]}]+$/, "");
    if (m.index > last) out.push(<span key={`t-${i}`}>{renderWithMentions(text.slice(last, m.index))}</span>);
    out.push(
      <a key={`link-${i++}`} href={url} target="_blank" rel="noopener noreferrer nofollow ugc" className="text-accent-solid underline underline-offset-2 break-all">
        {url}
      </a>,
    );
    last = m.index + url.length;
    URL_RE.lastIndex = last;
  }
  if (last < text.length) out.push(<span key="t-end">{renderWithMentions(text.slice(last))}</span>);
  return out;
}

/** Render message text with @handles highlighted in the accent colour. */
function renderWithMentions(text: string | null | undefined): ReactNode {
  if (!text) return null;
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  MENTION_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MENTION_RE.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(
      <span key={`mention-${i++}`} className="font-bold text-accent-solid">
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function AuthorLine({
  username,
  verified,
  admin,
  mine,
  small,
}: {
  username: string;
  verified?: boolean;
  admin?: boolean;
  mine?: boolean;
  small?: boolean;
}) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className={cn("truncate font-bold", small ? "text-[12.5px]" : "text-[13.5px]", mine ? "text-accent-solid" : "text-ink")}>
        @{username}
      </span>
      {(admin || verified) && <Tick admin={admin} size={small ? 13 : 15} />}
      {admin && (
        <span className="inline-flex items-center rounded-full bg-amber-400/15 px-1.5 py-[2px] font-mono text-[9.5px] font-bold uppercase leading-none tracking-[0.06em] text-amber-500">
          Admin
        </span>
      )}
    </span>
  );
}

/* ── Typing dots ───────────────────────────────────────────────────────── */

const DOTS_STYLE_ID = "rift-arena-typing-style";
function ensureDotsStyle() {
  if (typeof document === "undefined" || document.getElementById(DOTS_STYLE_ID)) return;
  const el = document.createElement("style");
  el.id = DOTS_STYLE_ID;
  el.textContent =
    "@keyframes rift-typing-bounce{0%,80%,100%{transform:translateY(0);opacity:.35}40%{transform:translateY(-3px);opacity:1}}" +
    ".rift-typing-dot{animation:rift-typing-bounce 1.1s ease-in-out infinite}" +
    "@media (prefers-reduced-motion: reduce){.rift-typing-dot{animation:none;opacity:.65}}";
  document.head.appendChild(el);
}

/** Animated three-dot "typing…" wave (reduced-motion gated). */
export function TypingDots() {
  useEffect(() => {
    ensureDotsStyle();
  }, []);
  return (
    <span className="inline-flex items-end gap-[3px]" aria-hidden="true">
      {[0, 160, 320].map((d) => (
        <span
          key={d}
          className="rift-typing-dot inline-block h-[5px] w-[5px] rounded-full bg-accent-solid"
          style={{ animationDelay: `${d}ms` }}
        />
      ))}
    </span>
  );
}

/** A sticker rendered big (emoji + optional meme caption). */
export function StickerView({ emoji, label, size = 58 }: { emoji: string; label?: string; size?: number }) {
  return (
    <span className="flex flex-col items-center gap-1 py-0.5">
      <span className="leading-none" style={{ fontSize: size }}>
        {emoji}
      </span>
      {label ? <span className="font-mono text-[11px] font-bold tracking-[0.06em] text-ink-2">{label}</span> : null}
    </span>
  );
}

/* ── One reaction pill ─────────────────────────────────────────────────── */

/** Tap toggles yours; long-press (or right-click) opens the reactors sheet. */
function ReactionPill({
  r,
  reacted,
  onToggle,
  onViewReactors,
}: {
  r: Reaction;
  reacted: boolean;
  onToggle: () => void;
  onViewReactors: () => void;
}) {
  const timer = useRef<number | null>(null);
  const longFired = useRef(false);
  const clear = () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  };
  const start = () => {
    longFired.current = false;
    timer.current = window.setTimeout(() => {
      longFired.current = true;
      onViewReactors();
    }, 450);
  };
  return (
    <button
      type="button"
      onPointerDown={start}
      onPointerUp={clear}
      onPointerLeave={clear}
      onPointerCancel={clear}
      onContextMenu={(e) => {
        e.preventDefault();
        onViewReactors();
      }}
      onClick={() => {
        if (longFired.current) {
          longFired.current = false;
          return;
        }
        onToggle();
      }}
      aria-pressed={reacted}
      aria-label={`${reactionCount(r)} reacted ${r.emoji}`}
      className={cn(
        "inline-flex h-[26px] select-none items-center gap-1 rounded-full px-2 text-[12px] font-semibold transition-colors",
        reacted ? "bg-teal-50 text-accent-secondary ring-1 ring-accent-solid/40" : "bg-surface-subtle text-ink-2 hover:bg-tint-neutral",
      )}
    >
      <span className="text-[13px]">{r.emoji}</span>
      <span className="tabular-nums">{reactionCount(r)}</span>
    </button>
  );
}

/* ── One Arena message (root or compact reply) ─────────────────────────── */

export function ArenaMessage({
  msg,
  self,
  myName,
  compact,
  replyingTo,
  onReact,
  onAddReaction,
  onViewReactors,
  onReply,
  onDelete,
  canDelete,
  onOpenDm,
}: {
  msg: ArenaMsg;
  self?: Self;
  /** Current user's handle — used to highlight reactions you've made. */
  myName: string;
  compact?: boolean;
  /** When this reply answers another reply, the username it answered (→ @mention). */
  replyingTo?: string | null;
  onReact: (emoji: string) => void;
  onAddReaction: () => void;
  onViewReactors: () => void;
  onReply: () => void;
  onDelete?: () => void;
  canDelete?: boolean;
  /** Tapping this author's pfp / name opens their DM (amschel only). */
  onOpenDm?: () => void;
}) {
  const mine = !!msg.mine;
  const av = compact ? 30 : 38;

  const confirmDelete = () => {
    if (!canDelete || !onDelete) return;
    if (window.confirm("Delete this message? It's removed from Rift Chat for everyone.")) onDelete();
  };

  const avatar =
    mine && self ? (
      <UserAvatar seed={self.seed} config={self.config} size={av} />
    ) : (
      <UserAvatar seed={msg.username} config={parseConfig(msg.avatarConfig)} size={av} />
    );

  return (
    <div className={cn("flex gap-2.5", compact ? "mb-2.5" : "mb-4")}>
      {onOpenDm ? (
        <button type="button" onClick={onOpenDm} aria-label={`Message @${msg.username}`} title={`Message @${msg.username}`} data-testid="arena-dm-avatar" className="flex-shrink-0 cursor-pointer rounded-full transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid">
          {avatar}
        </button>
      ) : (
        <span className="flex-shrink-0">{avatar}</span>
      )}

      <div className="flex min-w-0 flex-1 flex-col items-start">
        <div className="mb-1">
          {onOpenDm ? (
            <button type="button" onClick={onOpenDm} aria-label={`Message @${msg.username}`} title={`Message @${msg.username}`} data-testid="arena-dm-name" className="cursor-pointer rounded decoration-ink-3 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid">
              <AuthorLine username={msg.username} verified={msg.verified} admin={msg.admin} mine={mine} small={compact} />
            </button>
          ) : (
            <AuthorLine username={msg.username} verified={msg.verified} admin={msg.admin} mine={mine} small={compact} />
          )}
        </div>

        {msg.sticker ? (
          <div className="flex flex-col items-start">
            {replyingTo ? <span className="mb-0.5 text-[13px] font-bold text-accent-solid">@{replyingTo}</span> : null}
            <StickerView emoji={msg.sticker} label={msg.stickerLabel} size={compact ? 48 : 58} />
          </div>
        ) : (
          <div
            className={cn(
              "max-w-full rounded-[20px] rounded-tl-[7px] px-3.5",
              compact ? "py-2" : "py-2.5",
              mine ? "bg-teal-50" : "border border-hairline bg-card",
            )}
          >
            <p className={cn("whitespace-pre-wrap break-words text-ink", compact ? "text-[14.5px] leading-[20px]" : "text-[15px] leading-[21px]")}>
              {replyingTo ? <span className="font-bold text-accent-solid">@{replyingTo} </span> : null}
              {renderRichText(msg.text, !!msg.admin)}
            </p>
          </div>
        )}
        {msg.admin && msg.links?.length ? <LinkCards links={msg.links} compact={compact} /> : null}

        {/* actions: reactions + add + reply + delete */}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {msg.reactions.map((r) => (
            <ReactionPill
              key={r.emoji}
              r={r}
              reacted={r.users.includes(myName)}
              onToggle={() => onReact(r.emoji)}
              onViewReactors={onViewReactors}
            />
          ))}
          {msg.reactions.length > 0 ? (
            <button
              type="button"
              onClick={onViewReactors}
              aria-label="See who reacted"
              className="inline-flex h-[26px] w-[26px] items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-surface-subtle"
            >
              <ChevronDown className="h-[15px] w-[15px]" aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onAddReaction}
            aria-label="Add reaction"
            className="inline-flex h-[26px] w-[26px] items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-surface-subtle"
          >
            <SmilePlus className="h-[15px] w-[15px]" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onReply}
            className="inline-flex h-[26px] items-center gap-1 rounded-full px-2 text-[12px] font-semibold text-ink-3 transition-colors hover:bg-surface-subtle"
          >
            <CornerUpLeft className="h-[13px] w-[13px]" aria-hidden="true" />
            Reply
          </button>
          {canDelete && onDelete ? (
            <button
              type="button"
              onClick={confirmDelete}
              className="inline-flex h-[26px] items-center gap-1 rounded-full px-2 text-[12px] font-semibold text-ink-3 transition-colors hover:bg-surface-subtle"
            >
              <Trash2 className="h-[13px] w-[13px]" aria-hidden="true" />
              Delete
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ── Sheets (reaction picker + reactors) ───────────────────────────────── */

const hostOf = (url: string) => (url.match(/^https?:\/\/([^/?#]+)/i)?.[1] ?? url).replace(/^www\./, "");

/** Thumbnail cards under a team post: a picture link shows the picture, a page shows its card. */
export function LinkCards({ links, compact }: { links: LinkPreview[]; compact?: boolean }) {
  return (
    <div className={cn("mt-2 flex w-full flex-col gap-2", compact ? "max-w-[300px]" : "max-w-[360px]")}>
      {links.map((l) =>
        l.kind === "image" && l.image ? (
          <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer nofollow ugc" aria-label="Open picture" data-testid="arena-link-image" className="block overflow-hidden rounded-2xl border border-hairline bg-surface-subtle hover:opacity-90 transition-opacity">
            <img src={l.image} alt="" loading="lazy" referrerPolicy="no-referrer" data-testid="arena-link-picture" className="block max-h-[420px] w-full object-cover" />
          </a>
        ) : (
          <a
            key={l.url}
            href={l.url}
            target="_blank"
            rel="noopener noreferrer nofollow ugc"
            data-testid="arena-link-card"
            className="block overflow-hidden rounded-2xl border border-hairline bg-card hover:bg-surface-subtle transition-colors cursor-pointer"
          >
            {l.image ? <img src={l.image} alt="" loading="lazy" referrerPolicy="no-referrer" data-testid="arena-link-thumb" className="block aspect-[1.91/1] w-full bg-surface-subtle object-cover" /> : null}
            <div className="flex flex-col gap-0.5 px-3 py-2.5">
              <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.05em] text-ink-3">
                <ExternalLink className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
                <span className="truncate">{l.siteName || hostOf(l.url)}</span>
              </span>
              {l.title ? <span className="line-clamp-2 text-[14px] font-bold leading-[19px] text-ink">{l.title}</span> : null}
              {l.description ? <span className="line-clamp-2 text-[12.5px] leading-[17px] text-ink-2">{l.description}</span> : null}
            </div>
          </a>
        ),
      )}
    </div>
  );
}

function SheetShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[72vh] w-full max-w-[480px] overflow-y-auto rounded-t-3xl border border-hairline bg-canvas px-5 pb-8 pt-3 sm:rounded-3xl"
      >
        <div className="mx-auto mb-3.5 h-1 w-10 rounded-full bg-hairline-strong sm:hidden" />
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-[20px] font-extrabold tracking-[-0.01em] text-ink">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1 text-ink-3 transition-colors hover:bg-surface-subtle">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Pick a reaction to add — a quick row, then the full grid. */
export function ReactionSheet({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (e: string) => void }) {
  if (!open) return null;
  return (
    <SheetShell title="React" onClose={onClose}>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {QUICK_REACTIONS.map((e) => (
          <button
            key={e}
            type="button"
            aria-label={e}
            onClick={() => onPick(e)}
            className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-subtle text-[25px] leading-none transition-colors hover:bg-tint-neutral"
          >
            {e}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-8 gap-1">
        {REACTIONS.map((e) => (
          <button
            key={e}
            type="button"
            aria-label={e}
            onClick={() => onPick(e)}
            className="flex aspect-square items-center justify-center rounded-xl text-[24px] leading-none transition-colors hover:bg-surface-subtle"
          >
            {e}
          </button>
        ))}
      </div>
      <p className="mt-3 text-center text-[12px] text-ink-3">Tap a reaction on a message to toggle it; long-press to see who reacted.</p>
    </SheetShell>
  );
}

/** Who reacted — grouped by emoji, with avatars + usernames. */
export function ReactorsSheet({ reactions, onClose }: { reactions: Reaction[] | null; onClose: () => void }) {
  if (reactions === null) return null;
  return (
    <SheetShell title="Reactions" onClose={onClose}>
      {reactions.length === 0 ? (
        <p className="py-6 text-center text-[14px] text-ink-3">No reactions yet.</p>
      ) : (
        reactions.map((r) => (
          <div key={r.emoji} className="mb-4">
            <div className="mb-2 flex items-center gap-2">
              <span className="text-[22px] leading-none">{r.emoji}</span>
              <span className="text-[13px] font-bold text-ink-2">{reactionCount(r)}</span>
            </div>
            {r.users.map((u) => (
              <div key={u} className="flex items-center gap-2.5 py-1.5">
                <UserAvatar seed={u} size={30} />
                <span className="text-[15px] text-ink">@{u}</span>
              </div>
            ))}
          </div>
        ))
      )}
    </SheetShell>
  );
}

/* ── Composer panels (emoji + stickers) ────────────────────────────────── */

export function EmojiPanel({ onPick }: { onPick: (e: string) => void }) {
  return (
    <div className="h-[248px] overflow-y-auto border-t border-hairline bg-canvas">
      <div className="grid grid-cols-8 gap-1 p-2.5">
        {EMOJIS.map((e, i) => (
          <button
            key={`${e}-${i}`}
            type="button"
            aria-label={e}
            onClick={() => onPick(e)}
            className="flex aspect-square items-center justify-center rounded-xl text-[26px] leading-none transition-colors hover:bg-surface-subtle"
          >
            {e}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Searchable sticker library: a search bar, category chips, and a results grid. */
export function StickerPanel({ onSend }: { onSend: (s: Sticker) => void }) {
  const [q, setQ] = useState("");
  const results = searchStickers(q);
  return (
    <div className="flex h-[360px] flex-col border-t border-hairline bg-canvas">
      {/* search bar */}
      <div className="px-3 pb-2 pt-3">
        <div className="flex h-[42px] items-center gap-2 rounded-full border border-hairline bg-card px-3.5">
          <Search className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search stickers & memes…"
            autoCapitalize="none"
            autoCorrect="off"
            aria-label="Search stickers"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3"
          />
          {q ? (
            <button type="button" onClick={() => setQ("")} aria-label="Clear" className="flex-shrink-0 text-ink-3">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      {/* category chips */}
      <div className="flex gap-2 overflow-x-auto px-3 pb-2">
        {STICKER_CATEGORIES.map((cat) => {
          const active = q === cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setQ(active ? "" : cat)}
              className={cn(
                "h-8 flex-shrink-0 rounded-full border px-3.5 text-[13px] font-bold capitalize transition-colors",
                active ? "border-accent-solid bg-accent-solid text-on-accent" : "border-hairline bg-card text-ink-2 hover:bg-surface-subtle",
              )}
            >
              {cat}
            </button>
          );
        })}
      </div>
      {/* results grid */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 pt-1">
        {results.length === 0 ? (
          <p className="py-6 text-center text-[14px] text-ink-3">No stickers for “{q}”.</p>
        ) : (
          <div className="grid grid-cols-4 gap-1">
            {results.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-label={s.label ?? s.emoji}
                onClick={() => onSend(s)}
                className="flex items-center justify-center rounded-2xl py-2.5 transition-colors hover:bg-surface-subtle"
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
