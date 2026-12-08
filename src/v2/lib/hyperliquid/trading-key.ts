/**
 * The Hyperliquid trading key: a secp256k1 keypair the user owns, sealed
 * at rest under their passkey.
 *
 * WHY A SECOND KEY AT ALL
 * Hyperliquid derives the acting account by recovering an address from an
 * EIP-712 signature ({r,s,v}, 65 bytes). A Safe has no private key -- its
 * address is the hash of its deploy params -- so no signature can ever
 * recover to it, and ERC-1271 is not part of Hyperliquid's verification
 * path. The Safe therefore cannot be the account, and a Safe that deposits
 * to the bridge would be credited to an address that can never sign
 * `withdraw3`: the funds would be unrecoverable. This key exists so the
 * depositing and trading identity is one that CAN sign.
 *
 * The Safe stays the real wallet. This key holds nothing at rest; it is a
 * signing identity for one venue, funded per trade from the Safe.
 *
 * WHAT PROTECTS IT
 * At rest: AES-256-GCM, key derived from the user's passkey via WebAuthn
 * PRF (see prf.ts). The database alone is useless without the passkey, and
 * unsealing always costs user verification.
 *
 * In memory: the raw scalar lives in a Uint8Array for as long as the
 * session is unlocked, and lock() zeroes it. It auto-locks on an idle
 * timer and whenever the page is hidden or unloaded.
 *
 * HONEST LIMIT, do not paper over this. To sign, ethers needs the key as a
 * hex string, and JS strings are immutable: we cannot wipe the copy ethers
 * makes, we can only let it become garbage. So `lock()` shrinks the window
 * in which the key is reachable, it does not prove the key is gone from
 * the heap. On the web that is the floor, because WebCrypto will hold a
 * non-extractable key for P-256 but not for secp256k1. A phone can do
 * better (OS keychain), which is why Android is the stronger platform for
 * this and why the enforced CSP matters here more than anywhere else in
 * the app.
 *
 * NEVER written in the clear. Nothing in this module puts key material in
 * localStorage, sessionStorage, a cookie, a URL, or an unencrypted
 * IndexedDB value. tests/hyperliquid-trading-key.spec.ts asserts that.
 */

import { HDNodeWallet, Mnemonic, Wallet, getBytes, hexlify } from "ethers";
import { aesKeyFromPrf, derivePrf, newPrfSaltSeed, prfInput } from "./prf";

/* ── record ───────────────────────────────────────────────────────── */

export interface SealedTradingKey {
  /**
   * 1 = `ct` seals the raw 32 byte scalar. Created before mnemonic
   * backup existed, so there is no phrase to show and the key cannot
   * leave the device it was made on.
   * 2 = `ct` seals a BIP-39 phrase. The key is derived from it, so the
   * phrase alone restores the account anywhere.
   */
  v: 1 | 2;
  /** The Safe this key belongs to; also the AES-GCM additional data. */
  owner: string;
  /** The trading EOA address. Public, safe to read without unsealing. */
  address: string;
  /** Which passkey sealed it, so we can ask for that one back. */
  credIdB64: string;
  /** Mixed into the PRF input. */
  prfSeed: Uint8Array;
  /** HKDF salt. */
  hkdfSalt: Uint8Array;
  /** AES-GCM nonce. */
  iv: Uint8Array;
  /** AES-GCM ciphertext: a 32 byte scalar when v is 1, a UTF-8 BIP-39 phrase when v is 2. */
  ct: Uint8Array;
  createdAt: number;
  /**
   * When the owner confirmed they had written the twelve words down.
   *
   * Unset means they never have, and the first buy is refused until they
   * do: losing the device without the words loses the balance outright and
   * there is no server copy to fall back on.
   *
   * It lives on the record, in IndexedDB, rather than in localStorage,
   * because sign out clears localStorage and nobody should be asked to
   * write down their phrase a second time for having signed out. It is
   * device local for the same reason the key is: a second device restores
   * from the words, and restoring proves they have them.
   */
  backedUpAt?: number;
  /**
   * When the owner ticked the three risks.
   *
   * Unset means they never have, and the first buy is refused until they
   * do. It lives here rather than in localStorage for the same reason
   * `backedUpAt` does, and it is stamped on the record rather than per
   * device because the risks are a property of the account, not of the
   * phone that opened it.
   *
   * Accounts that existed before this field did have it unset, which is
   * correct: they were never shown the risks, so they are asked once,
   * before their next buy.
   */
  acceptedTermsAt?: number;
}

