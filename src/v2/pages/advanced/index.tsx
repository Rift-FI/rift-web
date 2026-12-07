import { useMemo } from "react";
import { useNavigate } from "react-router";
import { ArrowLeftRight, CandlestickChart, ChevronRight, Coins, Plug } from "lucide-react";
import { Page, PageHeader } from "@/v2/ui";
import { hyperliquidUnlocked } from "@/v2/lib/hyperliquid/flag";

const ITEMS = [
  { id: "assets", label: "Assets", sub: "Your tokens on every network", icon: Coins, to: "/app/advanced/assets" },
  { id: "walletconnect", label: "WalletConnect", sub: "Use Rift with other apps", icon: Plug, to: "/app/advanced/walletconnect" },
  { id: "move", label: "Move funds", sub: "Bridge between networks", icon: ArrowLeftRight, to: "/app/convert" },
];

/** Shown only on a device that has been unlocked. See lib/hyperliquid/flag.ts. */
const HYPERLIQUID_ITEM = {
  id: "hyperliquid",
  label: "Hyperliquid",
  sub: "Trade, funded from your Rift balance",
  icon: CandlestickChart,
  to: "/app/hyperliquid",
};

/** Tools for people who want more than payments. */
export default function Advanced() {
  const navigate = useNavigate();
  // At render, not at module load: the unlock can arrive by URL after this
  // module has already been imported.
  const items = useMemo(
    () => (hyperliquidUnlocked() ? [...ITEMS, HYPERLIQUID_ITEM] : ITEMS),
    [],
  );
  return (
    <Page width="narrow">
      <PageHeader title="Advanced" />
      <ul className="overflow-hidden rounded-2xl bg-card ring-1 ring-hairline" data-testid="advanced-list">
        {items.map((it, i) => (
          <li key={it.id} className={i ? "border-t border-hairline" : ""}>
            <button
              type="button"
              data-testid={`advanced-${it.id}`}
              onClick={() => navigate(it.to)}
              className="flex w-full items-center gap-4 px-5 py-4 text-left hover:bg-surface-subtle cursor-pointer"
            >
              <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-teal-50 text-accent-primary">
                <it.icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-ink">{it.label}</span>
                <span className="block truncate text-[13px] text-ink-3">{it.sub}</span>
              </span>
              <ChevronRight className="h-4 w-4 text-ink-3" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </Page>
  );
}
