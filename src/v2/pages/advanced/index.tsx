import { useNavigate } from "react-router";
import { ArrowLeftRight, ChevronRight, Coins, Plug } from "lucide-react";
import { SheetModal, SheetRow, useCloseSheet } from "@/v2/ui/sheet-modal";

const ITEMS = [
  { id: "assets", label: "Assets", sub: "Your tokens on every network", icon: Coins, to: "/app/advanced/assets" },
  { id: "walletconnect", label: "WalletConnect", sub: "Use Rift with other apps", icon: Plug, to: "/app/advanced/walletconnect" },
  { id: "move", label: "Move funds", sub: "Bridge between networks", icon: ArrowLeftRight, to: "/app/convert" },
];

/**
 * More: a bottom-sheet chooser over Home, like mobile's /more. Picks the
 * wallet's power tools. Each choice REPLACES this sheet with its page, so Back
 * from that page returns to Home rather than to this chooser.
 */
export default function Advanced() {
  const navigate = useNavigate();
  const close = useCloseSheet();
  return (
    <SheetModal title="More" onClose={close} testId="more-sheet">
      <ul className="space-y-2.5" data-testid="advanced-list">
        {ITEMS.map((it) => (
          <li key={it.id}>
            <SheetRow
              testId={`advanced-${it.id}`}
              icon={<it.icon className="h-[22px] w-[22px]" strokeWidth={2} />}
              title={it.label}
              description={it.sub}
              trailing={<ChevronRight className="h-[18px] w-[18px] flex-shrink-0 text-ink-3" aria-hidden="true" />}
              onClick={() => navigate(it.to, { replace: true })}
            />
          </li>
        ))}
      </ul>
    </SheetModal>
  );
}
