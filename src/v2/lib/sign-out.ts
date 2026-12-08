/**
 * What sign out erases, and the two things it must not.
 *
 * Wiping localStorage wholesale is the right default: tokens, cached
 * balances, pending transfers and the LP session must never survive into
 * the next person to sign in on this device.
 *
 * But two keys are device state, not account state, so clearing them was
 * data loss dressed up as hygiene:
 *
 *   rift_theme           Appearance belongs to the device. Signing out
 *                        should not flip someone back to the system theme.
 *
 *   rift.markets.owner   Which of a person's addresses this device files
 *                        their markets account under. The account itself
 *                        survives sign out -- it is sealed in IndexedDB,
 *                        and it has to, because it holds money. Wiping the
 *                        pointer while keeping the account is how an
 *                        account goes missing from the person who owns it.
 *
 * Everything else still goes. Nothing sensitive is kept: neither key is a
 * credential, the owner map holds only that person's own public addresses,
 * and the trading key itself is not in localStorage at all. It lives sealed
 * in IndexedDB, unreadable without that user's own passkey regardless of
 * what is kept here.
 */
import { clearHandlePromptDismissal } from "../shell/handle-prompt-state";
import { THEME_KEY } from "./theme";
import { MARKETS_OWNER_KEY } from "./hyperliquid/config";

const KEEP: readonly string[] = [THEME_KEY, MARKETS_OWNER_KEY];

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
