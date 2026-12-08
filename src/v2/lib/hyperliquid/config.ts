/**
 * Hyperliquid constants and EIP-712 domains.
 *
 * Addresses and the 5 USDC floor come from Hyperliquid's own docs; the
 * floor matters because a smaller deposit "will not be credited and be
 * lost forever", so it is enforced client-side -- the bridge does not
 * check it on chain.
 */

/** Arbitrum One. Deposits and the USDC permit both live here. */
export const ARBITRUM_CHAIN_ID = 42161;

/** Hex form Hyperliquid expects in `signatureChainId`. */
export const SIGNATURE_CHAIN_ID = "0xa4b1";

/** Native USDC on Arbitrum. NOT USDC.e -- bridging the wrong one strands it. */
export const ARBITRUM_USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";

/** Bridge2. The depositor is whoever the USDC comes from. */
export const BRIDGE2 = "0x2Df1c51E09aECF9cacB7bc98cB1742757f163dF7";

export const API_BASE = "https://api.hyperliquid.xyz";
export const TESTNET_API_BASE = "https://api.hyperliquid-testnet.xyz";

/** Below this the deposit is destroyed, not refunded. */
export const MIN_DEPOSIT_USDC = 5;

export const USDC_DECIMALS = 6;

export type HyperliquidNet = "Mainnet" | "Testnet";

export function apiBase(net: HyperliquidNet): string {
  return net === "Mainnet" ? API_BASE : TESTNET_API_BASE;
}

/**
 * Domain for user-signed actions (deposits-adjacent transfers, withdraw,
 * agent approval). chainId is the real signing chain, so a wallet shows a
 * sensible network when it prompts.
 */
export const USER_SIGNED_DOMAIN = {
  name: "HyperliquidSignTransaction",
  version: "1",
  chainId: ARBITRUM_CHAIN_ID,
  verifyingContract: "0x0000000000000000000000000000000000000000",
} as const;

/**
 * Domain for L1 actions (orders, cancels). chainId 1337 is not a real
 * network -- it is a fixed constant in Hyperliquid's scheme, and changing
 * it to Arbitrum's id makes every order fail signature verification.
 */
export const L1_DOMAIN = {
  name: "Exchange",
  version: "1",
  chainId: 1337,
  verifyingContract: "0x0000000000000000000000000000000000000000",
} as const;

/** `source` in the Agent struct: "a" on mainnet, "b" on testnet. */
export function l1Source(net: HyperliquidNet): "a" | "b" {
  return net === "Mainnet" ? "a" : "b";
}

/**
 * Where this device remembers which of a person's addresses its markets
 * accounts are filed under.
 *
 * It holds only a map between that person's own public addresses, so it
 * is not a credential and nothing in it is secret. It has to outlive
 * sign out, because the account it points at does: the sealed key is in
 * IndexedDB and stays there. Clearing the pointer while keeping the key
 * is how an account becomes invisible to the person who owns it.
 */
export const MARKETS_OWNER_KEY = "rift.markets.owner";
