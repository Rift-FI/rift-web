/**
 * Rift Arena — the one public room, wired to the live backend (/arena). Web port
 * of mobile `src/app/arena.tsx`.
 *
 * Data: react-query holds the feed and polls every few seconds; sends and
 * reactions apply optimistically so they feel instant, then reconcile with the
 * server's authoritative copy. Polling is the realtime floor (no socket.io on
 * web).
 *
 * Identity: the server stamps every message's username / verified / admin from
 * the author's own row — we only render it. The admin posts as @amschel with a
 * gold tick. `mine` is derived by matching the stamped username to my handle
 * (unique), so no user ids leak into the public feed.
 *
 * Threading: replies flatten to ONE indent per root (Instagram), a reply-of-a-
 * reply @mentions whoever it answered, and each root collapses behind "View N
 * replies". No ever-deepening columns.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, ChevronUp, CornerUpLeft, Send, Smile, Sticker as StickerIcon, X } from "lucide-react";
import useUser from "@/hooks/data/use-user";
import { useMyHandle } from "@/hooks/data/use-username";
import useKYCStatus from "@/hooks/data/use-kyc-status";
import { UserAvatar, parseConfig } from "@/v2/ui/avatar";
import {
  deleteArenaMessage,
  fetchArena,
  fetchTyping,
  isTempId,
  postArenaMessage,
  sendTyping,
  toggleArenaReaction,
  type PostArenaInput,
} from "@/lib/arena-api";
import { isAdminEmail, toggleReactor, type ArenaMsg, type Sticker } from "@/lib/social";
import { cn } from "@/lib/utils";
import { ArenaMessage, EmojiPanel, ReactionSheet, ReactorsSheet, StickerPanel, Tick, TypingDots, type Self } from "./parts";

const ARENA_KEY = ["arena"] as const;

let tempSeq = 0;
const tempId = () => `temp_${Date.now()}_${tempSeq++}`;

/** Group the flat feed into roots + their (flattened) replies, Instagram-style. */
function threadModel(msgs: ArenaMsg[]) {
  const byId = new Map(msgs.map((m) => [m.id, m]));
  const rootOf = (m: ArenaMsg): ArenaMsg => {
    let cur = m;
    let guard = 0;
    while (cur.parentId && byId.get(cur.parentId) && guard++ < 64) cur = byId.get(cur.parentId)!;
    return cur;
  };
  const roots = msgs.filter((m) => !m.parentId);
  return roots.map((root) => ({
    root,
    replies: msgs
      .filter((m) => m.parentId && rootOf(m).id === root.id)
      .map((m) => {
        const parent = m.parentId ? byId.get(m.parentId) : undefined;
        const replyingTo = parent && parent.id !== root.id ? parent.username : null;
        return { msg: m, replyingTo };
      }),
  }));
}

/** "@x is typing" / "@x and @y are typing" / "@x, @y and N more are typing". */
function typingLabel(users: string[]): string {
  if (users.length === 1) return `@${users[0]} is typing`;
  if (users.length === 2) return `@${users[0]} and @${users[1]} are typing`;
  return `@${users[0]}, @${users[1]} and ${users.length - 2} more are typing`;
}

/** A loading skeleton row — a soft avatar + two bars (never a spinner). */
function SkeletonRow({ wide }: { wide?: boolean }) {
  return (
    <div className="mb-4 flex animate-pulse gap-2.5">
      <span className="h-[38px] w-[38px] flex-shrink-0 rounded-full bg-surface-subtle" />
      <div className="flex-1">
        <div className="mb-2 h-3 w-24 rounded-full bg-surface-subtle" />
        <div className={cn("h-9 rounded-[20px] rounded-tl-[7px] bg-surface-subtle", wide ? "w-3/4" : "w-1/2")} />
      </div>
    </div>
  );
}

