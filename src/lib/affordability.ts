/**
 * Can this balance cover the payout plus its network fee?
 *
 * Pulled out of the offramp review step because the answer has three states
 * and the old inline version only had two. Gas was read as
 * `query.data ? parse(query.data.gasFeeInToken) : 0`, so a FAILED estimate
 * became a zero fee: it dropped out of the total, the balance check passed,
 * the button stayed live, and the send then died on the unreachable node
 * with viem's bare "HTTP request failed". The person who could not afford
 * the fee was the only person not told about it.
 *
 * No imports on purpose, so the tests can load this in plain Node.
 */

/** `null` gas means the estimate did not come back, which is not the same as free. */
export type Affordability = "ok" | "short" | "unknown";

export function affordability(a: {
  /** Balance of the token being spent, on the chain being spent from. */
  balance: number;
  /** Payout plus Rift's fee, in that same token. */
  spend: number;
  /** Network fee in that token, or `null` when the estimate failed. */
  gas: number | null;
}): Affordability {
  if (a.gas === null || !Number.isFinite(a.gas)) return "unknown";
  if (!Number.isFinite(a.balance) || !Number.isFinite(a.spend)) return "unknown";
  return a.balance < a.spend + a.gas ? "short" : "ok";
}

/** Total the wallet must hold, or `null` while the fee is unknown. */
export function totalRequired(spend: number, gas: number | null): number | null {
  if (gas === null || !Number.isFinite(gas) || !Number.isFinite(spend)) return null;
  return spend + gas;
}