/* ── storage (IndexedDB, mirrors src/lib/device.ts) ───────────────── */

const DB = "rift-hyperliquid";
const STORE = "trading-keys";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

/** Lower-cased so a checksummed and a raw address are the same record. */
function recordKey(owner: string): string {
  return owner.toLowerCase();
}

/**
 * Read the record, keeping "there is none" apart from "I could not look".
 *
 * These are the same answer to a screen deciding whether to show a
 * balance, and emphatically not the same answer to code deciding whether
 * to mint a new key. A blocked or transiently failing store that reads
 * as "no account" sends the next deposit to a brand new address and
 * leaves the last one's money behind, under a key the owner still has
 * but the app has stopped asking about.
 */
async function readSealed(
  owner: string,
): Promise<{ ok: true; record: SealedTradingKey | null } | { ok: false }> {
  if (typeof indexedDB === "undefined") return { ok: false };
  try {
    const row = await idb<SealedTradingKey | undefined>("readonly", (s) => s.get(recordKey(owner)));
    return { ok: true, record: row ?? null };
  } catch {
    return { ok: false }; // storage blocked (private mode, ITP)
  }
}

/* ── which of this device's accounts is in use ────────────────────── */

/**
 * The owner string is not as stable as the store assumed.
 *
 * `useSafeAddress` reads `evmAddress`, then `address`, then a value in
 * localStorage, and the source comment admits "both have been the live
 * one at different times". The record is filed under whichever came
 * back, so when the field flips, the lookup misses, and before this the
 * miss meant "no account" and a brand new key got minted. That is how
 * one person ended up with two accounts and a deposit under the one the
 * app had stopped asking about.
 *
 * A pointer fixes the symptom without touching the seals. Records stay
 * exactly where they are, under their original key and with their
 * original `owner`, which matters because `owner` is the AES-GCM
 * additional data: re-filing a record is safe, re-owning one would make
 * it undecryptable. The pointer only says which of them to read.
 */
const ACTIVE_PREFIX = "active:";

function isRecord(v: unknown): v is SealedTradingKey {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as SealedTradingKey).address === "string" &&
    typeof (v as SealedTradingKey).owner === "string" &&
    typeof (v as SealedTradingKey).credIdB64 === "string"
  );
}

/** Every markets account stored on this device, newest first. */
export async function listSealed(): Promise<SealedTradingKey[]> {
  if (typeof indexedDB === "undefined") return [];
  try {
    const rows = await idb<unknown[]>("readonly", (s) => s.getAll());
    return (rows ?? []).filter(isRecord).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  } catch {
    return [];
  }
}

