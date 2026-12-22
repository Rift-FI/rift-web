/**
 * DmThread — the 1:1 Support chat surface, shared by the user's own thread
 * (mode="me", GET /dm/me) and @amschel's view of a user's thread
 * (mode="admin", threadId, GET /dm/threads/:id). Web port of mobile
 * `src/ui/dm/DmThread.tsx`.
 *
 * Same proven pieces as the mobile thread: a react-query poll + optimistic
 * send, a typing heartbeat, the emoji / sticker panels, and WhatsApp-style
 * delivered/read ticks (one muted tick = on the server, two accent ticks = the
 * other side has read). Realtime is polling — there is no socket.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCheck, ChevronLeft, Send, Smile, Sticker as StickerIcon, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { UserAvatar, parseConfig } from "@/v2/ui/avatar";
import {
  deleteDmMessage,
  fetchDmThread,
  fetchMyDm,
  isTempId,
  markDmRead,
  sendDm,
  sendDmTyping,
  type DmMessage,
  type DmThreadView,
} from "@/lib/dm-api";
import { Tick, TypingDots, StickerView, EmojiPanel, StickerPanel } from "./parts";

let tempSeq = 0;
const tempId = () => `dm_temp_${Date.now()}_${tempSeq++}`;

function timeOf(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

type SendInput = { text?: string; sticker?: string; stickerLabel?: string };

export function DmThread({
  mode,
  threadId: adminThreadId,
  backTo,
}: {
  mode: "me" | "admin";
  threadId?: string;
  /** When set (admin threads), the header shows a back link to this route. */
  backTo?: string;
}) {
  const qc = useQueryClient();

  const key = useMemo(
    () => (mode === "me" ? ["dm", "me"] : ["dm", "thread", adminThreadId]),
    [mode, adminThreadId]
  );
  const q = useQuery({
    queryKey: key,
    queryFn: () => (mode === "me" ? fetchMyDm() : fetchDmThread(adminThreadId as string)),
    refetchInterval: 4000,
    refetchOnWindowFocus: true,
    staleTime: 1200,
    enabled: mode === "me" || !!adminThreadId,
  });
  const view = q.data;
  const threadId = view?.threadId;

  const [draft, setDraft] = useState("");
  const [panel, setPanel] = useState<"none" | "emoji" | "sticker">("none");

  const scrollRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const pendingScroll = useRef(false);
  const stick = useRef(true); // auto-follow while the user sits near the bottom
  const didInitialScroll = useRef(false);
  const lastTypingPing = useRef(0);
  const lastMarked = useRef<string | null>(null);

  const messages = view?.messages ?? [];

  // First successful load → jump to the newest message.
  useEffect(() => {
    if (!didInitialScroll.current && q.isSuccess) {
      didInitialScroll.current = true;
      pendingScroll.current = true;
    }
  }, [q.isSuccess]);

  // After messages change, scroll to bottom if we were following (or just sent).
  useEffect(() => {
    if (!pendingScroll.current && !stick.current) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    pendingScroll.current = false;
  }, [messages.length, view?.otherTyping, panel]);

  // Mark read whenever the newest message is from the other side (read ticks).
  useEffect(() => {
    if (!threadId) return;
    const last = messages[messages.length - 1];
    const marker = last ? (last.mine ? `mine:${last.id}` : last.id) : "empty";
    if (lastMarked.current === marker) return;
    lastMarked.current = marker;
    if (!last || !last.mine) {
      void markDmRead(threadId).then(() => qc.invalidateQueries({ queryKey: ["dm", "unread"] }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, threadId]);

  const sendMut = useMutation({
    mutationFn: (v: { input: SendInput; temp: string }) =>
      sendDm({ ...v.input, threadId: mode === "admin" ? adminThreadId : undefined }),
    onMutate: async ({ input, temp }) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<DmThreadView>(key);
      const optimistic: DmMessage = {
        id: temp,
        threadId: threadId ?? "temp",
        fromAdmin: mode === "admin",
        mine: true,
        text: input.text,
        sticker: input.sticker,
        stickerLabel: input.stickerLabel,
        createdAt: new Date().toISOString(),
        readByOther: false,
      };
      if (prev) qc.setQueryData<DmThreadView>(key, { ...prev, messages: [...prev.messages, optimistic] });
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
      toast.error("Couldn't send. Try again.");
    },
    onSuccess: (real, { temp }) => {
      qc.setQueryData<DmThreadView>(key, (cur) =>
        cur ? { ...cur, messages: cur.messages.map((m) => (m.id === temp ? real : m)) } : cur
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  const delMut = useMutation({
    mutationFn: (id: string) => deleteDmMessage(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<DmThreadView>(key);
      if (prev) qc.setQueryData<DmThreadView>(key, { ...prev, messages: prev.messages.filter((m) => m.id !== id) });
      return { prev };
    },
    onError: (_e, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
      toast.error("Couldn't delete that message.");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  const confirmDelete = (m: DmMessage) => {
    if (!m.mine || isTempId(m.id)) return;
    if (window.confirm("Delete this message? This removes it from the conversation.")) {
      delMut.mutate(m.id);
    }
  };

  const growTextarea = () => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 110)}px`;
  };

  const send = () => {
    const text = draft.trim();
    if (!text) return;
    stick.current = true;
    pendingScroll.current = true;
    sendMut.mutate({ input: { text }, temp: tempId() });
    setDraft("");
    lastTypingPing.current = 0;
    requestAnimationFrame(() => {
      if (taRef.current) taRef.current.style.height = "auto";
    });
  };

  const sendSticker = (s: { emoji: string; label?: string }) => {
    stick.current = true;
    pendingScroll.current = true;
    sendMut.mutate({ input: { sticker: s.emoji, stickerLabel: s.label }, temp: tempId() });
    setPanel("none");
  };

  const onDraftChange = (t: string) => {
    setDraft(t);
    growTextarea();
    if (!t.trim() || !threadId) return;
    const now = Date.now();
    if (now - lastTypingPing.current > 3000) {
      lastTypingPing.current = now;
      void sendDmTyping(threadId);
    }
  };

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const togglePanel = (which: "emoji" | "sticker") => setPanel((p) => (p === which ? "none" : which));

  const loading = q.isLoading && !view;
  const peer = view?.peer;
  const peerCfg = useMemo(() => parseConfig(peer?.avatarConfig), [peer?.avatarConfig]);
  const peerName = peer?.username ?? "amschel";

  return (
    <div className="mx-auto flex h-full w-full max-w-[680px] flex-col">
      {/* header */}
      <header className="flex flex-shrink-0 items-center gap-3 border-b border-hairline bg-canvas px-3 py-3 sm:px-4">
        {backTo ? (
          <Link
            to={backTo}
            aria-label="Back to inbox"
            className="-ml-1 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-ink hover:bg-surface-subtle cursor-pointer"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </Link>
        ) : null}
        <UserAvatar seed={peerName} config={peerCfg} size={38} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-display text-[18px] font-extrabold tracking-[-0.01em] text-ink">@{peerName}</span>
            {peer?.verified ? <Tick admin={peer?.admin} size={15} /> : null}
          </div>
          {view?.otherTyping ? (
            <span className="flex items-center gap-1.5 text-[12px] text-ink-3">
              <TypingDots />
              typing
            </span>
          ) : (
            <p className="truncate text-[12px] text-ink-3">
              {mode === "me" ? "Support · usually replies soon" : "Support conversation"}
            </p>
          )}
        </div>
      </header>

      {/* messages */}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-4 sm:px-4"
      >
        {loading ? (
          <ThreadSkeleton />
        ) : q.isError ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-[14px] text-ink-3">Couldn{"’"}t load this conversation.</p>
            <button
              type="button"
              onClick={() => q.refetch()}
              className="text-[13.5px] font-semibold text-accent-primary hover:underline cursor-pointer"
            >
              Try again
            </button>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-7 text-center">
            <UserAvatar seed={peerName} config={peerCfg} size={64} />
            <p className="mt-1.5 font-display text-[20px] font-extrabold tracking-[-0.01em] text-ink">
              {mode === "me" ? "Message amschel" : `@${peerName}`}
            </p>
            <p className="max-w-[18rem] text-[13.5px] leading-relaxed text-ink-3">
              {mode === "me" ? "Say hi — we usually reply fast." : "No messages yet."}
            </p>
          </div>
        ) : (
          <ul className="flex flex-col">
            {messages.map((m) => (
              <Bubble key={m.id} m={m} onDelete={m.mine && !isTempId(m.id) ? () => confirmDelete(m) : undefined} />
            ))}
            <div ref={endRef} />
          </ul>
        )}
      </div>

      {/* emoji / sticker panels sit above the composer */}
      {panel === "emoji" ? <EmojiPanel onPick={(e) => setDraft((d) => d + e)} /> : null}
      {panel === "sticker" ? <StickerPanel onSend={sendSticker} /> : null}

      {/* composer */}
      <div className="flex flex-shrink-0 items-end gap-1.5 border-t border-hairline bg-canvas px-2.5 py-2.5 sm:px-3">
        <ComposerIconButton
          label="Emoji"
          active={panel === "emoji"}
          onClick={() => togglePanel("emoji")}
          icon={<Smile className="h-[22px] w-[22px]" aria-hidden="true" />}
        />
        <ComposerIconButton
          label="Stickers"
          active={panel === "sticker"}
          onClick={() => togglePanel("sticker")}
          icon={<StickerIcon className="h-[21px] w-[21px]" aria-hidden="true" />}
        />
        <div className="flex min-h-[42px] flex-1 items-center rounded-[20px] border border-hairline bg-card px-3.5">
          <textarea
            ref={taRef}
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onFocus={() => setPanel("none")}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            rows={1}
            placeholder="Message…"
            aria-label="Message"
            className="max-h-[110px] w-full resize-none bg-transparent py-2.5 text-[15px] leading-[20px] text-ink placeholder:text-ink-3 focus:outline-none"
          />
        </div>
        <button
          type="button"
          aria-label="Send"
          disabled={!draft.trim()}
          onClick={send}
          className={cn(
            "flex h-[42px] w-[42px] flex-shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 cursor-pointer disabled:cursor-not-allowed",
            draft.trim() ? "bg-accent-solid text-on-accent" : "bg-card text-ink-3"
          )}
        >
          <Send className="h-[19px] w-[19px]" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function ComposerIconButton({
  label,
  active,
  onClick,
  icon,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full cursor-pointer",
        active ? "bg-teal-50 text-accent-solid" : "text-ink-3 hover:text-ink"
      )}
    >
      {icon}
    </button>
  );
}

/** One DM bubble — mine right-aligned accent, theirs left-aligned card. */
function Bubble({ m, onDelete }: { m: DmMessage; onDelete?: () => void }) {
  const mine = m.mine;
  const pending = isTempId(m.id);
  return (
    <li className={cn("group flex flex-col", mine ? "items-end" : "items-start", "mb-2")}>
      <div className={cn("flex max-w-[82%] items-center gap-1.5", mine ? "flex-row" : "flex-row-reverse")}>
        {onDelete ? (
          <button
            type="button"
            aria-label="Delete message"
            onClick={onDelete}
            className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-ink-3 opacity-0 transition-opacity hover:bg-surface-subtle hover:text-danger group-hover:opacity-100 focus:opacity-100 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
        {m.sticker ? (
          <StickerView emoji={m.sticker} label={m.stickerLabel} size={54} />
        ) : (
          <div
            className={cn(
              "rounded-[20px] px-3.5 py-2.5 text-[15px] leading-[20px]",
              mine
                ? "rounded-tr-[7px] bg-accent-solid text-on-accent"
                : "rounded-tl-[7px] border border-hairline bg-surface-subtle text-ink"
            )}
          >
            <span className="whitespace-pre-wrap break-words">{m.text}</span>
          </div>
        )}
      </div>
      <div className={cn("mt-1 flex items-center gap-1 px-1", mine ? "flex-row" : "flex-row-reverse")}>
        <span className="text-[10.5px] text-ink-3">{timeOf(m.createdAt)}</span>
        {mine && !pending ? (
          m.readByOther ? (
            <CheckCheck className="h-3 w-3 text-accent-solid" aria-label="Read" />
          ) : (
            <Check className="h-3 w-3 text-ink-3" aria-label="Sent" />
          )
        ) : null}
      </div>
    </li>
  );
}

function ThreadSkeleton() {
  const rows: Array<"l" | "r"> = ["l", "r", "l", "l", "r"];
  return (
    <ul className="flex flex-col gap-3" aria-label="Loading" role="status">
      {rows.map((side, i) => (
        <li key={i} className={cn("flex", side === "r" ? "justify-end" : "justify-start")}>
          <div
            className={cn(
              "h-9 animate-pulse rounded-[20px] bg-surface-subtle [animation-duration:1.4s]",
              i % 2 ? "w-40" : "w-56"
            )}
          />
        </li>
      ))}
    </ul>
  );
}

export default DmThread;
