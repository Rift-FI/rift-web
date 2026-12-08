/**
 * What sign out erases, and the two things it must not.
 *
 * Wiping localStorage wholesale is the right default: tokens, cached
 * balances, pending transfers and the LP session must never survive into
 * the next person to sign in on this device.
 *
 * But two keys are device preferences, not account state, so clearing them
 * was data loss dressed up as hygiene:
 *
 *   rift_theme    Appearance belongs to the device. Signing out should not
 *                 flip someone back to the system theme.
 *
 * Markets used to need the same protection, through a per-device unlock key
 * that sign out wiped. Markets is open to everyone now, so there is no such
 * key and nothing to preserve for it.
 *
 * Everything else still goes. Nothing sensitive is kept: neither key is a
 * credential, and the trading key itself is not in localStorage at all. It
 * lives sealed in IndexedDB under the owner's Safe address, so it is
 * unreadable without that user's own passkey regardless of what is kept
 * here.
 */
import { clearHandlePromptDismissal } from "../shell/handle-prompt-state";
import { THEME_KEY } from "./theme";

const KEEP: readonly string[] = [THEME_KEY];

/**
 * Clear storage for sign out, preserving device preferences.
 *
 * Both sign out buttons call this one function. They used to inline the
 * clear separately and had already drifted: the Settings one never cleared
 * the username prompt's sessionStorage flag, so signing out there left the
 * next person never asked for a username.
 */
export function clearStorageForSignOut(): void {
  // sessionStorage is NOT covered by localStorage.clear().
  clearHandlePromptDismissal();
  try {
    const kept = KEEP.map((k) => [k, localStorage.getItem(k)] as const);
    localStorage.clear();
    for (const [k, v] of kept) if (v !== null) localStorage.setItem(k, v);
  } catch {
    // Storage denied outright (private mode, embedded webview). Nothing to
    // clear and nothing to keep; the same branch flag.ts already handles.
  }
}
