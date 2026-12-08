/**
 * "You may already have one of these."
 *
 * A markets account is a key sealed under this browser's passkey and
 * written to this browser's storage. It does not travel. Signing in to
 * Rift on a second phone brings the wallet, the balance and the history
 * across and leaves the markets account behind, and the screen that met
 * you there offered, in good faith, to make a new one. Say yes and you
 * have two: the money is in the first, and every screen on the second
 * reads zero.
 *
 * That already happened to somebody, on one device, for a subtler
 * reason (see useSafeAddress). The device case is the same shape and
 * much easier to hit, so the open screen now leads with the question
 * instead of answering it for you.
 *
 * WHAT THIS CAN AND CANNOT KNOW. It cannot see the other device. A
 * sealed key is not readable from here and not synced anywhere, so
 * "you have an account elsewhere" is not a thing the app can assert
 * from this browser alone.
 *
 * What it can do is follow the money. Opening an account moves USDC
 * from the Rift wallet to the markets account, and that transfer is in
 * the wallet's own history, which every device sees. So: take the
 * addresses this wallet has paid on Arbitrum, ask the venue which of
 * them holds money, and anything that comes back is an account this
 * person funded and can still reach with their twelve words.
 *
 * It is written to fail quiet. No history, an unexpected shape, a
 * venue that will not answer -- all of it lands on the same plain
 * warning, which is true for everybody whether or not the lookup
 * worked. A hit only ever upgrades the message; nothing here is load
 * bearing.
 */
import { useQuery } from "@tanstack/react-query";
import { KeyRound, Smartphone } from "lucide-react";
import { Button } from "@/v2/ui";
import useOnchainHistory from "@/hooks/data/use-onchain-history";
import { accountExists, perpState, spotState } from "@/v2/lib/hyperliquid/client";
import { NET } from "@/v2/lib/hyperliquid/use-hyperliquid";
import { usd } from "./format";

/** An account this wallet funded that still holds money at the venue. */
export interface ElsewhereAccount {
  address: string;
  worth: number;
}

/** Addresses on Arbitrum are the only ones a markets account can be. */
function fundedAddresses(
  history: { recipientAddress?: string; chain?: string; token?: string; type?: string }[],
): string[] {
  const out = new Set<string>();
  for (const tx of history) {
    const to = (tx.recipientAddress ?? "").trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(to)) continue;
    if (tx.type === "receive") continue;
    if ((tx.chain ?? "").toLowerCase() !== "arbitrum") continue;
    if ((tx.token ?? "USDC").toUpperCase() !== "USDC") continue;
    out.add(to.toLowerCase());
  }
  // A wallet with a long history should not turn this screen into a
  // hundred requests. The newest few are where an account opened on
  // another device will be.
  return [...out].slice(0, 12);
}

async function worthOf(address: string): Promise<number> {
  const [perp, spot] = await Promise.all([perpState(NET, address), spotState(NET, address)]);
  const margin = Number(perp.marginSummary?.accountValue ?? 0);
  const rest = (spot.balances ?? []).reduce((a, b) => a + Number(b.total || 0), 0);
  return margin + rest;
}

/**
 * Markets accounts this wallet has paid for, that are not on this
 * device. Empty whenever the lookup cannot say -- never a guess.
 */
export function useAccountsElsewhere(enabled: boolean) {
  const { data: history } = useOnchainHistory();
  const candidates = fundedAddresses(
    Array.isArray(history) ? (history as { recipientAddress?: string }[]) : [],
  );
  return useQuery<ElsewhereAccount[]>({
    queryKey: ["hl", "elsewhere", NET, candidates.join(",")],
    enabled: enabled && candidates.length > 0,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const found = await Promise.all(
        candidates.map(async (address) => {
          try {
            if (!(await accountExists(NET, address))) return null;
            return { address, worth: await worthOf(address) };
          } catch {
            // One address the venue will not answer for must not take
            // the rest of the answer with it.
            return null;
          }
        }),
      );
      return found.filter((x): x is ElsewhereAccount => x !== null && x.worth > 0);
    },
  });
}

/** 0xff10…0ad3. Long enough to check against another screen. */
export function shortAddress(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

/**
 * The card above the two choices.
 *
 * Deliberately not a blocking step. Somebody genuinely new has to be
 * able to read past it in a second, and somebody who does have an
 * account elsewhere has to be unable to miss it.
 */
export function OtherDeviceNote({
  found,
  onRestore,
}: {
  found: ElsewhereAccount[];
  onRestore: () => void;
}) {
  const hit = found[0];
  return (
    <section
      className="rounded-xl border border-hairline bg-card px-5 py-5"
      data-testid="other-device"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-hue-amber-tint">
          {hit ? (
            <KeyRound className="h-[18px] w-[18px] text-hue-amber" strokeWidth={1.9} aria-hidden="true" />
          ) : (
            <Smartphone
              className="h-[18px] w-[18px] text-hue-amber"
              strokeWidth={1.9}
              aria-hidden="true"
            />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold text-ink">
            {hit ? "You already have an account" : "Used Markets on another phone?"}
          </h2>
          {hit ? (
            <>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
                This wallet has already paid into a markets account holding{" "}
                <span className="font-semibold text-ink tabular-numeric">{usd(hit.worth)}</span>.
                It was opened on a different phone or computer, and it stays there until you bring
                it here with your twelve words.
              </p>
              <p
                className="mt-2 break-all font-mono text-[11.5px] text-ink-3"
                data-testid="other-device-address"
              >
                {hit.address}
              </p>
              <p className="mt-2.5 text-[13px] leading-relaxed text-ink-2">
                Open a new one instead and that money does not move. It stays where it is, under
                the words you were given then.
              </p>
            </>
          ) : (
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
              Your markets account stays on the device you opened it on. It is locked to that
              device, so signing in to Rift here does not bring it across. If you have one
              already, type its twelve words here. Opening a second account leaves your money in
              the first.
            </p>
          )}
          <Button
            size="sm"
            variant={hit ? "primary" : "secondary"}
            className="mt-3.5"
            onClick={onRestore}
            data-testid="other-device-restore"
          >
            I have my twelve words
          </Button>
        </div>
      </div>
    </section>
  );
}
