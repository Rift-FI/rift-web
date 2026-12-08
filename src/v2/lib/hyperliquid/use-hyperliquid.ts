/**
 * React state for the Hyperliquid account.
 *
 * Reads are cheap and public (an address is the only input), so balances
 * poll. Writes are each a passkey prompt, so they are explicit mutations
 * and never fire on render.
 */

import { useCallback, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import useUser from "@/hooks/data/use-user";
import { useSources } from "@/v2/pages/send/source-picker";
import { MIN_DEPOSIT_USDC, type HyperliquidNet } from "./config";
import { perpState, spotState } from "./client";
import { loadSealed, createTradingKey, deleteTradingKey, type SealedTradingKey } from "./trading-key";
import { moveUsdc, openAccount, retryDeposit, rpId, withdrawToSafe, type OpenStep } from "./submit";
import { tradingKeyUsdc } from "./permit";

/** Mainnet only for now: the testnet bridge is a different contract. */
export const NET: HyperliquidNet = "Mainnet";

/** The Safe. Same resolution order the profile page uses. */
export function useSafeAddress(): string {
  const { data: user } = useUser();
  // The user hook is loosely typed and the two address fields have both
  // been the live one at different times, so both are read in the same
  // order the profile page reads them.
  const u = user as { evmAddress?: string; address?: string } | undefined;
  return (
    u?.evmAddress ||
    u?.address ||
    (typeof localStorage !== "undefined" ? localStorage.getItem("address") : "") ||
    ""
  );
}

export function useTradingKey(owner: string) {
  return useQuery<SealedTradingKey | null>({
    queryKey: ["hl", "key", owner.toLowerCase()],
    queryFn: () => loadSealed(owner),
    enabled: Boolean(owner),
    staleTime: 10_000,
  });
}

export interface HyperliquidBalances {
  /** Perp-side account value, where a bridge deposit lands. */
  perpUsd: number;
  /** Withdrawable now, which is less than account value when positions are open. */
  withdrawable: number;
  /** Spot balances, where bought assets sit. */
  spot: { coin: string; total: number }[];
  /** USDC stranded on the trading key: a deposit leg that failed silently. */
  strandedUsdc: number;
}

export function useHyperliquidBalances(address: string | undefined) {
  return useQuery<HyperliquidBalances>({
    queryKey: ["hl", "balances", address ?? ""],
    enabled: Boolean(address),
    refetchInterval: 15_000,
    queryFn: async () => {
      const [perp, spot, stranded] = await Promise.all([
        perpState(NET, address!),
        spotState(NET, address!),
        // The bridge swallows a failed deposit without reverting, so USDC
        // sitting here is the signal that one did not land.
        tradingKeyUsdc(address!).catch(() => 0n),
      ]);
      return {
        perpUsd: Number(perp.marginSummary?.accountValue ?? 0),
        withdrawable: Number(perp.withdrawable ?? 0),
        spot: (spot.balances ?? [])
          .map((b) => ({ coin: b.coin, total: Number(b.total || 0) }))
          .filter((b) => b.total > 0),
        strandedUsdc: Number(stranded) / 1e6,
      };
    },
  });
}

/** Spendable USDC on Arbitrum in the Safe, which is what funds a deposit. */
export function useArbitrumUsdc(): { amount: number; isLoading: boolean } {
  const { sources, isLoading } = useSources("USD");
  const amount = useMemo(
    () => sources.find((s) => s.chain === "ARBITRUM" && s.token === "USDC")?.balance ?? 0,
    [sources],
  );
  return { amount, isLoading };
}

export function useHyperliquidActions(owner: string, onStep?: (s: OpenStep) => void) {
  const qc = useQueryClient();
  const invalidate = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["hl"] });
  }, [qc]);

  const create = useMutation({
    mutationFn: () => createTradingKey({ owner, rpId: rpId() }),
    onSuccess: invalidate,
  });

  const open = useMutation({
    mutationFn: (amount: string) => openAccount({ owner, amount, onStep }),
    onSuccess: invalidate,
  });

  const retry = useMutation({
    mutationFn: (amount: string) => retryDeposit({ owner, amount }),
    onSuccess: invalidate,
  });

  const move = useMutation({
    mutationFn: (args: { amount: string; toPerp: boolean }) =>
      moveUsdc({ owner, net: NET, ...args }),
    onSuccess: invalidate,
  });

  const withdraw = useMutation({
    mutationFn: (amount: string) =>
      withdrawToSafe({ owner, net: NET, amount, destination: owner }),
    onSuccess: invalidate,
  });

  const forget = useMutation({
    mutationFn: () => deleteTradingKey(owner),
    onSuccess: invalidate,
  });

  return { create, open, retry, move, withdraw, forget };
}

/**
 * Shared validation so the button and the message never disagree.
 *
 * The wording is user-facing on more than one screen, so it is written
 * for the person and not for us: it names no venue, no chain and no
 * token. It used to say that Hyperliquid destroys deposits under five
 * USDC, which named the venue on a live screen and described a mechanism
 * instead of stating a rule. The rule is all anyone needs, and the limit
 * is just as hard either way.
 */
export function depositProblem(amount: string, available: number): string | null {
  const n = Number(amount);
  if (!amount) return null;
  if (!Number.isFinite(n) || n <= 0) return "Enter an amount.";
  if (n < MIN_DEPOSIT_USDC) {
    return "The smallest amount you can add is $" + MIN_DEPOSIT_USDC.toFixed(2) + ".";
  }
  if (n > available) {
    return "You have $" + available.toFixed(2) + " in your Rift wallet.";
  }
  return null;
}