async function activeAddress(owner: string): Promise<string | null> {
  try {
    const v = await idb<unknown>("readonly", (s) => s.get(ACTIVE_PREFIX + recordKey(owner)));
    return typeof v === "string" ? v.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Point this sign-in at one of the device's accounts.
 *
 * Nothing is moved, copied or re-sealed. The chosen record is still
 * opened with the passkey that sealed it, so pointing at an account
 * somebody else put on this browser gets you an address and a refusal,
 * not their money.
 */
export async function pinStoredAccount(owner: string, address: string): Promise<void> {
  await idb("readwrite", (s) => s.put(address.toLowerCase(), ACTIVE_PREFIX + recordKey(owner)));
}

export async function loadSealed(owner: string): Promise<SealedTradingKey | null> {
  const pinned = await activeAddress(owner);
  if (pinned) {
    const all = await listSealed();
    const hit = all.find((r) => r.address.toLowerCase() === pinned);
    if (hit) return hit;
  }
  const r = await readSealed(owner);
  return r.ok ? r.record : null;
}

export async function hasTradingKey(owner: string): Promise<boolean> {
  return (await loadSealed(owner)) !== null;
}

/** The trading address without unsealing, for display and for funding. */
export async function tradingAddress(owner: string): Promise<string | null> {
  return (await loadSealed(owner))?.address ?? null;
}

export async function deleteTradingKey(owner: string): Promise<void> {
  lock();
  try {
    await idb("readwrite", (s) => s.delete(recordKey(owner)));
  } catch {
    /* nothing we can do, and nothing is leaked by failing */
  }
}

/* ── seal / open ──────────────────────────────────────────────────── */

/**
 * The owner address is authenticated as AES-GCM additional data, so a
 * record copied into another account's slot fails to open rather than
 * silently decrypting into the wrong wallet's context.
 */
function aad(owner: string): Uint8Array {
  return new TextEncoder().encode("rift/hyperliquid/owner/" + recordKey(owner));
}

/** 32 random bytes that are a valid secp256k1 scalar. */
/**
 * The derivation path. Ethers' default for a phrase, and the same one
 * MetaMask and every other wallet uses for the first account, so a user
 * who types these words into another wallet sees the same address.
 */
export const TRADING_KEY_PATH = "m/44'/60'/0'/0/0";

/** 12 words. 128 bits of entropy, and the length people can actually write down. */
export function newMnemonic(): string {
  return Mnemonic.fromEntropy(crypto.getRandomValues(new Uint8Array(16))).phrase;
}

export function isValidMnemonic(phrase: string): boolean {
  return Mnemonic.isValidMnemonic(normalizePhrase(phrase));
}

/** Lowercase, single spaces, no stray punctuation from a paste. */
export function normalizePhrase(phrase: string): string {
  return phrase.trim().toLowerCase().replace(/[^a-z]+/g, " ").trim();
}

/** The 32 byte key a phrase derives to. Caller owns wiping it. */
function scalarFromPhrase(phrase: string): Uint8Array {
  const hd = HDNodeWallet.fromPhrase(normalizePhrase(phrase), undefined, TRADING_KEY_PATH);
  return getBytes(hd.privateKey);
}

/**
 * Which account a phrase restores, without touching storage or the
 * passkey. Lets the restore screen show the address before committing,
 * so a user who typed the wrong phrase sees it is the wrong account.
 */
export function addressFromPhrase(phrase: string): string {
  const scalar = scalarFromPhrase(phrase);
  try {
    return new Wallet(hexlify(scalar)).address;
  } finally {
    scalar.fill(0);
  }
}

/** Whether this record can produce a phrase for the user to write down. */
export function hasMnemonic(record: SealedTradingKey | null | undefined): boolean {
  return record?.v === 2;
}

function newScalar(): Uint8Array {
  // Out-of-range values are astronomically rare but cheap to reject, and
  // Wallet throws rather than silently clamping, so loop instead of trust.
  for (let i = 0; i < 8; i++) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    try {
      new Wallet(hexlify(bytes));
      return bytes;
    } catch {
      /* try again */
    }
  }
  throw new Error("could not generate a valid key");
}

/**
 * Create and seal a trading key. Costs one passkey prompt. Refuses if a
 * key already exists, because overwriting it would orphan whatever that
 * address holds on Hyperliquid.
 */
export async function createTradingKey(opts: {
  owner: string;
  rpId: string;
  credIdsB64?: string[];
}): Promise<SealedTradingKey> {
  // Not loadSealed: this is the one caller that must not treat a failed
  // read as an empty one. Minting a second key for an owner who already
  // has one is how money ends up at an address the app no longer asks
  // about, and it cannot be undone from here.
  const existing = await readSealed(opts.owner);
  if (!existing.ok) {
    throw new Error(
      "Could not read this device's stored account. Close any private window, allow site data, and try again. Nothing was created.",
    );
  }
  if (existing.record) return existing.record;

  const prfSeed = newPrfSaltSeed();
  const hkdfSalt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const { secret, credIdB64 } = await derivePrf({
    rpId: opts.rpId,
    input: prfInput(prfSeed),
    credIdsB64: opts.credIdsB64,
  });

  // Seal the PHRASE, not the key. Sealing the key would make the words
  // unrecoverable, which defeats the point of having a backup at all.
  const phrase = newMnemonic();
  const plain = new TextEncoder().encode(phrase);
  const scalar = scalarFromPhrase(phrase);
  try {
    const address = new Wallet(hexlify(scalar)).address;
    const key = await aesKeyFromPrf(secret, hkdfSalt);
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad(opts.owner) as BufferSource },
        key,
        plain as BufferSource,
      ),
    );
    const record: SealedTradingKey = {
      v: 2,
      owner: recordKey(opts.owner),
      address,
      credIdB64,
      prfSeed,
      hkdfSalt,
      iv,
      ct,
      createdAt: Date.now(),
    };
    await idb("readwrite", (s) => s.put(record, recordKey(opts.owner)));
    return record;
  } finally {
    scalar.fill(0);
    plain.fill(0);
    secret.fill(0);
  }
}

