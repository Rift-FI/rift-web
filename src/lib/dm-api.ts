/**
 * Support DM — client for the one DM-able account, amschel (web port of mobile
 * `src/lib/dm.ts`, `/dm` routes).
 *
 * A normal user has a single thread (GET /dm/me). amschel sees an inbox
 * (GET /dm/inbox) and opens any thread by id (GET /dm/threads/:id). Identity,
 * which side you are, and read/delivered state are all decided server-side; we
 * render what it sends. Realtime is polling + optimistic, like Arena.
 */
import { socialApi } from "./social-http";

export interface DmMessage {
  id: string;
  threadId: string;
  fromAdmin: boolean;
  mine: boolean;
  text?: string;
  sticker?: string;
  stickerLabel?: string;
  createdAt: string;
  readByOther: boolean;
}

export interface DmPeer {
  username: string;
  verified: boolean;
  admin: boolean;
  avatarConfig: string | null;
}

export interface DmThreadView {
  threadId: string;
  peer: DmPeer;
  messages: DmMessage[];
  otherTyping: boolean;
}

export interface DmThreadSummary {
  id: string;
  userId: string;
  username: string;
  verified: boolean;
  avatarConfig: string | null;
  lastMessageAt: string;
  preview: string;
  unread: number;
}

const toMsg = (d: any): DmMessage => ({
  id: d.id,
  threadId: d.threadId,
  fromAdmin: !!d.fromAdmin,
  mine: !!d.mine,
  text: d.text ?? undefined,
  sticker: d.sticker ?? undefined,
  stickerLabel: d.stickerLabel ?? undefined,
  createdAt: d.createdAt,
  readByOther: !!d.readByOther,
});

const toView = (d: any): DmThreadView => ({
  threadId: d.threadId,
  peer: {
    username: d.peer?.username ?? "amschel",
    verified: !!d.peer?.verified,
    admin: !!d.peer?.admin,
    avatarConfig: d.peer?.avatarConfig ?? null,
  },
  messages: (d.messages ?? []).map(toMsg),
  otherTyping: !!d.otherTyping,
});

/** The caller's own thread with amschel (non-admin). */
export const fetchMyDm = (): Promise<DmThreadView> => socialApi<any>("GET", "/dm/me").then(toView);

/** amschel's inbox (admin only). */
export const fetchDmInbox = (): Promise<DmThreadSummary[]> =>
  socialApi<{ threads: DmThreadSummary[] }>("GET", "/dm/inbox").then((r) => r.threads ?? []);

/** A specific thread by id (admin only). */
export const fetchDmThread = (id: string): Promise<DmThreadView> =>
  socialApi<any>("GET", `/dm/threads/${id}`).then(toView);

export interface SendDmInput {
  text?: string;
  sticker?: string;
  stickerLabel?: string;
  threadId?: string; // required when admin replies; ignored for users
}

export const sendDm = (input: SendDmInput): Promise<DmMessage> => socialApi<any>("POST", "/dm/send", input).then(toMsg);

/** Advance my read cursor (drives the other side's read ticks). Best-effort. */
export const markDmRead = (threadId: string): Promise<void> =>
  socialApi("POST", "/dm/read", { threadId })
    .then(() => undefined)
    .catch(() => undefined);

/** Typing heartbeat for a thread. Best-effort. */
export const sendDmTyping = (threadId: string): Promise<void> =>
  socialApi("POST", "/dm/typing", { threadId })
    .then(() => undefined)
    .catch(() => undefined);

/** Delete my own DM message (author or admin). */
export const deleteDmMessage = (id: string): Promise<void> =>
  socialApi("DELETE", `/dm/messages/${id}`).then(() => undefined);

/** Unread DM count for the current user — drives the support badge. */
export const fetchDmUnread = (): Promise<number> =>
  socialApi<{ count: number }>("GET", "/dm/unread")
    .then((r) => r.count ?? 0)
    .catch(() => 0);

export const isTempId = (id: string) => id.startsWith("dm_temp_") || id.startsWith("temp_");
