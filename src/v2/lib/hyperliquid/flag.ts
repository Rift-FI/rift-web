import type { Category } from "./outcomes";

/**
 * Markets: SHELVED. Turned off by a hard build switch (kept reversible).
 *
 * This used to carry a second gate on top of the build flag: a per-device
 * `rift_hl_beta` key, set by visiting an ?hl=1 link, defaulting CLOSED. It
 * existed because the screens were unproven and a deposit moves real money
 * to an address only the device-held key can withdraw from. Markets is
 * public now, so that gate is gone and the tab follows the build flag
 * alone. Nothing device local decides who sees this any more.
 *
 * `FEATURE_HYPERLIQUID` is OFF in every production build -- Markets is
 * shelved. The production bundle ignores VITE_FEATURE_HYPERLIQUID entirely, so
 * a stale "true" in Vercel's env cannot revive it. Dev and the Playwright
 * suite still default it ON, so the dormant feature stays developable and
 * testable. With it off in prod the `{FEATURE_HYPERLIQUID && ...}` route guards
 * leave the /app/events routes unregistered (unknown paths fall through to the
 * home redirect) and keep the tab out of the sidebar. The feature code is
 * untouched. To bring Markets back to production, drop the
 * `import.meta.env.PROD ? false :` guard below.
 *
 * WHAT OPENING IT DID NOT CHANGE, and what the screens therefore still owe
 * the person using them:
 *
 *  - A deposit moves real USDC to an address only the device-held trading
 *    key can withdraw from. Lose the device and the passkey without having
 *    written down the twelve words and the balance is gone. There is no
 *    server-side copy and support cannot help. That is why the backup is
 *    forced before the first buy rather than offered on a card.
 *  - The bridge destroys deposits under 5 USDC instead of refunding them,
 *    which is why the deposit path refuses anything smaller.
 */

const raw = import.meta.env.VITE_FEATURE_HYPERLIQUID as string | undefined;

export const FEATURE_HYPERLIQUID: boolean = import.meta.env.PROD
  ? false
  : raw !== "false" && raw !== "0";

/**
 * Whether Markets exists for this user. Public, so this is the build flag
 * and nothing else; it stays a function because every caller already calls
 * it at render and a future gate would go back in here.
 */
export function marketsOpen(): boolean {
  return FEATURE_HYPERLIQUID;
}

/**
 * Whether sporting events are offered.
 *
 * Trading on a sporting event is regulated as gaming in several of the
 * countries Rift operates in, while trading on a rate decision or a
 * crypto price is not. Rift does not hold that licence, so Sports is
 * off, and the identical build ships without that exposure.
 *
 * This is a licence switch, not a feature flag, and it lives here rather
 * than beside the category list because the list is not the only way in:
 * a link names a market directly, so the ticket screen has to be able to
 * ask the same question. A gate that covers one entrance is not a gate.
 */
const SPORTS_ENABLED = false;

/**
 * Whether a category is offered at all.
 *
 * Every surface that can put a market in front of somebody goes through
 * here: the list, the search inside it, and the ticket a link opens.
 */
export function categoryOpen(category: Category): boolean {
  return category !== "Sports" || SPORTS_ENABLED;
}
