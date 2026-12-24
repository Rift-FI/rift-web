import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { Building2, ChevronRight, Link2, Smartphone, type LucideIcon } from "lucide-react";
import useAnalytics from "@/hooks/use-analytics";
import { useCountries } from "@/v2/lib/countries";
import { Skeleton } from "@/v2/ui";
import { SheetModal, SheetRow, useCloseSheet } from "@/v2/ui/sheet-modal";
import { PaymentLinkPanel } from "@/features/request";
import { AddressPanel } from "@/v2/pages/receive";
import { BuyPanel } from "./buy";

type Tab = "buy" | "link" | "address";

/** Same rows and copy as mobile's /add-funds picker. */
const META: Record<Tab, { icon: LucideIcon; title: string; desc: string }> = {
  buy: { icon: Smartphone, title: "Mobile money", desc: "Top up from M-Pesa or a bank transfer" },
  address: { icon: Building2, title: "Wallet address", desc: "From another wallet or an exchange" },
  link: { icon: Link2, title: "Payment link", desc: "Request money with a shareable link" },
};

/**
 * Add funds: a bottom-sheet modal over Home, like mobile. First the method
 * picker ("How do you want to fund?"), then the chosen method in the same
 * sheet with a back arrow. `?tab=buy|link|address` deep-links straight to a
 * method. Mobile pushes a separate full screen for the method; here it stays
 * in the sheet so the existing ?tab= links keep working in place.
 */
export default function AddFunds() {
  const [params, setParams] = useSearchParams();
  const { logEvent } = useAnalytics();
  const close = useCloseSheet();
  const { countries, isLoading } = useCountries();
  const [disabled, setDisabled] = useState(false);
  // Paused corridors still offer Buy so users see "back soon" instead of nothing.
  const buyOn = !disabled && countries.some((c) => c.onrampActive || c.onrampStatus === "paused");
  const raw = params.get("tab") as Tab | null;
  // ?tab=buy with the onramp off falls back to the payment link, as before.
  const tab: Tab | null = raw === "link" || raw === "address" ? raw : raw === "buy" ? (buyOn || isLoading ? "buy" : "link") : null;

  useEffect(() => {
    logEvent("TOPUP_BUTTON_CLICKED");
  }, []);

  const choose = (m: Tab) => {
    const next = new URLSearchParams(params);
    next.set("tab", m);
    setParams(next, { replace: true });
  };
  const backToPicker = () => {
    const next = new URLSearchParams(params);
    next.delete("tab");
    setParams(next, { replace: true });
  };

  if (!tab) {
    const methods: Tab[] = [...(buyOn ? (["buy"] as Tab[]) : []), "address", "link"];
    return (
      <SheetModal title="How do you want to fund?" onClose={close} testId="add-funds-sheet">
        <div className="space-y-2.5" data-testid="fund-methods">
          {isLoading ? (
            <>
              <Skeleton className="h-[74px] w-full rounded-2xl" />
              <Skeleton className="h-[74px] w-full rounded-2xl" />
              <Skeleton className="h-[74px] w-full rounded-2xl" />
            </>
          ) : (
            methods.map((m) => {
              const { icon: Icon, title, desc } = META[m];
              return (
                <SheetRow
                  key={m}
                  testId={`fund-${m}`}
                  icon={<Icon className="h-[22px] w-[22px]" />}
                  title={title}
                  description={desc}
                  trailing={<ChevronRight className="h-[18px] w-[18px] flex-shrink-0 text-ink-3" aria-hidden="true" />}
                  onClick={() => choose(m)}
                />
              );
            })
          )}
        </div>
      </SheetModal>
    );
  }

  return (
    <SheetModal title={META[tab].title} onClose={close} onBack={backToPicker} testId="add-funds-sheet">
      {tab === "buy" &&
        (isLoading ? (
          <Skeleton className="h-[320px] w-full rounded-3xl" />
        ) : (
          <BuyPanel countries={countries} onDisabled={() => setDisabled(true)} />
        ))}
      {tab === "link" && <PaymentLinkPanel />}
      {tab === "address" && <AddressPanel />}
    </SheetModal>
  );
}