/**
 * Restore an account from its phrase, sealing it under the passkey on
 * THIS device. This is the whole point of the backup: a lost phone is
 * survivable.
 *
 * Refuses to overwrite a different key unless `replace` is set, because
 * silently replacing one would orphan whatever the old address holds.
 */
export async function importTradingKey(opts: {
  owner: string;
  rpId: string;
  phrase: string;
  credIdsB64?: string[];
  replace?: boolean;
}): Promise<SealedTradingKey> {
  const phrase = normalizePhrase(opts.phrase);
  if (!isValidMnemonic(phrase)) {
    // BIP-39 has a checksum, so a typo is caught here rather than
    // silently restoring a different, empty account.
    throw new Error("Those words are not a valid recovery phrase. Check the spelling and the order.");
  }

  const scalar = scalarFromPhrase(phrase);
  const plain = new TextEncoder().encode(phrase);
  let secret: Uint8Array | null = null;
  try {
    const address = new Wallet(hexlify(scalar)).address;
    const existing = await loadSealed(opts.owner);
    if (existing && !opts.replace && existing.address.toLowerCase() !== address.toLowerCase()) {
      throw new Error("A different account already exists on this device.");
    }

    const prfSeed = newPrfSaltSeed();
    const hkdfSalt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const derived = await derivePrf({
      rpId: opts.rpId,
      input: prfInput(prfSeed),
      credIdsB64: opts.credIdsB64,
    });
    secret = derived.secret;

    const key = await aesKeyFromPrf(secret, hkdfSalt);
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad(opts.owner) as BufferSource },
        key,
        plain as BufferSource,
      ),
    );
    const record: SealedTradingKey = {
      v: 2,
      owner: recordKey(opts.owner),
      address,
      credIdB64: derived.credIdB64,
      prfSeed,
      hkdfSalt,
      iv,
      ct,
      createdAt: Date.now(),
    };
    lock();
    await idb("readwrite", (st) => st.put(record, recordKey(opts.owner)));
    return record;
  } finally {
    scalar.fill(0);
    plain.fill(0);
    secret?.fill(0);
  }
}

/**
 * The phrase, for the user to write down. Costs its own passkey prompt
 * every time, deliberately: the unlocked session holds only the derived
 * key, never the words, so having traded a minute ago does not hand
 * anyone the backup.
 */
export async function revealMnemonic(opts: {
  owner: string;
  rpId: string;
}): Promise<string> {
  const record = await loadSealed(opts.owner);
  if (!record) throw new Error("no account on this device");
  if (record.v !== 2) {
    throw new Error(
      "This account was created before recovery phrases existed, so it has no phrase. Move your funds to a new account to get one.",
    );
  }

  const { secret } = await derivePrf({
    rpId: opts.rpId,
    input: prfInput(record.prfSeed),
    credIdsB64: [record.credIdB64],
  });
  try {
    const key = await aesKeyFromPrf(secret, record.hkdfSalt);
    let plain: Uint8Array;
    try {
      plain = new Uint8Array(
        await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: record.iv as BufferSource, additionalData: aad(record.owner) as BufferSource },
          key,
          record.ct as BufferSource,
        ),
      );
    } catch {
      throw new Error("that passkey cannot unlock this account");
    }
    const phrase = new TextDecoder().decode(plain);
    plain.fill(0);
    // Never show words that do not rebuild the stored address.
    const check = scalarFromPhrase(phrase);
    const ok = new Wallet(hexlify(check)).address.toLowerCase() === record.address.toLowerCase();
    check.fill(0);
    if (!ok) throw new Error("recovery phrase does not match this account");
    return phrase;
  } finally {
    secret.fill(0);
  }
}

