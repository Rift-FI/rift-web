import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router";
import { AtSign, Building2, Receipt, Smartphone, Store, Wallet } from "lucide-react";
import Pay from "@/features/pay";
import useAnalytics from "@/hooks/use-analytics";
import { cn } from "@/lib/utils";
import { Page } from "@/v2/ui";
import { MicroLabel, PosterTitle } from "@/v2/ui/brand";
import SendRift from "./send-rift";
import SendWallet from "./send-wallet";

type Method = "rift" | "wallet" | "mobile" | "bank" | "till" | "paybill";

const DESTINATIONS: { value: Method; label: string; icon: typeof Wallet }[] = [
  // Rift first: it is the only destination Rift takes no cut on, so it should
  // be the one a user sees before they reach for a dearer rail. The DEFAULT stays
  // "mobile" below, because that is where the existing volume goes and
  // changing a default silently re-routes habits.
  { value: "rift", label: "Rift", icon: AtSign },
  { value: "mobile", label: "Mobile", icon: Smartphone },
  { value: "bank", label: "Bank", icon: Building2 },
  { value: "till", label: "Till", icon: Store },
  { value: "paybill", label: "Paybill", icon: Receipt },
  { value: "wallet", label: "Wallet", icon: Wallet },
];

/**
 * Send: one page for every destination — a wallet address, M-Pesa and other
 * mobile money, bank accounts, tills and paybills.
 */
export default function Send() {
  const [params, setParams] = useSearchParams();
  const { logEvent } = useAnalytics();
  const raw = params.get("method") as Method | null;
  const method: Method = raw && DESTINATIONS.some((d) => d.value === raw) ? raw : "mobile";

  /**
   * Switch rail, keeping everything else in the URL.
   *
   * This used to be setParams({ method }) - an object, which REPLACES the
   * whole query string. A payer arriving from a pay link at
   * ?method=rift&to=amschel&amount=2000&currency=KES lost the handle, the
   * amount and the currency the moment they touched any tab, including
   * tapping "Rift" again. Switching away and back now restores the prefill.
   */
  function selectMethod(value: Method) {
    const next = new URLSearchParams(params);
    next.set("method", value);
    setParams(next, { replace: true });
  }

  // A deep link can select a rail that sits off the right edge on a phone.
  const activeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [method]);

  useEffect(() => {
    logEvent("PAGE_VISIT_SEND", { method });
  }, [method]);

  return (
    <Page>
      {/* Loud header, calm content: a poster title + a mono micro-label. */}
      <header className="mb-6 max-w-[760px]">
        <MicroLabel className="text-ink-3">MOVE MONEY</MicroLabel>
        <PosterTitle size="display-xl" emphasis="Send." emphasisColor="lime" className="mt-2 text-ink">
          Send.
        </PosterTitle>
      </header>
      {/*
        A rail, not a grid of cards. Six ringed boxes stacked icon-over-label
        put six borders and ~72px of chrome above the thing people came to do,
        and gave every rail the same weight. One scrollable line of tiles is
        half the height and scales past six.

        The active tile is lime (brand-v2): exactly one lime item on screen at
        a time, midnight text on it. The "No fee" tag on Rift is the only other
        accent — the one thing here a person cannot read off the label.

        It says "No fee", not "Free". Rift takes nothing on a Rift-to-Rift
        transfer, which is the real difference from every other rail here -
        those carry 2.7-7% inside the offramp rate. But the network still
        charges gas, paid out of the sender's own balance, so "Free" was a
        promise the balance would contradict.
      */}
      <div
        role="radiogroup"
        aria-label="Send to"
        className="-mx-1 mb-6 flex max-w-[760px] gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        data-testid="send-destinations"
      >
        {DESTINATIONS.map((d) => {
          const active = d.value === method;
          return (
            <button
              key={d.value}
              ref={active ? activeRef : undefined}
              type="button"
              role="radio"
              aria-checked={active}
              data-testid={`method-${d.value}`}
              onClick={() => selectMethod(d.value)}
              className={cn(
                "flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-semibold transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary focus-visible:ring-offset-1",
                active ? "bg-accent-solid text-on-accent" : "bg-card text-ink-2 ring-1 ring-hairline hover:text-ink hover:ring-hairline-strong"
              )}
            >
              <d.icon className="h-[15px] w-[15px]" aria-hidden="true" />
              {d.label}
              {d.value === "rift" && !active ? (
                <span className="rounded-full bg-lime-soft px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-accent-primary">
                  No fee
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {method === "rift" ? (
        <SendRift />
      ) : method === "wallet" ? (
        <SendWallet />
      ) : (
        <div className="max-w-[760px]">
          <Pay key={method} method={method} />
        </div>
      )}
    </Page>
  );
}
