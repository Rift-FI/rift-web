/**
 * Signing Hyperliquid actions with the trading key.
 *
 * Hyperliquid has TWO signing schemes and mixing them up is the classic
 * integration failure -- its own docs list "not realizing that there are
 * two signing schemes" as a top mistake.
 *
 *   User-signed actions (withdraw, transfers, agent approval) are plain
 *   EIP-712 over named fields, with the HyperliquidSignTransaction domain
 *   on the real chain id. Readable in a wallet prompt, easy to verify.
 *
 *   L1 actions (orders, cancels) are EIP-712 over a HASH of the msgpack
 *   encoding of the action, with a fixed fake chain id of 1337. Nothing
 *   about the order is visible in the signed struct.
 *
 * In both cases Hyperliquid RECOVERS the signer address from {r,s,v} and
 * treats that address as the account. That is why this has to be the
 * trading key and can never be the Safe.
 *
 * TYPE DEFINITIONS ARE PART OF THE WIRE FORMAT. The field lists below
 * must match Hyperliquid's SDK exactly, in order: a renamed or reordered
 * field changes the EIP-712 hash and the action is rejected, or worse,
 * recovers to a different address. They are transcribed from the docs,
 * and the L1 path should be exercised on testnet before real orders --
 * see tests/hyperliquid-actions.spec.ts for what is pinned locally.
 */

import { Signature, concat, getBytes, keccak256, type Wallet } from "ethers";
import { encode, type Packable } from "./msgpack";
import {
  L1_DOMAIN,
  SIGNATURE_CHAIN_ID,
  USER_SIGNED_DOMAIN,
  l1Source,
  type HyperliquidNet,
} from "./config";

/** What Hyperliquid's `signature` field wants. */
export interface RsvSignature {
  r: string;
  s: string;
  v: number;
}

function toRsv(flat: string): RsvSignature {
  const sig = Signature.from(flat);
  return { r: sig.r, s: sig.s, v: sig.v };
}

/* ── user-signed actions ──────────────────────────────────────────── */

/**
 * EIP-712 field lists, keyed by Hyperliquid's primary type name. Every
 * one starts with hyperliquidChain and ends with a nonce-ish uint64; the
 * middle is the action's own payload.
 */
const USER_SIGNED_TYPES: Record<string, { name: string; type: string }[]> = {
  "HyperliquidTransaction:Withdraw": [
    { name: "hyperliquidChain", type: "string" },
    { name: "destination", type: "string" },
    { name: "amount", type: "string" },
    { name: "time", type: "uint64" },
  ],
  "HyperliquidTransaction:UsdSend": [
    { name: "hyperliquidChain", type: "string" },
    { name: "destination", type: "string" },
    { name: "amount", type: "string" },
    { name: "time", type: "uint64" },
  ],
  "HyperliquidTransaction:SpotSend": [
    { name: "hyperliquidChain", type: "string" },
    { name: "destination", type: "string" },
    { name: "token", type: "string" },
    { name: "amount", type: "string" },
    { name: "time", type: "uint64" },
  ],
  "HyperliquidTransaction:UsdClassTransfer": [
    { name: "hyperliquidChain", type: "string" },
    { name: "amount", type: "string" },
    { name: "toPerp", type: "bool" },
    { name: "nonce", type: "uint64" },
  ],
  "HyperliquidTransaction:ApproveAgent": [
    { name: "hyperliquidChain", type: "string" },
    { name: "agentAddress", type: "address" },
    { name: "agentName", type: "string" },
    { name: "nonce", type: "uint64" },
  ],
};

export interface SignedAction {
  action: Record<string, unknown>;
  nonce: number;
  signature: RsvSignature;
}

/**
 * Sign a user-signed action. `payload` holds only the typed fields; the
 * action that goes on the wire also carries `type`, `hyperliquidChain`
 * and `signatureChainId`, which are NOT part of the EIP-712 struct.
 */
