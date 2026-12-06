/**
 * When the first-run username prompt may open. Kept free of React so the rule
 * can be unit-tested without a render.
 */

export const HANDLE_PROMPT_DISMISS_KEY = "rift.handle-prompt.dismissed";

/**
 * Session-scoped on purpose: "Not now" is honoured for the rest of this
 * session and re-asked on the next open. localStorage would silence it
 * forever, which is not what was asked for.
 */
export function handlePromptDismissed(): boolean {
  try {
    return sessionStorage.getItem(HANDLE_PROMPT_DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

export function dismissHandlePrompt() {
  try {
    sessionStorage.setItem(HANDLE_PROMPT_DISMISS_KEY, "1");
  } catch {
    /* private mode — it just asks again */
  }
}

/**
 * Called on sign-out. The dismissal is per-session, not per-account, and
 * `localStorage.clear()` does not touch sessionStorage — so without this, user
 * B signing in on the same tab inherits user A's "Not now" and is never asked.
 */
export function clearHandlePromptDismissal() {
  try {
    sessionStorage.removeItem(HANDLE_PROMPT_DISMISS_KEY);
  } catch {
    /* nothing to clear */
  }
}

/**
 * Home only — an allow-list, not a deny-list.
 *
 * "Ask when they open the app" means the screen the app opens on. A deny-list
 * of the pages that already carry the claim form looked equivalent and was
 * not: it also put the modal on top of Send, so somebody who opened a payment
 * link had to dismiss a username prompt before they could pay. Nothing is
 * urgent enough about a username to interrupt a task in progress.
 */
export function handlePromptAllowedOn(pathname: string): boolean {
  return pathname === "/app" || pathname === "/app/";
}

/** The whole open/closed decision, so the rule is testable without a render. */
export function shouldPromptForHandle(input: {
  enabled: boolean;
  loading: boolean;
  /** `undefined` while unknown; `null` means loaded with no username. */
  username: string | null | undefined;
  needsPasskeySetup?: boolean;
  dismissed: boolean;
  claimed: boolean;
  pathname: string;
}): boolean {
  if (!input.enabled || input.loading || input.dismissed || input.claimed) return false;
  if (input.username === undefined) return false; // not loaded yet
  if (input.username) return false; // already has one
  if (input.needsPasskeySetup === true) return false; // mandatory gate owns the screen
  return handlePromptAllowedOn(input.pathname);
}
