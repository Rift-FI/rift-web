/**
 * Hyperliquid access: a build flag plus a per-device unlock.
 *
 * Two gates, because they answer different questions.
 *
 * `FEATURE_HYPERLIQUID` is the BUILD switch and defaults ON, so the code
 * ships. It has to: passkeys are bound to a domain, so this flow can only
 * be exercised on wallet.riftfi.com, and a preview deployment on another
 * host cannot assert the credential at all. Set
 * VITE_FEATURE_HYPERLIQUID="false" to strip the route and the page out of
 * the bundle entirely.
 *
 * `hyperliquidUnlocked()` is the RUNTIME gate and defaults CLOSED, which
 * is what actually protects people. Shipping the code is not the same as
 * offering it, and this must not be offered yet:
 *
 *  - A deposit moves real USDC to an address only the device-held trading
 *    key can withdraw from. Lose the device and the passkey, lose the
 *    balance. There is no server-side copy.
 *  - The L1 (order) signing path has never been answered by a live
 *    Hyperliquid node. Local tests pin our bytes; they cannot prove our
 *    msgpack matches Hyperliquid's encoder.
 *  - The bridge destroys deposits under 5 USDC instead of refunding them,
 *    and reports a failed deposit without reversing the transfer.
 *
 * So without the unlock there is no nav entry and the route redirects. To
 * open it on a device, visit /app/hyperliquid?hl=1 once; ?hl=0 closes it
 * again. It is deliberately a device-local flag and not an account one:
 * nothing about it needs to follow a person to a second device, and the
 * trading key does not follow them either.
 */

const raw = import.meta.env.VITE_FEATURE_HYPERLIQUID as string | undefined;

export const FEATURE_HYPERLIQUID: boolean = raw !== "false" && raw !== "0";

export const HL_UNLOCK_KEY = "rift_hl_beta";
export const HL_UNLOCK_PARAM = "hl";

/**
 * Whether this device may reach the Hyperliquid screen.
 *
 * Reads the URL first so one link both unlocks and lands, then persists
 * it, so a reload and the nav entry agree without the link.
 */
export function hyperliquidUnlocked(): boolean {
  if (!FEATURE_HYPERLIQUID || typeof window === "undefined") return false;
  try {
    const param = new URLSearchParams(window.location.search).get(HL_UNLOCK_PARAM);
    if (param === "1") localStorage.setItem(HL_UNLOCK_KEY, "1");
    else if (param === "0") localStorage.removeItem(HL_UNLOCK_KEY);
    return localStorage.getItem(HL_UNLOCK_KEY) === "1";
  } catch {
    // Storage can be denied outright (Safari private mode, embedded
    // webviews). Denied means closed, never open.
    return false;
  }
}