export async function signUserAction(opts: {
  wallet: Wallet;
  net: HyperliquidNet;
  /** e.g. "withdraw3" */
  actionType: string;
  /** e.g. "HyperliquidTransaction:Withdraw" */
  primaryType: string;
  /** typed fields minus hyperliquidChain, which we add */
  payload: Record<string, unknown>;
  /** the uint64 field, named `time` or `nonce` depending on the action */
  nonce: number;
}): Promise<SignedAction> {
  const fields = USER_SIGNED_TYPES[opts.primaryType];
  // An invariant, not copy: it fires only if a caller invents a primary type
  // this module has no schema for. It still avoids naming the venue, because
  // the sheets print error.message and "anywhere at all" means this too.
  if (!fields) throw new Error("unknown signing type: " + opts.primaryType);

  const message: Record<string, unknown> = { hyperliquidChain: opts.net, ...opts.payload };
  // The uint64 is called `time` on transfers and `nonce` on the rest.
  const tail = fields[fields.length - 1].name;
  message[tail] = opts.nonce;

  // Keep only the declared fields, in the declared order, so a stray
  // extra key cannot change the hash.
  const ordered: Record<string, unknown> = {};
  for (const f of fields) {
    if (!(f.name in message)) throw new Error("missing field for " + opts.primaryType + ": " + f.name);
    ordered[f.name] = message[f.name];
  }

  const flat = await opts.wallet.signTypedData(
    USER_SIGNED_DOMAIN,
    { [opts.primaryType]: fields },
    ordered,
  );

  return {
    action: {
      type: opts.actionType,
      hyperliquidChain: opts.net,
      signatureChainId: SIGNATURE_CHAIN_ID,
      ...opts.payload,
      [tail]: opts.nonce,
    },
    nonce: opts.nonce,
    signature: toRsv(flat),
  };
}

/* ── L1 actions ───────────────────────────────────────────────────── */

function u64be(n: number): Uint8Array {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setBigUint64(0, BigInt(n), false);
  return new Uint8Array(buf);
}

/**
 * The connectionId an L1 action is signed over:
 *   keccak256( msgpack(action) || nonce:u64 || vault || expiry? )
 *
 * `vault` is a single 0x00 when absent, or 0x01 followed by the 20 address
 * bytes. `expiresAfter`, when present, is appended as 0x00 then a u64 --
 * note the leading byte is 0x00 and not 0x01, which reads like a bug but
 * is what the protocol does.
 */
export function l1ConnectionId(opts: {
  action: Packable;
  nonce: number;
  vaultAddress?: string | null;
  expiresAfter?: number | null;
}): string {
  const parts: Uint8Array[] = [encode(opts.action), u64be(opts.nonce)];
  if (opts.vaultAddress) {
    parts.push(new Uint8Array([0x01]), getBytes(opts.vaultAddress));
  } else {
    parts.push(new Uint8Array([0x00]));
  }
  if (opts.expiresAfter !== undefined && opts.expiresAfter !== null) {
    parts.push(new Uint8Array([0x00]), u64be(opts.expiresAfter));
  }
  return keccak256(concat(parts));
}

const AGENT_TYPES = {
  Agent: [
    { name: "source", type: "string" },
    { name: "connectionId", type: "bytes32" },
  ],
};

/** Sign an L1 action (order, cancel, and anything else msgpack-hashed). */
export async function signL1Action(opts: {
  wallet: Wallet;
  net: HyperliquidNet;
  action: Packable;
  nonce: number;
  vaultAddress?: string | null;
  expiresAfter?: number | null;
}): Promise<SignedAction> {
  const connectionId = l1ConnectionId(opts);
  const flat = await opts.wallet.signTypedData(L1_DOMAIN, AGENT_TYPES, {
    source: l1Source(opts.net),
    connectionId,
  });
  return {
    action: opts.action as Record<string, unknown>,
    nonce: opts.nonce,
    signature: toRsv(flat),
  };
}

/* ── convenience builders ─────────────────────────────────────────── */

/** Nonces must be inside (T - 2 days, T + 1 day) of chain time. */
export function nonceNow(): number {
  return Date.now();
}

/**
 * Move USDC between the perp and spot wallets. Needed before spot
 * trading, because a bridge deposit lands on the perp side.
 */
export function usdClassTransfer(amount: string, toPerp: boolean) {
  return {
    actionType: "usdClassTransfer",
    primaryType: "HyperliquidTransaction:UsdClassTransfer",
    payload: { amount, toPerp },
  } as const;
}

/** Withdraw to an Arbitrum address. Signature only, no Arbitrum tx. */
export function withdraw3(destination: string, amount: string) {
  return {
    actionType: "withdraw3",
    primaryType: "HyperliquidTransaction:Withdraw",
    payload: { destination, amount },
  } as const;
}

/** Send USDC to another Hyperliquid account. */
export function usdSend(destination: string, amount: string) {
  return {
    actionType: "usdSend",
    primaryType: "HyperliquidTransaction:UsdSend",
    payload: { destination, amount },
  } as const;
}
