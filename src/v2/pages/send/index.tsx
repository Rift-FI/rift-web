import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { AtSign, Building2, Check, ChevronDown, ChevronLeft, ChevronRight, Receipt, Smartphone, Store, Wallet } from "lucide-react";
import Pay from "@/features/pay";
import useAnalytics from "@/hooks/use-analytics";
import { SheetModal, SheetRow, useCloseSheet } from "@/v2/ui/sheet-modal";
import SendRift from "./send-rift";
import SendWallet from "./send-wallet";

type Method = "rift" | "wallet" | "mobile" | "bank" | "till" | "paybill";
const METHODS: Method[] = ["rift", "wallet", "mobile", "bank", "till", "paybill"];

type Group = "rift" | "mobile" | "wallet" | "bank";
type Meta = { icon: typeof Wallet; title: string; desc: string };

/*
 * Destination picker: the first step inside the Send sheet, same as mobile
 * (src/ui/send/DestinationSheet.tsx). Four top-level destinations, and Mobile
 * money drills into the M-Pesa payment types. Rift username comes first: it is
 * the only destination Rift takes no cut on.
 */
const GROUPS: Group[] = ["rift", "mobile", "wallet", "bank"];
const GROUP_META: Record<Group, Meta> = {
  rift: { icon: AtSign, title: "Rift username", desc: "Instant to another Rift account" },
  mobile: { icon: Smartphone, title: "Mobile money", desc: "Send money, paybill or buy goods" },
  wallet: { icon: Wallet, title: "Wallet address", desc: "Send crypto to any address" },
  bank: { icon: Building2, title: "Bank account", desc: "Pay out to a bank account" },
};
type MobileSub = "mobile" | "paybill" | "till";
const MOBILE_SUBS: MobileSub[] = ["mobile", "paybill", "till"];
const SUB_META: Record<MobileSub, Meta> = {
  mobile: { icon: Smartphone, title: "Send money", desc: "To a phone number" },
  paybill: { icon: Receipt, title: "Paybill", desc: "Business number + account" },
  till: { icon: Store, title: "Buy goods (Till)", desc: "Pay a till number" },
};
const MOBILE_GROUP = new Set<Method>(["mobile", "paybill", "till"]);

const METHOD_LABEL: Record<Method, string> = {
  rift: "Rift",
  mobile: "Mobile",
  bank: "Bank",
  till: "Till",
  paybill: "Paybill",
  wallet: "Wallet",
};
const METHOD_ICON: Record<Method, typeof Wallet> = {
  rift: AtSign,
  mobile: Smartphone,
  bank: Building2,
  till: Store,
  paybill: Receipt,
  wallet: Wallet,
};

const SECTION_LABEL = "font-mono text-[11px] font-bold uppercase leading-[14px] tracking-[0.08em] text-ink-3";

