/**
 * Passkey-derived encryption key, via the WebAuthn PRF extension.
 *
 * WHY THIS EXISTS
 * The Safe is signed by passkeys (P-256) and that covers every Rift rail.
 * Hyperliquid is different: it authenticates by recovering a secp256k1
 * address from an EIP-712 signature, so a contract signature (ERC-1271)
 * can never be accepted and the Safe can never be the account. The only
 * way in is a separate secp256k1 "trading key" held by the user.
 *
 * On a phone that key goes in the OS keychain. In a browser there is no
 * equivalent: WebCrypto can hold a NON-EXTRACTABLE key only for P-256 /
 * P-384 / P-521, never for secp256k1, so the raw scalar must exist in
 * JS-reachable memory to sign at all. That is the whole risk, and the
 * mitigation is to never store it in the clear: at rest it is AES-GCM
 * ciphertext whose key is derived from the user's passkey through PRF,
 * so stealing the database without the passkey yields nothing.
 *
 * PRF gives a stable 32 bytes per (credential, salt) pair that never
 * leaves the authenticator's control, and it requires user verification,
 * so unsealing costs a biometric prompt. Same passkey the wallet already
 * uses; no new secret for the user to remember or lose.
 *
 * FAIL CLOSED. PRF is not universally available (it needs authenticator
 * hmac-secret support, and the passkey provider has to surface it). When
 * it is missing we throw. We do NOT quietly fall back to an unencrypted
 * key or to a key derived from something weaker, because that would turn
 * a clear "not supported here" into a silent downgrade of the only thing
 * protecting the key.
 */

import { b64ToBytes, bytesToB64 } from "@/lib/passkeyUtils";
import { ensureDocumentFocused, withFocusHint } from "@/lib/webauthn";

/** Thrown when this browser / passkey cannot do PRF at all. */
export const PRF_UNSUPPORTED = "PRF_UNSUPPORTED";

export const PRF_UNSUPPORTED_HINT =
  "This browser or passkey cannot protect a Hyperliquid trading key. Use the Rift Android app, or a browser whose passkey provider supports WebAuthn PRF.";

/**
 * Domain separation for the PRF input. The browser already prefixes PRF
 * inputs with its own "WebAuthn PRF" context, so this only has to keep
 * Rift's own uses apart from each other: a future second PRF consumer
 * must pick a different label or it would derive the same key.
 */
const PRF_LABEL = "rift/hyperliquid/trading-key/v1";

/** Random bytes mixed into the PRF input, stored next to the ciphertext. */
export function newPrfSaltSeed(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(16));
}

/** The exact bytes handed to prf.eval.first: label || seed. */
export function prfInput(seed: Uint8Array): Uint8Array {
  const label = new TextEncoder().encode(PRF_LABEL);
  const out = new Uint8Array(label.length + seed.length);
  out.set(label, 0);
  out.set(seed, label.length);
  return out;
}

/* ── browser capability ───────────────────────────────────────────── */

type ClientCapabilities = Record<string, boolean | undefined>;

/**
 * Cheap pre-check where the browser offers one (Chrome 133+). A `false`
 * is authoritative, so we can refuse before costing the user a biometric
 * prompt. Anything else is inconclusive: absent capabilities API, or a
 * capability it does not report, means we have to try the real thing.
 */
export async function prfDefinitelyUnsupported(): Promise<boolean> {
  try {
    const get = (PublicKeyCredential as unknown as {
      getClientCapabilities?: () => Promise<ClientCapabilities>;
    }).getClientCapabilities;
    if (typeof get !== "function") return false;
    const caps = await get.call(PublicKeyCredential);
    return caps?.["extension:prf"] === false;
  } catch {
    return false; // inconclusive — let the ceremony decide
  }
}

/* ── the ceremony ─────────────────────────────────────────────────── */

interface PrfResults {
  first?: ArrayBuffer;
  second?: ArrayBuffer;
}

interface PrfExtensionResults {
  enabled?: boolean;
  results?: PrfResults;
}

/**
 * Run an assertion that also evaluates PRF, returning the 32 secret bytes
 * and which credential produced them.
 *
 * `credIdsB64` should be the wallet's passkeys; an empty list lets the
 * browser offer any discoverable credential, which is fine for unsealing
 * but means the user could pick a passkey that never sealed this key. The
 * AES-GCM open then fails, which is the correct outcome: a wrong passkey
 * must not silently produce a different key.
 */
export async function derivePrf(opts: {
  rpId: string;
  /** label || seed, from prfInput() */
  input: Uint8Array;
  credIdsB64?: string[];
}): Promise<{ secret: Uint8Array; credIdB64: string }> {
  if (typeof navigator === "undefined" || typeof navigator.credentials?.get !== "function") {
    throw new Error(PRF_UNSUPPORTED);
  }
  if (await prfDefinitelyUnsupported()) throw new Error(PRF_UNSUPPORTED);

  await ensureDocumentFocused();
  const credential = (await withFocusHint(() =>
    navigator.credentials.get({
      publicKey: {
        // The challenge is unused by us: PRF output depends on the
        // credential and the salt, not on this value. It must still be
        // fresh so the assertion itself is not replayable.
        challenge: crypto.getRandomValues(new Uint8Array(32)) as BufferSource,
        rpId: opts.rpId,
        timeout: 60000,
        userVerification: "required",
        allowCredentials: (opts.credIdsB64 ?? []).map((id) => ({
          type: "public-key" as const,
          id: b64ToBytes(id) as BufferSource,
        })),
        extensions: {
          prf: { eval: { first: opts.input as BufferSource } },
        } as AuthenticationExtensionsClientInputs,
      },
    }),
  )) as PublicKeyCredential | null;
  if (!credential) throw new Error(PRF_UNSUPPORTED);

  const ext = credential.getClientExtensionResults() as { prf?: PrfExtensionResults };
  const first = ext.prf?.results?.first;
  // A browser that does not understand the extension simply omits it from
  // the results, so "no bytes" is the real support signal, not an error.
  if (!first || first.byteLength === 0) throw new Error(PRF_UNSUPPORTED);

  return {
    secret: new Uint8Array(first),
    credIdB64: bytesToB64(new Uint8Array(credential.rawId)),
  };
}

/** Just the bytes, for callers that already know the credential. */
export async function derivePrfSecret(opts: {
  rpId: string;
  input: Uint8Array;
  credIdsB64?: string[];
}): Promise<Uint8Array> {
  return (await derivePrf(opts)).secret;
}

/* ── PRF bytes -> AES-GCM key ─────────────────────────────────────── */

const HKDF_INFO = "rift/hyperliquid/trading-key/aes-gcm/v1";

/**
 * HKDF the PRF output into an AES-GCM key. Not used directly as the AES
 * key: HKDF gives a second salt (stored with the record) and an info
 * string, so the same passkey can seal more than one thing later without
 * reusing key material.
 *
 * `extractable: false` — the derived key cannot be read back out, so even
 * code holding it cannot exfiltrate the key itself, only use it.
 */
export async function aesKeyFromPrf(secret: Uint8Array, hkdfSalt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", secret as BufferSource, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: hkdfSalt as BufferSource,
      info: new TextEncoder().encode(HKDF_INFO) as BufferSource,
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
