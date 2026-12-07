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

import { Wallet, hexlify } from "ethers";
import { aesKeyFromPrf, derivePrf, newPrfSaltSeed, prfInput } from "./prf";

/* ── record ───────────────────────────────────────────────────────── */

export interface SealedTradingKey {
  v: 1;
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
  /** AES-GCM ciphertext of the 32-byte scalar. */
  ct: Uint8Array;
  createdAt: number;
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

export async function loadSealed(owner: string): Promise<SealedTradingKey | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const row = await idb<SealedTradingKey | undefined>("readonly", (s) => s.get(recordKey(owner)));
    return row ?? null;
  } catch {
    return null; // storage blocked (private mode, ITP) — treat as "none"
  }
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
  const existing = await loadSealed(opts.owner);
  if (existing) return existing;

  const prfSeed = newPrfSaltSeed();
  const hkdfSalt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const { secret, credIdB64 } = await derivePrf({
    rpId: opts.rpId,
    input: prfInput(prfSeed),
    credIdsB64: opts.credIdsB64,
  });

  const scalar = newScalar();
  try {
    const address = new Wallet(hexlify(scalar)).address;
    const key = await aesKeyFromPrf(secret, hkdfSalt);
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad(opts.owner) as BufferSource },
        key,
        scalar as BufferSource,
      ),
    );
    const record: SealedTradingKey = {
      v: 1,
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
    // Cross-check: if the sealed scalar does not produce the stored
    // address, the record is corrupt and we must not sign with it.
    const address = new Wallet(hexlify(plain)).address;
    if (address.toLowerCase() !== record.address.toLowerCase()) {
      plain.fill(0);
      throw new Error("trading key record is corrupt");
    }
    bindLockHooks();
    session = { owner: record.owner, address, scalar: plain, timer: null };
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
  if (raw?.v !== 1) throw new Error("unsupported sealed key version");
  return {
    v: 1,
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
export async function putSealed(record: SealedTradingKey): Promise<void> {
  await idb("readwrite", (s) => s.put(record, recordKey(record.owner)));
}
