/**
 * Rift Arena — live backend client for the one public room (web port of mobile
 * `src/lib/arena.ts`). Talks to the backend `/arena` routes.
 *
 * Author identity (username / verified / admin / avatar) is SERVER-STAMPED — we
 * render what the server sends and never assert our own tick. The screen layers
 * optimistic echo + short polling on top of these for instant feel. `mine` is
 * derived on-device by comparing the stamped username to the current user's
 * handle (unique), so the server never leaks user ids into a public broadcast.
 */
import { socialApi } from "./social-http";
import type { ArenaMsg, LinkPreview, Reaction } from "./social";

interface ReactionDTO {
  emoji: string;
  users: string[];
}

interface ArenaMessageDTO {
  id: string;
  parentId: string | null;
  username: string;
  verified: boolean;
  admin: boolean;
  avatarConfig: string | null;
  text: string | null;
  sticker: string | null;
  stickerLabel: string | null;
  reactions: ReactionDTO[];
  createdAt: string;
  links?: LinkPreview[];
}

/** Keep only well-formed cards with https images; the server sends them for team posts only. */
function safeLinks(d: ArenaMessageDTO): LinkPreview[] | undefined {
  if (!d.admin || !Array.isArray(d.links)) return undefined;
  const ok = d.links.filter(
    (l) => l && typeof l.url === "string" && /^https?:\/\//i.test(l.url) && (!l.image || /^https:\/\//i.test(l.image)) && (l.kind === "page" || (l.kind === "image" && !!l.image)),
  );
  return ok.length ? ok.slice(0, 3) : undefined;
}

const toMsg = (d: ArenaMessageDTO): ArenaMsg => ({
  id: d.id,
  parentId: d.parentId ?? undefined,
  username: d.username,
  verified: d.verified,
  admin: d.admin,
  avatarConfig: d.avatarConfig ?? undefined,
  text: d.text ?? undefined,
  sticker: d.sticker ?? undefined,
  stickerLabel: d.stickerLabel ?? undefined,
  reactions: d.reactions.map((r) => ({ emoji: r.emoji, users: r.users })),
  links: safeLinks(d),
});

/** The public feed, oldest-first (ready to render top-to-bottom). */
export async function fetchArena(limit = 100): Promise<ArenaMsg[]> {
  const r = await socialApi<{ messages: ArenaMessageDTO[] }>("GET", `/arena/messages?limit=${limit}`);
  return (r.messages ?? []).map(toMsg);
}

export interface PostArenaInput {
  text?: string;
  sticker?: string;
  stickerLabel?: string;
  parentId?: string;
}

export async function postArenaMessage(input: PostArenaInput): Promise<ArenaMsg> {
  return toMsg(await socialApi<ArenaMessageDTO>("POST", "/arena/messages", input));
}

/** Toggle the current user's reaction; returns the message's authoritative set. */
export async function toggleArenaReaction(messageId: string, emoji: string): Promise<Reaction[]> {
  const r = await socialApi<{ messageId: string; reactions: ReactionDTO[] }>(
    "POST",
    `/arena/messages/${messageId}/reactions`,
    { emoji }
  );
  return r.reactions.map((x) => ({ emoji: x.emoji, users: x.users }));
}

export async function deleteArenaMessage(messageId: string): Promise<void> {
  await socialApi("DELETE", `/arena/messages/${messageId}`);
}

/** A send/reply that hasn't been persisted yet can't be reacted/replied to. */
export const isTempId = (id: string) => id.startsWith("temp_");

/**
 * Typing presence — ephemeral and best-effort. The heartbeat is fire-and-forget
 * (never surface a failure for it), and the poll returns the handles currently
 * composing; the screen filters out its own handle.
 */
export async function sendTyping(): Promise<void> {
  try {
    await socialApi("POST", "/arena/typing", {});
  } catch {
    // non-critical — a dropped heartbeat just means the dots blink out
  }
}

export async function fetchTyping(): Promise<string[]> {
  try {
    const r = await socialApi<{ typing: string[] }>("GET", "/arena/typing");
    return r.typing ?? [];
  } catch {
    return [];
  }
}