/* ── unlocked session ─────────────────────────────────────────────── */

export const TRADING_KEY_LOCK_EVENT = "rift:hl-trading-key-lock";

/** Idle window before the key is wiped. Short on purpose. */
export const AUTO_LOCK_MS = 3 * 60 * 1000;

interface Session {
  owner: string;
  address: string;
  scalar: Uint8Array;
  timer: ReturnType<typeof setTimeout> | null;
}

let session: Session | null = null;
let lockHooksBound = false;

/** Wipe the key material. Safe to call when already locked. */
export function lock(): void {
  if (!session) return;
  if (session.timer) clearTimeout(session.timer);
  session.scalar.fill(0);
  session = null;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(TRADING_KEY_LOCK_EVENT));
  }
}

/** Address of the currently unlocked key, or null. */
export function unlockedAddress(): string | null {
  return session?.address ?? null;
}

function bindLockHooks(): void {
  if (lockHooksBound || typeof window === "undefined") return;
  lockHooksBound = true;
  // Hidden tab or navigation away: no reason to keep the key resident.
  window.addEventListener("pagehide", lock);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") lock();
  });
}

function touchIdleTimer(): void {
  if (!session) return;
  if (session.timer) clearTimeout(session.timer);
  session.timer = setTimeout(lock, AUTO_LOCK_MS);
}

/**
 * Unseal the key into memory. Costs one passkey prompt. A wrong passkey
 * surfaces as a decryption failure, not as a different key.
 */
export async function unlock(opts: { owner: string; rpId: string }): Promise<string> {
  if (session && session.owner === recordKey(opts.owner)) {
    touchIdleTimer();
    return session.address;
  }
  lock();

  const record = await loadSealed(opts.owner);
  if (!record) throw new Error("no trading key on this device");

  const { secret } = await derivePrf({
    rpId: opts.rpId,
    input: prfInput(record.prfSeed),
    // Ask for the passkey that sealed it. If the user no longer has that
    // credential the open fails, which is the honest answer: this key is
    // not recoverable from this device.
    credIdsB64: [record.credIdB64],
  });

  try {
    const key = await aesKeyFromPrf(secret, record.hkdfSalt);
    let plain: Uint8Array;
    try {
      plain = new Uint8Array(
        await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: record.iv as BufferSource, additionalData: aad(record.owner) as BufferSource },
          key,
          record.ct as BufferSource,
        ),
      );
    } catch {
      throw new Error("that passkey cannot unlock this trading key");
    }
    // v1 sealed the scalar directly; v2 seals the phrase and derives.
    // Either way the session holds ONLY the derived key, so the words
    // are never left sitting in memory after an unlock.
    let scalar: Uint8Array;
    if (record.v === 2) {
      scalar = scalarFromPhrase(new TextDecoder().decode(plain));
      plain.fill(0);
    } else {
      scalar = plain;
    }
    // Cross-check: if the sealed material does not produce the stored
    // address, the record is corrupt and we must not sign with it.
    const address = new Wallet(hexlify(scalar)).address;
    if (address.toLowerCase() !== record.address.toLowerCase()) {
      scalar.fill(0);
      throw new Error("trading key record is corrupt");
    }
    bindLockHooks();
    session = { owner: record.owner, address, scalar, timer: null };
    touchIdleTimer();
    return address;
  } finally {
    secret.fill(0);
  }
}

