/**
 * Opening a Hyperliquid account: one Safe batch, gas paid in USDC.
 *
 * Two calls, in this order, as a single UserOp:
 *   1. USDC.transfer(tradingKey, amount)              -- from the Safe
 *   2. Bridge2.batchedDepositWithPermit([{tradingKey, amount, ...}])
 *
 * Call 2 works from the Safe because the bridge authorises on the permit
 * signature rather than msg.sender (see permit.ts), so the credit lands on
 * the trading key -- the identity that can actually sign withdrawals --
 * while the Safe pays the gas. The trading key never needs ETH.
 *
 * The account is created by the deposit itself; there is no signup step.
 *
 * FAILURE MODE TO BUILD FOR. The bridge catches its own permit and
 * transfer failures, emits FailedPermitDeposit, and RETURNS WITHOUT
 * REVERTING. So the UserOp can succeed while nothing was deposited, and
 * the USDC is left sitting in the trading key. That is recoverable -- the
 * Safe can submit call 2 again with a fresh permit -- but it means the
 * receipt is not evidence. Confirm against USDC's Transfer event or by
 * polling the account, never by the UserOp succeeding.
 */

import { Interface, parseUnits } from "ethers";
import {
  ARBITRUM_CHAIN_ID,
  ARBITRUM_USDC,
  BRIDGE2,
  MIN_DEPOSIT_USDC,
  USDC_DECIMALS,
} from "./config";
import type { SignedPermit } from "./permit";

const ERC20 = new Interface(["function transfer(address to, uint256 amount) returns (bool)"]);

/**
 * Verified against Bridge2.sol and Signature.sol:
 *   DepositWithPermit { address user; uint64 usd; uint64 deadline; Signature signature; }
 *   Signature         { uint256 r; uint256 s; uint8 v; }
 */
const BRIDGE = new Interface([
  "function batchedDepositWithPermit((address user, uint64 usd, uint64 deadline, (uint256 r, uint256 s, uint8 v) signature)[] deposits)",
]);

export interface Call {
  to: string;
  data: string;
  value?: string;
}

/** What the backend's `calls` intent takes. */
export interface DepositBatch {
  chainId: number;
  calls: Call[];
  paymasterToken: string;
}

export class DepositTooSmall extends Error {
  constructor(readonly minimum = MIN_DEPOSIT_USDC) {
    /*
     * Worth its own error: below the floor the money is gone, not
     * refunded. The MESSAGE, though, reaches a screen -- the transfer
     * sheet prints error.message when something fails -- so it states
     * the rule in dollars and names nothing. The mechanism is a comment,
     * which is where it belongs.
     */
    super("The smallest amount you can add is $" + minimum.toFixed(2) + ".");
    this.name = "DepositTooSmall";
  }
}

export function usdcBaseUnits(amount: string | number): bigint {
  return parseUnits(String(amount), USDC_DECIMALS);
}

/**
 * Build the batch. `permit` must have been signed for exactly `amount`,
 * by the trading key, or the bridge's permit call fails silently.
 */
export function buildDepositBatch(opts: {
  tradingKey: string;
  /** human USDC, e.g. "25" */
  amount: string | number;
  permit: SignedPermit;
}): DepositBatch {
  const value = usdcBaseUnits(opts.amount);
  if (value < usdcBaseUnits(MIN_DEPOSIT_USDC)) throw new DepositTooSmall();
  if (opts.permit.value !== value) {
    // The bridge passes `usd` straight to permit, so a mismatch is not a
    // rounding nit -- the permit simply will not authorise the pull.
    throw new Error("permit was signed for a different amount than the deposit");
  }
  if (opts.permit.owner.toLowerCase() !== opts.tradingKey.toLowerCase()) {
    throw new Error("permit owner is not the trading key");
  }
  if (opts.permit.deadline * 1000 <= Date.now()) {
    throw new Error("permit has already expired");
  }

  return {
    chainId: ARBITRUM_CHAIN_ID,
    paymasterToken: "USDC",
    calls: [
      {
        to: ARBITRUM_USDC,
        data: ERC20.encodeFunctionData("transfer", [opts.tradingKey, value]),
      },
      {
        to: BRIDGE2,
        data: BRIDGE.encodeFunctionData("batchedDepositWithPermit", [
          [
            [
              opts.tradingKey,
              value,
              BigInt(opts.permit.deadline),
              [BigInt(opts.permit.signature.r), BigInt(opts.permit.signature.s), opts.permit.signature.v],
            ],
          ],
        ]),
      },
    ],
  };
}

/**
 * Just call 2, for retrying a deposit whose permit leg failed while the
 * USDC is already sitting on the trading key. Needs a FRESH permit: the
 * USDC nonce may have moved, and the old deadline may have passed.
 */
export function buildRetryDepositBatch(opts: {
  tradingKey: string;
  amount: string | number;
  permit: SignedPermit;
}): DepositBatch {
  const full = buildDepositBatch(opts);
  return { ...full, calls: [full.calls[1]] };
}