function DestinationPicker({ value, onPick }: { value?: Method; onPick: (m: Method) => void }) {
  // Reopen straight into the M-Pesa list when the current method is one of them.
  const [stage, setStage] = useState<"top" | "mobile">(value && MOBILE_GROUP.has(value) ? "mobile" : "top");
  const trail = (on: boolean, drill?: boolean) =>
    on && !drill ? (
      <Check className="h-5 w-5 flex-shrink-0 text-accent-primary" strokeWidth={2.75} aria-hidden="true" />
    ) : (
      <ChevronRight className="h-[18px] w-[18px] flex-shrink-0 text-ink-3" aria-hidden="true" />
    );

  if (stage === "mobile") {
    return (
      <div className="space-y-3.5" data-testid="send-destinations">
        <button type="button" onClick={() => setStage("top")} aria-label="Back to all destinations" className="flex items-center gap-1 cursor-pointer">
          <ChevronLeft className="h-4 w-4 text-ink-3" aria-hidden="true" />
          <span className={SECTION_LABEL}>Mobile money</span>
        </button>
        <div className="space-y-2">
          {MOBILE_SUBS.map((m) => {
            const { icon: Icon, title, desc } = SUB_META[m];
            return (
              <SheetRow
                key={m}
                testId={`destination-${m}`}
                icon={<Icon className="h-[21px] w-[21px]" />}
                title={title}
                description={desc}
                selected={value === m}
                trailing={trail(value === m)}
                onClick={() => onPick(m)}
              />
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3.5" data-testid="send-destinations">
      <p className={SECTION_LABEL}>Where's it going?</p>
      <div className="space-y-2">
        {GROUPS.map((g) => {
          const { icon: Icon, title, desc } = GROUP_META[g];
          const on = g === "mobile" ? !!value && MOBILE_GROUP.has(value) : value === g;
          return (
            <SheetRow
              key={g}
              testId={`destination-${g}`}
              icon={<Icon className="h-[21px] w-[21px]" />}
              title={
                g === "rift" ? (
                  <>
                    {title}
                    {/* "No fee", not "Free": Rift takes nothing, but the network still charges gas. */}
                    <span className="ml-2 inline-block rounded-full bg-teal-50 px-1.5 py-px align-middle text-[10px] font-bold uppercase tracking-wide text-accent-secondary">No fee</span>
                  </>
                ) : (
                  title
                )
              }
              description={desc}
              selected={on}
              trailing={trail(on, g === "mobile")}
              onClick={() => (g === "mobile" ? setStage("mobile") : onPick(g))}
            />
          );
        })}
      </div>
    </div>
  );
}

/** Compact method chip in the sheet header; tap to reopen the destination picker. */
function DestinationChip({ method, onClick }: { method: Method; onClick: () => void }) {
  const Icon = METHOD_ICON[method];
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid="change-destination"
      aria-label={`Sending to ${METHOD_LABEL[method]}. Change destination`}
      className="inline-flex h-[34px] items-center gap-1.5 rounded-full bg-surface-subtle pl-2.5 pr-2 text-[13px] font-bold text-ink transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid cursor-pointer"
    >
      <Icon className="h-[15px] w-[15px] text-ink-2" aria-hidden="true" />
      <span className="max-w-[108px] truncate">{METHOD_LABEL[method]}</span>
      <ChevronDown className="h-3.5 w-3.5 text-ink-3" aria-hidden="true" />
    </button>
  );
}

/**
 * Send: a bottom-sheet modal over Home, like mobile. The flow lives in one
 * card: destination → the rail's own steps (recipient → amount → pay from →
 * review), all advancing in place. `?method=` (and a pay link's `to`, `amount`,
 * `currency`) skips the destination step. The money paths are unchanged:
 * SendRift / SendWallet / Pay keep their own state, validation and passkey.
 */
export default function Send() {
  const [params, setParams] = useSearchParams();
  const { logEvent } = useAnalytics();
  const close = useCloseSheet();
  const raw = params.get("method") as Method | null;
  const method: Method | null = raw && METHODS.includes(raw) ? raw : null;

  // Arrived pointed at a rail (deep link, pay link, Home shortcut)? Skip the
  // destination step; otherwise it is the first step in the sheet.
  const [showPicker, setShowPicker] = useState(!method);
  const userOpened = useRef(false);
  useEffect(() => {
    if (method && !userOpened.current) setShowPicker(false);
    if (!method) setShowPicker(true);
  }, [method]);

  /**
   * Switch rail, keeping everything else in the URL: a payer from a pay link
   * at ?method=rift&to=amschel&amount=2000&currency=KES keeps the handle, the
   * amount and the currency when they change destination and come back.
   */
  function selectMethod(value: Method) {
    const next = new URLSearchParams(params);
    next.set("method", value);
    userOpened.current = false;
    setShowPicker(false);
    setParams(next, { replace: true });
  }

  useEffect(() => {
    logEvent("PAGE_VISIT_SEND", { method: method ?? "picker" });
  }, [method]);

  return (
    <SheetModal
      title="Send money"
      onClose={close}
      testId="send-sheet"
      right={
        method && !showPicker ? (
          <DestinationChip
            method={method}
            onClick={() => {
              userOpened.current = true;
              setShowPicker(true);
            }}
          />
        ) : null
      }
    >
      {showPicker || !method ? (
        <DestinationPicker value={method ?? undefined} onPick={selectMethod} />
      ) : method === "rift" ? (
        <SendRift />
      ) : method === "wallet" ? (
        <SendWallet />
      ) : (
        <Pay key={method} method={method} />
      )}
    </SheetModal>
  );
}
