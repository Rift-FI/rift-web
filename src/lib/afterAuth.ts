/**
 * Where to go once auth finishes.
 *
 * The public pay page sends a signed-out payer to "/auth?next=/app/send?...".
 * Without this, every landing site in the flow called navigate("/app") and the
 * whole ask - who to pay, how much, in which currency - was dropped on the
 * floor. The payer arrived at an empty dashboard with no idea what they had
 * come for, and the person who shared the link never got paid.
 *
 * Kept out of the onboarding context on purpose: the flow has six separate
 * places that land the user, and some of them (KYC, splash) are not in that
 * context at all.
 */
const KEY = "rift.after-auth";

/**
 * An in-app path, or null.
 *
 * This value comes off a public URL that anyone can hand a stranger, and it is
 * fed to a router. So it is an ALLOW-LIST, not a sanitiser: only paths inside
 * /app are accepted. "//evil.com" is a protocol-relative URL, and a backslash
 * is folded to "/" by some browsers before the router sees it - both would be
 * an open redirect off a link that looks like ours.
 */
export function safeNext(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  if (raw.includes("\\") || raw.includes("://") || raw.startsWith("//")) return null;
  if (raw !== "/app" && !raw.startsWith("/app/") && !raw.startsWith("/app?")) return null;
  return raw;
}

/**
 * Called once when the auth screen opens.
 *
 * Note the else: arriving WITHOUT a next clears any stored one. A payer who
 * abandons a pay link and signs in normally ten minutes later should land on
 * their dashboard, not be shoved into a half-remembered payment.
 */
export function rememberNext(search: string): void {
  try {
    const next = safeNext(new URLSearchParams(search).get("next"));
    if (next) sessionStorage.setItem(KEY, next);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
}

/** The stored path, consumed. One-shot so it cannot fire twice. */
export function takeNext(): string | null {
  try {
    const next = safeNext(sessionStorage.getItem(KEY));
    sessionStorage.removeItem(KEY);
    return next;
  } catch {
    return null;
  }
}

export function clearNext(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
}

/** The landing path for every "auth is done" site. */
export function landingPath(): string {
  return takeNext() ?? "/app";
}
