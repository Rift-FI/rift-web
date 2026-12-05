/**
 * When this browser cannot create a passkey.
 *
 * PasskeySetupGate is a non-dismissible full-screen modal, on the stated
 * grounds that "without a passkey the wallet can't approve anything". True,
 * and enforced server-side: assertSigningReady answers 409
 * PASSKEY_SETUP_REQUIRED for an account with no active credential, so money
 * cannot move whatever the UI allows. Which is exactly why holding the modal
 * open buys nothing — it only stops people READING their own balance and
 * activity.
 *
 * On the web that bites harder than on mobile, because plenty of browsers
 * cannot do WebAuthn at all: in-app webviews (a payment link opened inside
 * Instagram or Facebook), older browsers, and anything without a user
 * verifying authenticator. Those people are not one setting away from
 * succeeding; the modal is simply a wall.
 *
 * So: once we know this browser cannot finish, let them look around. The ask
 * returns on the next visit, because the deferral is per tab session while
 * `blocked` persists.
 */
const BLOCKED_KEY = "rift.passkey.cannot-setup";
const DEFERRED_KEY = "rift.passkey.deferred";

/** Storage access throws in some embedded webviews and private modes. */
function read(store: "local" | "session", key: string): string | null {
  try {
    return (store === "local" ? window.localStorage : window.sessionStorage).getItem(key);
  } catch {
    return null;
  }
}

function write(store: "local" | "session", key: string, value: string | null): void {
  try {
    const s = store === "local" ? window.localStorage : window.sessionStorage;
    if (value === null) s.removeItem(key);
    else s.setItem(key, value);
  } catch {
    /* nothing to do; the gate just asks again */
  }
}

/** No WebAuthn here at all, so the modal can never be satisfied. */
export function passkeysUnavailableHere(): boolean {
  return (
    typeof window === "undefined" ||
    typeof navigator === "undefined" ||
    typeof PublicKeyCredential === "undefined" ||
    typeof navigator.credentials?.create !== "function"
  );
}

/**
 * A failure that trying again cannot fix. Deliberately NOT NotAllowedError
 * (cancelled or timed out) or InvalidStateError (already registered), both of
 * which are worth another go exactly as they are.
 */
export function cannotCreatePasskey(err: unknown): boolean {
  const name = (err as { name?: string })?.name ?? "";
  const msg = String((err as { message?: string })?.message ?? err ?? "");
  return (
    name === "NotSupportedError" ||
    name === "SecurityError" ||
    /not supported|aren't allowed on this domain/i.test(msg)
  );
}

export const isPasskeyBlocked = (): boolean => read("local", BLOCKED_KEY) === "1";
export const markPasskeyBlocked = (): void => write("local", BLOCKED_KEY, "1");

/** A passkey exists now, so none of this applies any more. */
export function clearPasskeyBlocked(): void {
  write("local", BLOCKED_KEY, null);
  write("session", DEFERRED_KEY, null);
}

export const passkeySetupDeferred = (): boolean => read("session", DEFERRED_KEY) === "1";
export const deferPasskeySetup = (): void => write("session", DEFERRED_KEY, "1");