/**
 * Run `fn` with a signer for the trading key, unlocking first if needed.
 *
 * The Wallet is constructed per call and dropped on return so it is not
 * held across awaits in caller code. As the header says, ethers copies the
 * key into an immutable string we cannot wipe; this bounds how long a
 * reference is reachable, which is the most the platform allows.
 */
export async function withTradingKey<T>(
  opts: { owner: string; rpId: string },
  fn: (wallet: Wallet) => Promise<T>,
): Promise<T> {
  await unlock(opts);
  if (!session) throw new Error("trading key locked");
  touchIdleTimer();
  const wallet = new Wallet(hexlify(session.scalar));
  try {
    return await fn(wallet);
  } finally {
    touchIdleTimer();
  }
}

/* ── backup seam ──────────────────────────────────────────────────── */

/**
 * The sealed record is safe to hand to a server: it is ciphertext plus
 * public salts, and the passkey never leaves the authenticator. Syncing it
 * is what makes this key survive losing the browser profile, and it is why
 * the record carries `credIdB64` -- a second device needs to know which
 * passkey to ask for. No endpoint exists yet; this pair is the seam so
 * adding one does not touch the crypto.
 */
export function exportSealed(record: SealedTradingKey): string {
  const b = (u: Uint8Array) => btoa(String.fromCharCode(...u));
  return JSON.stringify({
    v: record.v,
    owner: record.owner,
    address: record.address,
    credIdB64: record.credIdB64,
    prfSeed: b(record.prfSeed),
    hkdfSalt: b(record.hkdfSalt),
    iv: b(record.iv),
    ct: b(record.ct),
    createdAt: record.createdAt,
  });
}

export function importSealed(json: string): SealedTradingKey {
  const raw = JSON.parse(json);
  const u = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  // Both versions round trip: v1 records still exist on devices that
  // made one before phrases, and refusing them would strand those funds.
  if (raw?.v !== 1 && raw?.v !== 2) throw new Error("unsupported sealed key version");
  return {
    // Carry the version through. Flattening v2 to v1 here made unlock
    // read a sealed PHRASE as if it were a raw 32 byte key.
    v: raw.v,
    owner: String(raw.owner).toLowerCase(),
    address: String(raw.address),
    credIdB64: String(raw.credIdB64),
    prfSeed: u(raw.prfSeed),
    hkdfSalt: u(raw.hkdfSalt),
    iv: u(raw.iv),
    ct: u(raw.ct),
    createdAt: Number(raw.createdAt) || Date.now(),
  };
}

/** Store a record fetched from backup. Does not unlock it. */
/**
 * Record that the owner has written their phrase down. Needs no passkey:
 * it unseals nothing and reveals nothing, it only stops us asking again.
 */
export async function markBackedUp(owner: string): Promise<void> {
  const record = await loadSealed(owner);
  if (!record || record.backedUpAt) return;
  await putSealed({ ...record, backedUpAt: Date.now() });
}

/**
 * True when this account has a phrase the owner has never confirmed.
 * A v1 record has no phrase to write down, so it can never be "pending":
 * refusing to let those people trade would strand them with no way out.
 */
export function needsBackup(record: SealedTradingKey | null | undefined): boolean {
  return !!record && hasMnemonic(record) && !record.backedUpAt;
}

/**
 * Record that the owner has read and ticked the risks.
 *
 * Idempotent, and never re-dated: the question "when were they told" has
 * one answer, and it is the first time.
 */
export async function markTermsAccepted(owner: string): Promise<void> {
  const record = await loadSealed(owner);
  if (!record || record.acceptedTermsAt) return;
  await putSealed({ ...record, acceptedTermsAt: Date.now() });
}

/**
 * True when this account has never been shown the risks.
 *
 * Unlike `needsBackup` this applies to v1 records too. A v1 account
 * cannot be backed up, but its owner can still lose money being wrong
 * and can still be stuck in a market nobody is buying, which is what the
 * three ticks are about.
 */
export function needsTerms(record: SealedTradingKey | null | undefined): boolean {
  return !!record && !record.acceptedTermsAt;
}

export async function putSealed(record: SealedTradingKey): Promise<void> {
  await idb("readwrite", (s) => s.put(record, recordKey(record.owner)));
}
