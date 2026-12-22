import { useNavigate } from "react-router";
import { ArrowLeftRight, ChevronRight, Coins, Plug } from "lucide-react";
import { Page } from "@/v2/ui";

const ITEMS = [
  { id: "assets", label: "Assets", sub: "Your tokens on every network", icon: Coins, to: "/app/advanced/assets" },
  { id: "walletconnect", label: "WalletConnect", sub: "Use Rift with other apps", icon: Plug, to: "/app/advanced/walletconnect" },
  { id: "move", label: "Move funds", sub: "Bridge between networks", icon: ArrowLeftRight, to: "/app/convert" },
];

/** Tools for people who want more than payments. */
export default function Advanced() {
  const navigate = useNavigate();
  // Markets used to be advertised here as a trading screen. It is a tab of its
  // own now, written for someone who has never invested, and the old screen it
  // pointed at is the one this list must not hand anybody.
  const items = ITEMS;
  return (
    <Page width="narrow">
      {/* Clean header — plain title, no mascot, no squiggle (matches mobile). */}
      <header className="mb-6">
        <h1 className="font-display text-[30px] font-extrabold leading-[1.05] tracking-[-0.02em] text-ink">Advanced</h1>
      </header>

      {/* Settings-tile grid. */}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="advanced-list">
        {items.map((it) => (
          <li key={it.id}>
            <button
              type="button"
              data-testid={`advanced-${it.id}`}
              onClick={() => navigate(it.to)}
              className="group flex h-full w-full items-center gap-4 rounded-3xl border border-hairline bg-card p-5 text-left transition-colors hover:bg-surface-subtle cursor-pointer"
            >
              <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-accent-secondary">
                <it.icon className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[18px] font-semibold tracking-[-0.01em] text-ink">{it.label}</span>
                <span className="mt-0.5 block text-[14px] leading-snug text-ink-3">{it.sub}</span>
              </span>
              <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3 transition-colors group-hover:text-ink-2" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </Page>
  );
}
