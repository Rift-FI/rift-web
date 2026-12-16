import { QRCodeSVG } from "qrcode.react";
import { AlertTriangle, Copy, Share2 } from "lucide-react";
import { toast } from "sonner";
import useUser from "@/hooks/data/use-user";
import useAnalytics from "@/hooks/use-analytics";
import { Button, CopyButton, Skeleton } from "@/v2/ui";
import { MicroLabel } from "@/v2/ui/brand";

// Chains Rift supports for USDC / USDT deposits. Anything else is lost.
const NETWORKS = ["Base", "Ethereum", "Polygon", "Arbitrum", "Celo"];

/** Your wallet address + QR, for receiving USDC / USDT (Add funds → Address). */
export function AddressPanel() {
  const { logEvent } = useAnalytics();
  const { data: user, isLoading } = useUser();
  const address = ((user as any)?.evmAddress as string | undefined) || ((user as any)?.address as string | undefined) || localStorage.getItem("address") || "";

  const copy = () => {
    navigator.clipboard.writeText(address).catch(() => undefined);
    toast.success("Address copied");
    logEvent("COPY_ADDRESS");
  };
  const share = async () => {
    const text = `My Rift address for USDC / USDT (${NETWORKS.join(", ")}):\n${address}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Rift address", text });
        return;
      }
    } catch {
      /* cancelled */
    }
    copy();
  };

  return (
    <div className="flex flex-col items-center text-center" data-testid="address-panel">
      {/* Cream sticker card framing the QR. The QR squares stay dark-on-white
          (never themed) so every scanner reads them; only the frame is brand. */}
      <div className="relative w-full max-w-[420px] overflow-hidden rounded-hero border-2 border-hairline-strong bg-cream p-6 shadow-hard">
        <MicroLabel className="!text-midnight/60">Scan to receive</MicroLabel>
        <div className="mt-4 flex justify-center">
          <div className="rounded-3xl bg-white p-4 ring-1 ring-midnight/10" data-testid="receive-qr">
            {address ? (
              <QRCodeSVG value={address} size={196} level="M" fgColor="#10181a" bgColor="#ffffff" aria-label="Wallet address QR code" role="img" />
            ) : (
              <Skeleton className="h-[196px] w-[196px] !bg-midnight/5" />
            )}
          </div>
        </div>
      </div>

      {/* Full address — kept untruncated and copyable (mono, break-all). */}
      <div className="mt-5 flex w-full max-w-[420px] items-start gap-1 rounded-3xl bg-surface-subtle px-4 py-3 text-left ring-1 ring-hairline">
        {isLoading && !address ? (
          <Skeleton className="h-4 w-full" />
        ) : (
          <code data-testid="receive-address" className="min-w-0 flex-1 break-all font-mono text-[13.5px] leading-relaxed text-ink">
            {address}
          </code>
        )}
        {address && <CopyButton value={address} label="Copy address" />}
      </div>

      <div className="mt-4 grid w-full max-w-[420px] grid-cols-2 gap-2">
        <Button onClick={copy} disabled={!address}>
          <Copy className="h-4 w-4" aria-hidden="true" />
          Copy address
        </Button>
        <Button variant="secondary" onClick={share} disabled={!address}>
          <Share2 className="h-4 w-4" aria-hidden="true" />
          Share
        </Button>
      </div>

      {/* Network chips — show exactly what this address can receive. */}
      <div className="mt-5 flex w-full max-w-[420px] flex-wrap justify-center gap-1.5" aria-label="Supported networks">
        {NETWORKS.map((n) => (
          <span key={n} className="rounded-full border border-hairline bg-card px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-ink-2">
            {n}
          </span>
        ))}
      </div>

      <p className="mt-4 flex max-w-[420px] items-start gap-2 rounded-3xl bg-tint-pending px-4 py-3 text-left text-[12.5px] font-medium text-ink" role="note">
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-pending" aria-hidden="true" />
        Only USDC or USDT on {NETWORKS.join(", ")}. Anything else is lost.
      </p>
    </div>
  );
}
