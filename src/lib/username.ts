/**
 * Rift handles: "@amschel" instead of 0x742d…f44e.
 *
 *   GET  /v1/usernames/:handle                 public  → who am I paying?
 *   GET  /v1/usernames/:handle/availability    authed  → can I claim this?
 *   GET  /v1/me/username                       authed  → mine, or suggestions
 *   PUT  /v1/me/username { username }          authed  → claim it
 *
 * The shape rules are duplicated from the server on purpose: the claim screen
 * has to react on every keystroke, and a round trip per character is both slow
 * and a free enumeration oracle. The server is still the authority — it
 * re-checks everything and owns the unique index — so a drift here can only
 * ever make the client stricter in the moment, never let a bad handle through.
 */
import { getApiBase } from "./apiBase";

export const HANDLE_MAX = 20;
export const HANDLE_MIN = 3;
export const NOTE_MAX = 140;

/** Where a handle is shared. Not a bare domain: the app lives on this host. */
export const HANDLE_HOST = "riftfi.com";
export const handleLink = (username: string) => `${HANDLE_HOST}/@${username}`;
/**
 * A closed link: the payer sees the amount already filled in. The currency is
 * optional and omitted for USDC, so every link minted before currencies
 * existed keeps meaning exactly what it meant.
 */
export const handleLinkWithAmount = (username: string, amount: number | string, currency?: string | null) => {
  // encodeURIComponent, not URLSearchParams: the latter form-encodes a space
  // as "+", and these links get pasted into bios, chats and QR codes where
  // percent-escapes are the only form every reader agrees on.
  const q = [`amount=${encodeURIComponent(String(amount))}`];
  if (currency && currency.toUpperCase() !== "USDC") q.push(`currency=${encodeURIComponent(currency.toUpperCase())}`);
  return `${handleLink(username)}?${q.join("&")}`;
};

export type HandleProblem =
  | "too_short" | "too_long" | "bad_shape" | "bad_start"
  | "double_underscore" | "trailing_underscore" | "reserved" | "taken";

export const PROBLEM_TEXT: Record<HandleProblem, string> = {
  too_short: `Usernames need at least ${HANDLE_MIN} characters.`,
  too_long: `Usernames can be at most ${HANDLE_MAX} characters.`,
  bad_shape: "Use only letters, numbers and underscores.",
  bad_start: "Usernames have to start with a letter.",
  double_underscore: "Use just one underscore at a time.",
  trailing_underscore: "Usernames can't end with an underscore.",
  reserved: "That one is reserved. Try another.",
  taken: "That username is taken.",
};

/** "@Amschel " → "amschel". Mirrors the server's normalisation. */
export const normalizeHandle = (raw: string): string =>
  String(raw ?? "").trim().replace(/^@+/, "").toLowerCase();

/**
 * Local shape check so typing feels instant. Returns null when the shape is
 * fine, which only means "worth asking the server about" — uniqueness and the
 * reserved list are the server's answer.
 */
export function handleShapeProblem(raw: string): HandleProblem | null {
  const u = normalizeHandle(raw);
  if (u.length < HANDLE_MIN) return "too_short";
  if (u.length > HANDLE_MAX) return "too_long";
  if (!/^[a-z]/.test(u)) return "bad_start";
  if (!/^[a-z][a-z0-9_]*$/.test(u)) return "bad_shape";
  if (u.includes("__")) return "double_underscore";
  if (u.endsWith("_")) return "trailing_underscore";
  return null;
}

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("token");
  // x-api-key is NOT optional. authenticateJWT takes the session-token branch
  // only for HS256 session tokens; a legacy ES256 sphere token - which is what
  // most signed-in wallets still hold - falls through to a path that looks the
  // project up by API key and 401s without one. Leaving it off made the claim
  // screen 401 for real users while every test passed, because the mock
  // backend never checked it.
  const apiKey = import.meta.env.VITE_SDK_API_KEY as string | undefined;
  return {
    "content-type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(apiKey ? { "x-api-key": apiKey } : {}),
  };
}

export interface ResolvedHandle {
  username: string;
  displayName: string | null;
  /** The recipient's saved DiceBear avatar config (null = seed-derived default). */
  avatarConfig: string | null;
  address: string;
  chain: string;
  token: string;
}

/**
 * Who is behind a handle. `null` means nobody payable, and deliberately does
 * NOT distinguish unclaimed from suspended — the server returns one answer for
 * both and the UI must not invent a difference.
 */
export async function resolveHandle(raw: string): Promise<ResolvedHandle | null> {
  const u = normalizeHandle(raw);
  if (handleShapeProblem(u)) return null;
  const res = await fetch(`${getApiBase()}/v1/usernames/${encodeURIComponent(u)}`, {
    headers: { "content-type": "application/json" },
  });
  if (res.status === 404) return null;
  if (res.status === 429) throw new Error("Too many lookups. Wait a moment and try again.");
  if (!res.ok) throw new Error("Couldn't look that up. Check your connection.");
  return (await res.json()) as ResolvedHandle;
}

export interface Availability {
  username: string;
  available: boolean;
  reason?: HandleProblem;
  message?: string;
}

export async function checkHandle(raw: string): Promise<Availability> {
  const u = normalizeHandle(raw);
  const local = handleShapeProblem(u);
  if (local) return { username: u, available: false, reason: local, message: PROBLEM_TEXT[local] };
  const res = await fetch(`${getApiBase()}/v1/usernames/${encodeURIComponent(u)}/availability`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error("Couldn't check that username.");
  return (await res.json()) as Availability;
}

export interface MyHandle {
  username: string | null;
  suggestions: string[];
}

export async function getMyHandle(): Promise<MyHandle> {
  const res = await fetch(`${getApiBase()}/v1/me/username`, { headers: authHeaders() });
  if (!res.ok) throw new Error("Couldn't load your username.");
  return (await res.json()) as MyHandle;
}

/** Claims the handle. Throws with the server's own wording on rejection. */
export async function claimHandle(raw: string): Promise<string> {
  const res = await fetch(`${getApiBase()}/v1/me/username`, {
    method: "PUT",
    headers: authHeaders(),
    body: JSON.stringify({ username: normalizeHandle(raw) }),
  });
  const body = await res.json().catch(() => ({}) as any);
  if (!res.ok) throw new Error(body?.message || "Couldn't save that username.");
  return String(body.username);
}