export default function Arena() {
  const navigate = useNavigate();
  const qc = useQueryClient();

  // Who am I (real session) — badges for my own messages come from here.
  const { data: user } = useUser();
  const { data: handle } = useMyHandle();
  const { isKYCVerified } = useKYCStatus();
  const email = (user?.email ?? "").toLowerCase();
  const amAdmin = isAdminEmail(email);
  const amVerified = amAdmin || isKYCVerified;
  // The admin posts as @amschel; everyone else as their real handle.
  const myName = amAdmin ? "amschel" : handle?.username || user?.displayName || (email ? email.split("@")[0] : "you");
  const avatarConfigRaw = (user as any)?.avatarConfig ?? (user as any)?.avatar_config;
  const self: Self = useMemo(
    () => ({
      seed: (amAdmin ? "amschel" : handle?.username || user?.address || "rift").toLowerCase(),
      config: parseConfig(avatarConfigRaw),
    }),
    [amAdmin, handle?.username, user?.address, avatarConfigRaw],
  );

  const arenaQ = useQuery({
    queryKey: ARENA_KEY,
    queryFn: () => fetchArena(100),
    refetchInterval: 4000,
    refetchOnWindowFocus: true,
    staleTime: 1500,
  });
  const raw = arenaQ.data;
  // `mine` is derived from the stamped username, not sent by the server.
  const msgs = useMemo<ArenaMsg[]>(() => (raw ?? []).map((m) => ({ ...m, mine: m.username === myName })), [raw, myName]);
  const model = useMemo(() => threadModel(msgs), [msgs]);

  // Who's typing — polled faster than the feed; drop our own handle.
  const typingQ = useQuery({ queryKey: ["arena-typing"], queryFn: fetchTyping, refetchInterval: 2500, staleTime: 1200 });
  const typingUsers = useMemo(() => (typingQ.data ?? []).filter((u) => u !== myName), [typingQ.data, myName]);

  const [draft, setDraft] = useState("");
  const [panel, setPanel] = useState<"none" | "emoji" | "sticker">("none");
  const [reactFor, setReactFor] = useState<string | null>(null);
  const [reactorsFor, setReactorsFor] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<ArenaMsg | null>(null);
  const [openThreads, setOpenThreads] = useState<Set<string>>(() => new Set());

  const feedRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  // Only jump to the bottom when the user SENDS or on first load — never when
  // they expand a thread or a poll brings in someone else's message.
  const pendingScroll = useRef(false);
  const didInitialScroll = useRef(false);
  // Throttle the "I'm typing" heartbeat to at most once every few seconds.
  const lastTypingPing = useRef(0);

  const reactorsMsg = reactorsFor ? msgs.find((m) => m.id === reactorsFor) : undefined;

  const faces = useMemo(() => {
    const seen: string[] = [];
    for (const m of msgs) if (!seen.includes(m.username)) seen.push(m.username);
    return seen.slice(0, 4);
  }, [msgs]);

  // First successful load → queue a jump to the newest message.
  useEffect(() => {
    if (!didInitialScroll.current && arenaQ.isSuccess) {
      didInitialScroll.current = true;
      pendingScroll.current = true;
    }
  }, [arenaQ.isSuccess]);

  // After the feed changes, honour a queued scroll-to-bottom.
  useEffect(() => {
    if (!pendingScroll.current) return;
    pendingScroll.current = false;
    requestAnimationFrame(() => {
      const el = feedRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, [msgs]);

  // Auto-grow the composer textarea up to a cap.
  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [draft]);

  const rootIdOf = (id: string): string => {
    const byId = new Map(msgs.map((m) => [m.id, m]));
    let cur = byId.get(id);
    let guard = 0;
    while (cur?.parentId && byId.get(cur.parentId) && guard++ < 64) cur = byId.get(cur.parentId);
    return cur?.id ?? id;
  };

  // ── mutations (optimistic → reconcile) ─────────────────────────────────
  const sendMut = useMutation({
    mutationFn: (v: { input: PostArenaInput; temp: string }) => postArenaMessage(v.input),
    onMutate: async ({ input, temp }) => {
      await qc.cancelQueries({ queryKey: ARENA_KEY });
      const prev = qc.getQueryData<ArenaMsg[]>(ARENA_KEY) ?? [];
      const optimistic: ArenaMsg = {
        id: temp,
        parentId: input.parentId,
        username: myName,
        verified: amVerified,
        admin: amAdmin,
        avatarConfig: avatarConfigRaw ?? undefined,
        text: input.text,
        sticker: input.sticker,
        stickerLabel: input.stickerLabel,
        reactions: [],
        mine: true,
      };
      qc.setQueryData<ArenaMsg[]>(ARENA_KEY, [...prev, optimistic]);
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(ARENA_KEY, ctx.prev);
      toast.error("Couldn't send that — try again.");
    },
    onSuccess: (real, { temp }) => {
      qc.setQueryData<ArenaMsg[]>(ARENA_KEY, (cur) => (cur ?? []).map((m) => (m.id === temp ? real : m)));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ARENA_KEY }),
  });

  const reactMut = useMutation({
    mutationFn: (v: { id: string; emoji: string }) => toggleArenaReaction(v.id, v.emoji),
    onMutate: async ({ id, emoji }) => {
      await qc.cancelQueries({ queryKey: ARENA_KEY });
      const prev = qc.getQueryData<ArenaMsg[]>(ARENA_KEY) ?? [];
      qc.setQueryData<ArenaMsg[]>(
        ARENA_KEY,
        prev.map((m) => (m.id === id ? { ...m, reactions: toggleReactor(m.reactions, emoji, myName) } : m)),
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(ARENA_KEY, ctx.prev);
      toast.error("Couldn't react — try again.");
    },
    onSuccess: (reactions, { id }) => {
      qc.setQueryData<ArenaMsg[]>(ARENA_KEY, (cur) => (cur ?? []).map((m) => (m.id === id ? { ...m, reactions } : m)));
    },
  });

  const delMut = useMutation({
    mutationFn: (id: string) => deleteArenaMessage(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ARENA_KEY });
      const prev = qc.getQueryData<ArenaMsg[]>(ARENA_KEY) ?? [];
      qc.setQueryData<ArenaMsg[]>(ARENA_KEY, prev.filter((m) => m.id !== id));
      return { prev };
    },
    onError: (_e, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(ARENA_KEY, ctx.prev);
      toast.error("Couldn't delete that — try again.");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ARENA_KEY }),
  });

  // ── actions ─────────────────────────────────────────────────────────────
  const send = () => {
    const text = draft.trim();
    if (!text) return;
    if (replyTo) setOpenThreads((s) => new Set(s).add(rootIdOf(replyTo.id)));
    pendingScroll.current = !replyTo;
    sendMut.mutate({ input: { text, parentId: replyTo?.id }, temp: tempId() });
    setDraft("");
    setReplyTo(null);
    lastTypingPing.current = 0; // next keystroke after sending pings right away
  };

  const sendSticker = (s: Sticker) => {
    if (replyTo) setOpenThreads((set) => new Set(set).add(rootIdOf(replyTo.id)));
    pendingScroll.current = !replyTo;
    sendMut.mutate({ input: { sticker: s.emoji, stickerLabel: s.label, parentId: replyTo?.id }, temp: tempId() });
    setPanel("none");
    setReplyTo(null);
  };

  const react = (id: string, emoji: string) => {
    if (isTempId(id)) return; // not persisted yet — wait for it to sync
    reactMut.mutate({ id, emoji });
  };

  const del = (id: string) => {
    if (isTempId(id)) return;
    delMut.mutate(id);
  };

  // Tapping amschel's pfp/name opens his DM. A normal user lands in their own
  // support thread; amschel in the inbox (tappable from his own account too).
  const canOpenDm = (m: ArenaMsg) => !!m.admin;
  const openDm = () => navigate(amAdmin ? "/app/dm/inbox" : "/app/support");

  const startReply = (m: ArenaMsg) => {
    if (isTempId(m.id)) return; // can't reply to an un-synced message yet
    setReplyTo(m);
    setPanel("none");
    taRef.current?.focus();
  };

  const toggleThread = (rootId: string) =>
    setOpenThreads((s) => {
      const next = new Set(s);
      if (next.has(rootId)) next.delete(rootId);
      else next.add(rootId);
      return next;
    });

  const togglePanel = (which: "emoji" | "sticker") => setPanel((p) => (p === which ? "none" : which));

  // Update the draft and, while there's real content, heartbeat "typing" at most
  // every 3s. Clearing/sending just stops — the server-side TTL fades the dots.
  const onDraftChange = (t: string) => {
    setDraft(t);
    if (!t.trim()) return;
    const now = Date.now();
    if (now - lastTypingPing.current > 3000) {
      lastTypingPing.current = now;
      void sendTyping();
    }
  };

  const loading = arenaQ.isLoading && !raw;
  const errored = arenaQ.isError && !raw;

  return (
    <div className="mx-auto flex h-full w-full max-w-[680px] flex-col" data-testid="arena">
      {/* room header */}
      <header className="flex flex-shrink-0 items-center gap-3 border-b border-hairline px-4 py-3">
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-[20px] font-extrabold leading-none tracking-[-0.02em] text-ink">Rift Chat</h1>
          <p className="mt-1 truncate text-[12px] text-ink-3">Get Rift updates from the team and help from the community</p>
        </div>
        {faces.length > 0 && (
          <div className="flex items-center" aria-hidden="true">
            {faces.map((u, i) => (
              <span key={u} className="rounded-full ring-2 ring-canvas" style={{ marginLeft: i === 0 ? 0 : -10 }}>
                <UserAvatar seed={u} size={26} />
              </span>
            ))}
          </div>
        )}
      </header>

      {/* feed */}
      <div ref={feedRef} data-testid="arena-feed" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-3 pt-4">
        {loading ? (
          <div data-testid="arena-loading">
            <SkeletonRow wide />
            <SkeletonRow />
            <SkeletonRow wide />
            <SkeletonRow />
          </div>
        ) : errored ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 py-16 text-center" data-testid="arena-error">
            <p className="text-[15px] text-ink-2">Couldn't load Rift Chat.</p>
            <button type="button" onClick={() => arenaQ.refetch()} className="text-[15px] font-bold text-accent-solid hover:underline">
              Try again
            </button>
          </div>
        ) : model.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-16 text-center" data-testid="arena-empty">
            <p className="text-[15px] text-ink-3">Quiet in here. Be the first to say something.</p>
          </div>
        ) : (
          model.map(({ root, replies }) => {
            const open = openThreads.has(root.id);
            return (
              <div key={root.id}>
                <ArenaMessage
                  msg={root}
                  self={self}
                  myName={myName}
                  onReact={(e) => react(root.id, e)}
                  onAddReaction={() => setReactFor(root.id)}
                  onViewReactors={() => setReactorsFor(root.id)}
                  onReply={() => startReply(root)}
                  canDelete={root.mine || amAdmin}
                  onDelete={() => del(root.id)}
                  onOpenDm={canOpenDm(root) ? openDm : undefined}
                />
                {replies.length > 0 && (
                  <div className="ml-12">
                    <button
                      type="button"
                      onClick={() => toggleThread(root.id)}
                      className={cn("flex items-center gap-1.5 py-1 text-[12.5px] font-bold text-ink-3", open ? "mb-2" : "mb-2.5")}
                    >
                      {open ? <ChevronUp className="h-[15px] w-[15px]" aria-hidden="true" /> : <ChevronDown className="h-[15px] w-[15px]" aria-hidden="true" />}
                      {open ? "Hide replies" : `View ${replies.length} ${replies.length === 1 ? "reply" : "replies"}`}
                    </button>
                    {open &&
                      replies.map(({ msg, replyingTo }) => (
                        <ArenaMessage
                          key={msg.id}
                          msg={msg}
                          self={self}
                          myName={myName}
                          compact
                          replyingTo={replyingTo}
                          onReact={(e) => react(msg.id, e)}
                          onAddReaction={() => setReactFor(msg.id)}
                          onViewReactors={() => setReactorsFor(msg.id)}
                          onReply={() => startReply(msg)}
                          canDelete={msg.mine || amAdmin}
                          onDelete={() => del(msg.id)}
                          onOpenDm={canOpenDm(msg) ? openDm : undefined}
                        />
                      ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* typing indicator — rides just above the composer */}
      {typingUsers.length > 0 && (
        <div className="flex items-center gap-2 px-4 pb-0.5 pt-1">
          <TypingDots />
          <span className="min-w-0 flex-shrink truncate text-[12px] text-ink-3">{typingLabel(typingUsers)}</span>
        </div>
      )}

      {/* reply context bar, or the "posting as" line */}
      {replyTo ? (
        <div className="flex items-center gap-2 border-t border-hairline bg-card px-4 py-2">
          <CornerUpLeft className="h-4 w-4 flex-shrink-0 text-accent-solid" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] font-bold text-accent-solid">Replying to @{replyTo.username}</p>
            <p className="truncate text-[12.5px] text-ink-3">
              {replyTo.text ?? (replyTo.sticker ? `${replyTo.sticker} ${replyTo.stickerLabel ?? "sticker"}` : "")}
            </p>
          </div>
          <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply" className="flex-shrink-0 rounded-full p-1 text-ink-3 hover:bg-surface-subtle">
            <X className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-1.5 px-4 pb-1 pt-0.5">
          <span className="text-[11.5px] text-ink-3">Posting as</span>
          <span className="text-[11.5px] font-bold text-accent-solid">@{myName}</span>
          {(amAdmin || amVerified) && <Tick admin={amAdmin} size={13} />}
        </div>
      )}

      {/* composer */}
      <div
        data-testid="arena-composer"
        className="flex items-end gap-1.5 border-t border-hairline px-2.5 pb-3 pt-1.5"
      >
        <button
          type="button"
          onClick={() => togglePanel("emoji")}
          aria-label="Emoji"
          aria-pressed={panel === "emoji"}
          className={cn(
            "flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full transition-colors",
            panel === "emoji" ? "bg-teal-50 text-accent-solid" : "text-ink-3 hover:bg-surface-subtle",
          )}
        >
          <Smile className="h-[23px] w-[23px]" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => togglePanel("sticker")}
          aria-label="Stickers"
          aria-pressed={panel === "sticker"}
          className={cn(
            "flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full transition-colors",
            panel === "sticker" ? "bg-teal-50 text-accent-solid" : "text-ink-3 hover:bg-surface-subtle",
          )}
        >
          <StickerIcon className="h-[22px] w-[22px]" aria-hidden="true" />
        </button>
        <div className="flex min-h-[42px] flex-1 items-center rounded-[20px] border border-hairline bg-card px-3.5 py-1">
          <textarea
            ref={taRef}
            rows={1}
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onFocus={() => setPanel("none")}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={replyTo ? `Reply to @${replyTo.username}…` : "Say something…"}
            aria-label="Message"
            className="max-h-[120px] w-full resize-none bg-transparent py-1.5 text-[15px] leading-[21px] text-ink outline-none placeholder:text-ink-3"
          />
        </div>
        <button
          type="button"
          onClick={send}
          disabled={!draft.trim()}
          aria-label="Send"
          className={cn(
            "flex h-[42px] w-[42px] flex-shrink-0 items-center justify-center rounded-full transition-colors",
            draft.trim() ? "bg-accent-solid text-on-accent" : "bg-surface-subtle text-ink-3",
          )}
        >
          <Send className="h-[19px] w-[19px]" aria-hidden="true" />
        </button>
      </div>

      {panel === "emoji" && <EmojiPanel onPick={(e) => setDraft((d) => d + e)} />}
      {panel === "sticker" && <StickerPanel onSend={sendSticker} />}

      <ReactionSheet
        open={reactFor !== null}
        onClose={() => setReactFor(null)}
        onPick={(e) => {
          if (reactFor) react(reactFor, e);
          setReactFor(null);
        }}
      />
      <ReactorsSheet reactions={reactorsFor ? reactorsMsg?.reactions ?? [] : null} onClose={() => setReactorsFor(null)} />
    </div>
  );
}
