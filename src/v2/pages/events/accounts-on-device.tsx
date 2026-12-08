/**
 * Other markets accounts stored on this browser.
 *
 * This exists because one did. The owner string a record is filed under
 * comes from a field that has changed value between sessions, so a
 * person signed in to the same Rift account twice ended up with two
 * markets accounts, and a 10 USDC deposit sat under the one the app had
 * stopped looking at while every screen read zero.
 *
 * Minting a second account on a failed read is fixed, and a pinned
 * account now survives a flip. The field itself is still the field, so
 * this is both the way back for anybody it already happened to and the
 * standing answer to "my balance is wrong": see every account this
 * device holds, with what each is actually worth, and choose.
 *
 * Shown only when there is more than one, so the normal case never sees
 * it. The balance beside each is read from the venue, because an address
 * on its own does not tell anybody which one is theirs -- the money
 * does.
 */
import { useQuery } from "@tanstack/react-query";
import { Layers } from "lucide-react";
import { Button } from "@/v2/ui";
import { cn } from "@/lib/utils";
import {
  listSealed,
  pinStoredAccount,
  type SealedTradingKey,
} from "@/v2/lib/hyperliquid/trading-key";
import { NET } from "@/v2/lib/hyperliquid/use-hyperliquid";
import { perpState, spotState } from "@/v2/lib/hyperliquid/client";
import { usd } from "./format";

function useDeviceAccounts() {
  return useQuery<SealedTradingKey[]>({
    queryKey: ["hl", "device-accounts"],
    queryFn: () => listSealed(),
    staleTime: 10_000,
  });
}

/** What one stored account is worth, both sides added, as the app counts it. */
function useAccountWorth(address: string) {
  return useQuery<number>({
    queryKey: ["hl", "account-worth", NET, address.toLowerCase()],
    queryFn: async () => {
      const [perp, spot] = await Promise.all([
        perpState(NET, address),
        spotState(NET, address),
      ]);
      const margin = Number(perp.marginSummary?.accountValue ?? 0);
      const usdc = Number((spot.balances ?? []).find((b) => b.coin === "USDC")?.total ?? 0);
      return margin + usdc;
    },
    staleTime: 30_000,
  });
}

function Row({
  record,
  active,
  onUse,
}: {
  record: SealedTradingKey;
  active: boolean;
  onUse: () => void;
}) {
  const { data: worth, isLoading } = useAccountWorth(record.address);
  return (
    <li
      data-testid={`device-account-${record.address.toLowerCase()}`}
      className={cn(
        "rounded-lg border px-3.5 py-3",
        active ? "border-accent-primary bg-hue-teal-tint" : "border-hairline bg-surface-subtle",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 flex-1 break-all font-mono text-[11.5px] leading-relaxed text-ink-2">
          {record.address}
        </p>
        <p className="flex-shrink-0 text-[15px] font-semibold text-ink tabular-numeric">
          {isLoading && worth === undefined ? "…" : usd(worth ?? 0)}
        </p>
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <span className="text-[12px] text-ink-3">
          {active ? "In use now" : "On this device"}
        </span>
        {!active && (
          <Button size="sm" variant="secondary" onClick={onUse} data-testid="device-account-use">
            Use this one
          </Button>
        )}
      </div>
    </li>
  );
}

export function AccountsOnDevice({
  owner,
  current,
  onSwitched,
}: {
  owner: string;
  current: SealedTradingKey;
  onSwitched: () => void;
}) {
  const { data: accounts } = useDeviceAccounts();
  const all = accounts ?? [];
  if (all.length < 2) return null;

  return (
    <section
      className="rounded-xl border border-hairline bg-card px-5 py-5"
      data-testid="device-accounts"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-hue-violet-tint">
          <Layers className="h-[18px] w-[18px] text-hue-violet" strokeWidth={1.9} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold text-ink">Accounts on this device</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
            This browser holds more than one. Pick the one your money is in. Each still opens with
            the passkey that made it.
          </p>
        </div>
      </div>
      <ul className="mt-4 space-y-2">
        {all.map((r) => (
          <Row
            key={r.address}
            record={r}
            active={r.address.toLowerCase() === current.address.toLowerCase()}
            onUse={() => void pinStoredAccount(owner, r.address).then(onSwitched)}
          />
        ))}
      </ul>
    </section>
  );
}
