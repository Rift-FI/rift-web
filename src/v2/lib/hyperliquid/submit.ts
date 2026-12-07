/**
 * Opening and operating a Hyperliquid account from the Rift Safe.
 *
 * TWO USER OPS, NOT ONE. The deposit is logically one batch (move USDC to
 * the trading key, then have the bridge pull it), but the backend's
 * preview endpoint takes a single `transactionData` and wraps it as
 * calls:[one] -- there is no route that accepts an array, even though the
 * `calls` intent itself supports up to 16. So this submits them in
 * sequence: two passkey prompts and two gas payments.
 *
 * That is a UX cost, not a correctness one, and it has an upside: if the
 * second op fails the USDC is sitting on the trading key and the deposit
 * leg can be retried on its own with a fresh permit. Collapsing it into
 * one prompt needs a backend route taking { chain, calls[] }, which is
 * the obvious follow-up.
 *
 * Gas is paid in USDC from the Safe throughout, via sendChainTx's
 * paymaster selection. The trading key never needs ETH.
 */

import { sendChainTx } from "@/lib/nonCustodial";
import { nonCustodialConfig } from "@/lib/nonCustodial";
import { exchange } from "./client";
import {
  signUserAction,
  nonceNow,
  usdClassTransfer,
  withdraw3,
  type SignedAction,
} from "./actions";
import { buildDepositBatch, usdcBaseUnits } from "./deposit";
import { signDepositPermit } from "./permit";
import { createTradingKey, loadSealed, withTradingKey } from "./trading-key";
import type { HyperliquidNet } from "./config";

export function rpId(): string {
  return nonCustodialConfig().passkeyRpId;
}

export type OpenStep =
  | "creating-key"
  | "signing-permit"
  | "funding"
  | "depositing"
  | "waiting"
  | "done";

export interface OpenResult {
  tradingAddress: string;
  fundingHash: string;
  depositHash: string;
}

/**
 * Create the trading key if needed, then fund it and push the USDC into
 * the bridge. The deposit IS the account creation; there is no signup.
 */
export async function openAccount(opts: {
  /** the Safe address */
  owner: string;
  amount: string;
  onStep?: (step: OpenStep) => void;
}): Promise<OpenResult> {
  const id = rpId();
  const step = opts.onStep ?? (() => {});

  let sealed = await loadSealed(opts.owner);
  if (!sealed) {
    step("creating-key");
    sealed = await createTradingKey({ owner: opts.owner, rpId: id });
  }
  const tradingAddress = sealed.address;
  const value = usdcBaseUnits(opts.amount);

  // The trading key signs the permit. Free, off chain, and the only thing
  // the trading key is asked to do before it has any gas.
  step("signing-permit");
  const permit = await withTradingKey({ owner: opts.owner, rpId: id }, (wallet) =>
    signDepositPermit({ wallet, value }),
  );

  // Built before either op so an invalid pair (wrong amount, expired
  // permit, under the 5 USDC floor) throws BEFORE any money moves.
  const batch = buildDepositBatch({ tradingKey: tradingAddress, amount: opts.amount, permit });

  step("funding");
  const funding = await sendChainTx("ARBITRUM", batch.calls[0]);

  step("depositing");
  const deposit = await sendChainTx("ARBITRUM", batch.calls[1]);

  step("waiting");
  return { tradingAddress, fundingHash: funding.hash, depositHash: deposit.hash };
}

/**
 * Retry just the bridge leg, for when the first attempt left the USDC on
 * the trading key. Signs a FRESH permit: the USDC nonce has moved if the
 * old permit actually landed, and the old deadline may have passed.
 */
export async function retryDeposit(opts: {
  owner: string;
  amount: string;
}): Promise<{ hash: string }> {
  const id = rpId();
  const sealed = await loadSealed(opts.owner);
  if (!sealed) throw new Error("no trading key on this device");
  const value = usdcBaseUnits(opts.amount);
  const permit = await withTradingKey({ owner: opts.owner, rpId: id }, (wallet) =>
    signDepositPermit({ wallet, value }),
  );
  const batch = buildDepositBatch({
    tradingKey: sealed.address,
    amount: opts.amount,
    permit,
  });
  return sendChainTx("ARBITRUM", batch.calls[1]);
}

/* ── signed actions (no gas, no chain tx) ─────────────────────────── */

async function signAndSend(
  owner: string,
  net: HyperliquidNet,
  spec: { actionType: string; primaryType: string; payload: Record<string, unknown> },
): Promise<SignedAction> {
  const signed = await withTradingKey({ owner, rpId: rpId() }, (wallet) =>
    signUserAction({ wallet, net, ...spec, nonce: nonceNow() }),
  );
  await exchange(net, signed);
  return signed;
}

/**
 * Move USDC between the perp and spot wallets. A bridge deposit lands on
 * the perp side, so this is required before buying anything spot.
 */
export function moveUsdc(opts: {
  owner: string;
  net: HyperliquidNet;
  amount: string;
  toPerp: boolean;
}) {
  return signAndSend(opts.owner, opts.net, usdClassTransfer(opts.amount, opts.toPerp));
}

/**
 * Withdraw to an Arbitrum address -- normally the user's own Safe, which
 * puts the money back under passkey control. Signature only: Hyperliquid's
 * validators do the Arbitrum side, and there is a $1 fee.
 */
export function withdrawToSafe(opts: {
  owner: string;
  net: HyperliquidNet;
  amount: string;
  destination: string;
}) {
  return signAndSend(opts.owner, opts.net, withdraw3(opts.destination, opts.amount));
}
