/**
 * The EIP-2612 permit that lets the Safe pay gas for the trading key's
 * bridge deposit.
 *
 * THE PROBLEM THIS SOLVES
 * The Hyperliquid account must be the trading EOA, because the bridge
 * credits whoever the USDC came from. But that EOA holds no ETH, so it
 * cannot pay gas to move its own USDC into the bridge, and funding it
 * with ETH would break "everything is paid in USDC from the Safe".
 *
 * Bridge2.batchedDepositWithPermit has no msg.sender check: it calls
 * USDC.permit(user, bridge, ...) then transferFrom(user, bridge, ...), so
 * authorisation comes from the signature, not the caller. The trading key
 * signs a permit (free, off chain) and the SAFE submits the call and pays
 * the gas in USDC through the existing token paymaster.
 *
 * `value` must equal the `usd` field of the deposit entry, because the
 * bridge passes that same number to permit.
 */

import { Contract, JsonRpcProvider, Signature, type Provider, type Wallet } from "ethers";
import { ARBITRUM_CHAIN_ID, ARBITRUM_USDC, BRIDGE2 } from "./config";

const USDC_ABI = [
  "function nonces(address owner) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
];

/** Native USDC on Arbitrum. Confirmed against Hyperliquid's own docs. */
const PERMIT_DOMAIN = {
  name: "USD Coin",
  version: "2",
  chainId: ARBITRUM_CHAIN_ID,
  verifyingContract: ARBITRUM_USDC,
} as const;

const PERMIT_TYPES = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};

/**
 * The exact typed data a deposit permit is signed over. Pure, so a test
 * can pin it without an RPC: the nonce is the only live input.
 */
export function permitTypedData(opts: {
  owner: string;
  value: bigint;
  nonce: bigint;
  deadline: number;
}) {
  return {
    domain: PERMIT_DOMAIN,
    types: PERMIT_TYPES,
    message: {
      owner: opts.owner,
      spender: BRIDGE2,
      value: opts.value,
      nonce: opts.nonce,
      deadline: opts.deadline,
    },
  };
}

export function arbitrumProvider(): Provider {
  return new JsonRpcProvider("https://arb1.arbitrum.io/rpc", ARBITRUM_CHAIN_ID, {
    staticNetwork: true,
  });
}

/** How long a signed permit stays usable. Long enough to survive a slow
 * passkey prompt and a bundler queue, short enough not to linger. */
export const PERMIT_TTL_SECONDS = 60 * 60;

export interface SignedPermit {
  owner: string;
  /** base units (6dp), equal to the deposit's `usd` */
  value: bigint;
  deadline: number;
  signature: { r: string; s: string; v: number };
}

/**
 * Sign a permit authorising the bridge to pull `value` from the trading
 * key. Reads the live permit nonce, because a stale one silently fails
 * inside the bridge's try/catch and is reported only as an event.
 */
export async function signDepositPermit(opts: {
  wallet: Wallet;
  value: bigint;
  provider?: Provider;
  /** unix seconds; defaults to now + PERMIT_TTL_SECONDS */
  deadline?: number;
}): Promise<SignedPermit> {
  const provider = opts.provider ?? arbitrumProvider();
  const usdc = new Contract(ARBITRUM_USDC, USDC_ABI, provider);
  const owner = await opts.wallet.getAddress();
  const nonce: bigint = await usdc.nonces(owner);
  const deadline = opts.deadline ?? Math.floor(Date.now() / 1000) + PERMIT_TTL_SECONDS;

  const typed = permitTypedData({ owner, value: opts.value, nonce, deadline });
  const flat = await opts.wallet.signTypedData(typed.domain, typed.types, typed.message);
  const sig = Signature.from(flat);

  return {
    owner,
    value: opts.value,
    deadline,
    // The bridge's struct is { uint256 r; uint256 s; uint8 v; }, so r and s
    // go across as numbers rather than bytes32. ethers gives 0x-hex, which
    // encodes to the same 32 bytes either way.
    signature: { r: sig.r, s: sig.s, v: sig.v },
  };
}

/** USDC the trading key already holds on Arbitrum, in base units. */
export async function tradingKeyUsdc(address: string, provider?: Provider): Promise<bigint> {
  const usdc = new Contract(ARBITRUM_USDC, USDC_ABI, provider ?? arbitrumProvider());
  return usdc.balanceOf(address);
}
