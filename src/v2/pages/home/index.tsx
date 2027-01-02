import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router";
import { ArrowUpRight, Eye, EyeOff, Landmark, LayoutGrid, Loader2, Plus, RefreshCw, ShieldAlert, X, Zap } from "lucide-react";
import useAggregateBalance from "@/hooks/data/use-aggregate-balance";
import type { SupportedCurrency } from "@/hooks/data/use-base-usdc-balance";
import useCountryDetection from "@/hooks/data/use-country-detection";
import { useOfframpFeePreview } from "@/hooks/data/use-offramp-fee";
import useAnalytics from "@/hooks/use-analytics";
import { useWalletConnectRequests, useWalletConnectSessions } from "@/hooks/walletconnect/use-walletconnect";
import { formatMethod } from "@/lib/walletconnect";
import { clearInTransit, getInTransit, type InTransitEntry } from "@/lib/in-transit";
import { clearPendingWithdrawal, getPendingWithdrawals, type PendingWithdrawal } from "@/lib/pending-withdrawal";
import { cn } from "@/lib/utils";
import { usePlatformDetection } from "@/utils/platform";
import { backButton } from "@telegram-apps/sdk-react";
import RedirectLinks from "@/features/redirectlinks";
import { usePayments, type Payment } from "@/v2/lib/payments";
import { Skeleton, formatMoney } from "@/v2/ui";
import { QuickActions, usePrefersReducedMotion, type QuickActionItem } from "@/v2/ui/brand";
import { CurrencyPicker, Flag } from "@/v2/ui/currency-picker";
import { PaymentDrawer, PaymentListItem } from "@/v2/pages/payments/components";
import { useOpenRecovery } from "@/v2/lib/walletRecovery";
import { recoveryBanner } from "@/v2/pages/recovery/shared";

type EventName = "SEND_BUTTON_CLICKED" | "RECEIVE_BUTTON_CLICKED" | "TOPUP_BUTTON_CLICKED" | "WITHDRAW_BUTTON_CLICKED";

const RATES: { code: SupportedCurrency; iso: string }[] = [
  { code: "KES", iso: "ke" },
  { code: "NGN", iso: "ng" },
  { code: "GHS", iso: "gh" },
  { code: "TZS", iso: "tz" },
  { code: "UGX", iso: "ug" },
  { code: "RWF", iso: "rw" },
  { code: "MWK", iso: "mw" },
];

/**
 * Balance display currencies: USD plus exactly the currencies Rift pays out
 * to (same list as the mobile app). A saved choice outside it reads as USD.
 */
const DISPLAY_CURRENCIES: SupportedCurrency[] = ["USD", "KES", "NGN", "GHS", "TZS", "UGX", "RWF", "MWK"];

// Hero balance type — Plus Jakarta 800, tabular. Shrinks on narrow screens
// like the mobile app's `adjustsFontSizeToFit` (56px on the centered column).
const BALANCE_STYLE: CSSProperties = {
  fontFamily: "var(--font-sans)",
  fontWeight: 800,
  letterSpacing: "-0.03em",
  fontVariantNumeric: "tabular-nums lining-nums",
  fontSize: "clamp(2.375rem, 11vw, 3.5rem)",
  lineHeight: 1,
};

/** One borderless flag + code + rate — the ticker's unit (matches the app). */
function RateItem({ code, iso, "aria-hidden": ariaHidden }: { code: SupportedCurrency; iso: string; "aria-hidden"?: boolean }) {
  const { data, isLoading } = useOfframpFeePreview(code);
  const rate = data?.buying_rate || data?.rate;
  return (
    <div className="flex flex-shrink-0 items-center gap-2 pr-6" data-testid={ariaHidden ? undefined : `rate-${code}`} aria-hidden={ariaHidden}>
      <Flag iso={iso} className="h-[18px] w-[18px]" />
      <span className="text-[13px] font-bold text-ink">{code}</span>
      <span className="text-[13px] text-ink-3 tabular-numeric">
        {isLoading && !rate ? "…" : rate ? rate.toLocaleString(undefined, { maximumFractionDigits: 2 }) : "—"}
      </span>
    </div>
  );
}

/**
 * Rates ticker: borderless items drift leftward in a seamless loop (two
 * identical copies; -50% hides the join). Pauses on hover; falls back to a
 * static, swipeable strip under prefers-reduced-motion.
 */
function RatesMarquee() {
  const reduced = usePrefersReducedMotion();
  if (reduced) {
    return (
      <div data-testid="rates-strip" className="flex gap-6 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {RATES.map((r) => (
          <RateItem key={r.code} code={r.code} iso={r.iso} />
        ))}
      </div>
    );
  }
  return (
    <div data-testid="rates-strip" aria-label="Rates ticker" className="group relative overflow-hidden">
      <div className="flex w-max animate-[rift-marquee_20s_linear_infinite] group-hover:[animation-play-state:paused]">
        {RATES.map((r) => (
          <RateItem key={r.code} code={r.code} iso={r.iso} />
        ))}
        {RATES.map((r) => (
          <RateItem key={`${r.code}-2`} code={r.code} iso={r.iso} aria-hidden />
        ))}
      </div>
    </div>
  );
}

function Notice({ icon, title, body, onClick, onDismiss }: { icon: React.ReactNode; title: string; body?: string; onClick?: () => void; onDismiss?: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-hairline bg-card px-3.5 py-3">
      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-teal-50 text-accent-secondary">{icon}</span>
      <button type="button" onClick={onClick} disabled={!onClick} className="min-w-0 flex-1 text-left disabled:cursor-default">
        <span className="block truncate text-[14px] font-semibold text-ink">{title}</span>
        {body && <span className="block truncate text-[12.5px] text-ink-3">{body}</span>}
      </button>
      {onDismiss && (
        <button type="button" onClick={onDismiss} aria-label="Dismiss" className="rounded-md p-1 text-ink-3 hover:text-ink cursor-pointer">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const { logEvent } = useAnalytics();
  const { isTelegram } = usePlatformDetection();

  /* Balance */
  const { data: countryInfo, isLoading: countryLoading } = useCountryDetection();
  const [displayCurrency, setDisplayCurrency] = useState<SupportedCurrency>(() => {
    const s = localStorage.getItem("selected_currency") as SupportedCurrency | null;
    return s && DISPLAY_CURRENCIES.includes(s) ? s : "USD";
  });
  useEffect(() => {
    if (countryInfo && !countryLoading && !localStorage.getItem("selected_currency")) {
      const c = countryInfo.currency as SupportedCurrency;
      if (DISPLAY_CURRENCIES.includes(c)) {
        setDisplayCurrency(c);
        localStorage.setItem("selected_currency", c);
      }
    }
  }, [countryInfo, countryLoading]);
  const { data: balance, isLoading: balanceLoading, isStale: balanceStale, error: balanceError, refetch } = useAggregateBalance({ currency: displayCurrency });
  const [hidden, setHidden] = useState(() => localStorage.getItem("rift_hide_balance") === "1");
  const [refreshing, setRefreshing] = useState(false);
  // A loaded, empty wallet: nudge to fund it. Not shown while loading or on a
  // failed read (which never renders as $0), so it can't flash on a slow load.
  const zeroBalance = !!balance && !balanceError && (balance.totalUsd ?? 0) === 0;

  /* Activity + notices */
  const { data: payments, isLoading: paymentsLoading, isError: paymentsError, refetch: refetchPayments } = usePayments();
  const list = payments ?? [];
  const [openPayment, setOpenPayment] = useState<Payment | null>(null);
  const { data: wcSessions } = useWalletConnectSessions();
  const { data: wcPending } = useWalletConnectRequests((wcSessions?.length ?? 0) > 0);
  const firstWc = wcPending?.[0];
  const { data: recovery } = useOpenRecovery();
  const [inTransit, setInTransit] = useState<InTransitEntry[]>(() => getInTransit());
  const [pendingWithdrawals, setPendingWithdrawals] = useState<PendingWithdrawal[]>(() => getPendingWithdrawals());
  useEffect(() => {
    const t = setInterval(() => {
      setInTransit(getInTransit());
      setPendingWithdrawals(getPendingWithdrawals());
    }, 5000);
    return () => clearInterval(t);
  }, []);

  /* Incoming collect / request links */
  const [redirectOpen, setRedirectOpen] = useState(false);
  const [redirectType, setRedirectType] = useState<"RECEIVE-FROM-COLLECT-LINK" | "SEND-TO-REQUEST-LINK">("RECEIVE-FROM-COLLECT-LINK");
  const checkRedirectObjects = useCallback(() => {
    if (localStorage.getItem("collectobject") !== null) {
      setRedirectType("RECEIVE-FROM-COLLECT-LINK");
      setRedirectOpen(true);
    } else if (localStorage.getItem("requestobject") !== null) {
      setRedirectType("SEND-TO-REQUEST-LINK");
      setRedirectOpen(true);
    } else {
      setRedirectOpen(false);
    }
  }, []);
  useEffect(() => {
    checkRedirectObjects();
    const t = setInterval(checkRedirectObjects, 2000);
    const onStorage = (e: StorageEvent) => {
      if (e.key === "collectobject" || e.key === "requestobject") checkRedirectObjects();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      clearInterval(t);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    logEvent("PAGE_VISIT_HOME");
  }, []);
  useEffect(() => {
    if (!isTelegram) return;
    if (backButton.isSupported()) backButton.mount();
    if (backButton.isVisible()) backButton.hide();
    return () => backButton.unmount();
  }, [isTelegram]);

  // The onboarding tour locates the Add funds action by id
  // (getElementById("topup-button")). The QuickActions primitive can't carry
  // an element id, so tag the rendered node once mounted.
  const actionsRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    actionsRef.current?.querySelector('[data-testid="home-action-add-funds"]')?.setAttribute("id", "topup-button");
  }, []);

  const go = (to: string, event?: EventName) => {
    if (event) logEvent(event);
    navigate(to);
  };

  const toggleHidden = () =>
    setHidden((v) => {
      localStorage.setItem("rift_hide_balance", v ? "0" : "1");
      return !v;
    });

  const quickActions: QuickActionItem[] = [
    { icon: <ArrowUpRight className="h-6 w-6" strokeWidth={2} />, label: "Send", onClick: () => go("/app/send", "SEND_BUTTON_CLICKED"), testId: "home-action-send", "aria-label": "Send" },
    { icon: <Plus className="h-6 w-6" strokeWidth={2} />, label: "Add funds", onClick: () => go("/app/add-funds", "TOPUP_BUTTON_CLICKED"), testId: "home-action-add-funds", "aria-label": "Add funds" },
    { icon: <Landmark className="h-6 w-6" strokeWidth={2} />, label: "Withdraw", onClick: () => go("/app/withdraw", "WITHDRAW_BUTTON_CLICKED"), testId: "home-action-withdraw", "aria-label": "Withdraw" },
    // Rendered as a link (not a button) → the "more" hub, and keeps the
    // Send/Add funds/Withdraw action count unchanged.
    { icon: <LayoutGrid className="h-6 w-6" strokeWidth={2} />, label: "More", href: "/app/advanced", testId: "home-action-more", "aria-label": "More options" },
  ];

  const hasNotices = !!recovery || zeroBalance || !!firstWc || inTransit.length > 0 || pendingWithdrawals.length > 0;

  return (
    <div className="mx-auto w-full max-w-[560px] px-5 pb-16 pt-5">
      {/* Balance — shown directly on the canvas (clean fintech style), not a card. */}
      <section id="balance-section" data-testid="balance-card">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="text-[14.5px] font-semibold text-ink-2">Total balance</span>
            <button
              type="button"
              onClick={toggleHidden}
              aria-pressed={hidden}
              aria-label={hidden ? "Show balance" : "Hide balance"}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ink-3 transition-colors hover:text-ink cursor-pointer"
            >
              {hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={async () => {
                setRefreshing(true);
                await refetch();
                setRefreshing(false);
              }}
              aria-label="Refresh balance"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ink-3 transition-colors hover:text-ink cursor-pointer"
            >
              <RefreshCw className={cn("h-[15px] w-[15px]", refreshing && "animate-spin")} />
            </button>
          </div>
          <CurrencyPicker
            variant="chip"
            label="Balance currency"
            value={displayCurrency}
            codes={DISPLAY_CURRENCIES}
            testId="balance-currency"
            onChange={(code) => {
              const c = code as SupportedCurrency;
              setDisplayCurrency(c);
              localStorage.setItem("selected_currency", c);
              logEvent("CURRENCY_CHANGED", { currency: c });
            }}
          />
        </div>

        <div className="mt-2.5" data-testid="balance-amount">
          {balanceLoading && !balance ? (
            <Skeleton className="h-[52px] w-56 rounded-full" />
          ) : !balance && balanceError ? (
            <span data-testid="balance-unavailable" className="text-ink-3" style={BALANCE_STYLE}>
              $—
            </span>
          ) : (
            <span className="text-ink" style={BALANCE_STYLE}>
              {hidden ? "$•••" : formatMoney(balance?.totalUsd ?? 0, "USD")}
            </span>
          )}
        </div>

        {balance && displayCurrency !== "USD" && !hidden && balance.exchangeRate > 0 && Number.isFinite(balance.localAmount) && (
          <p className="mt-1.5 text-[15px] text-ink-2 tabular-numeric">&asymp; {formatMoney(balance.localAmount, displayCurrency)}</p>
        )}

        {(balanceStale || (!balance && balanceError)) && (
          <p className="mt-2 text-[12.5px] text-ink-3" data-testid="balance-stale">
            {balance
              ? `Couldn't refresh · as of ${new Date(balance.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
              : "Couldn't load your balance"}
            {" · "}
            <button type="button" onClick={() => refetch()} className="cursor-pointer font-bold text-accent-primary hover:underline">
              Retry
            </button>
          </p>
        )}
      </section>

      {/* Quick actions — 4 squircles */}
      <nav ref={actionsRef} aria-label="Wallet actions" data-testid="home-actions" className="mt-7">
        <QuickActions items={quickActions} />
      </nav>

      {hasNotices && (
        <div className="mt-6 space-y-2">
          {recovery && (
            <div data-testid="home-recovery">
              <Notice icon={<ShieldAlert className="h-[18px] w-[18px]" />} {...recoveryBanner(recovery)} onClick={() => navigate("/app/settings/security/recovery")} />
            </div>
          )}
          {zeroBalance && (
            <Notice
              icon={<Plus className="h-[18px] w-[18px]" />}
              title="Add money to get started"
              body="Mobile money, crypto, or a payment link"
              onClick={() => go("/app/add-funds", "TOPUP_BUTTON_CLICKED")}
            />
          )}
          {firstWc && (
            <Notice
              icon={<Zap className="h-[18px] w-[18px]" />}
              title={`${firstWc.peerName} · ${formatMethod(firstWc.method)}`}
              body="Waiting for your approval"
              onClick={() => navigate("/app/advanced/walletconnect")}
            />
          )}
          {inTransit.map((e) => (
            <Notice
              key={e.id}
              icon={<Loader2 className="h-[18px] w-[18px] animate-spin text-accent-primary" />}
              title={`Moving ${e.amount} ${e.token}`}
              body={`${e.fromChain} → ${e.toChain}`}
              onDismiss={() => {
                clearInTransit(e.id);
                setInTransit(getInTransit());
              }}
            />
          ))}
          {pendingWithdrawals.map((e) => (
            <Notice
              key={e.id}
              icon={<Loader2 className="h-[18px] w-[18px] animate-spin text-accent-primary" />}
              title={`Payout on its way · ${e.currencySymbol} ${e.amount.toLocaleString()}`}
              onDismiss={() => {
                clearPendingWithdrawal(e.id);
                setPendingWithdrawals(getPendingWithdrawals());
              }}
            />
          ))}
        </div>
      )}

      {/* Rates */}
      <section aria-label="Rates" className="mt-8">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-[16px] font-bold tracking-[-0.012em] text-ink">Rates</h2>
          <span className="text-[12.5px] text-ink-3">1 USD</span>
        </div>
        <RatesMarquee />
      </section>

      {/* Activity */}
      <section aria-label="Recent activity" className="mt-8">
        <div className="mb-1 flex items-baseline justify-between">
          <h2 className="text-[16px] font-bold tracking-[-0.012em] text-ink">Activity</h2>
          {list.length > 0 && (
            <button type="button" onClick={() => navigate("/app/payments")} className="text-[13.5px] font-semibold text-accent-primary hover:underline cursor-pointer">
              See all
            </button>
          )}
        </div>
        {paymentsLoading && list.length === 0 ? (
          <div className="space-y-3 py-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : paymentsError && list.length === 0 ? (
          <p className="py-8 text-center text-[14px] text-ink-3" data-testid="activity-error">
            Couldn{"’"}t load activity.{" "}
            <button type="button" onClick={() => refetchPayments()} className="cursor-pointer font-semibold text-accent-primary hover:underline">
              Retry
            </button>
          </p>
        ) : list.length === 0 ? (
          <p className="py-8 text-center text-[14px] text-ink-3">No moves yet.</p>
        ) : (
          <ul className="-mx-5 divide-y divide-hairline">
            {list.slice(0, 5).map((p) => (
              <PaymentListItem key={p.id} payment={p} onOpen={setOpenPayment} />
            ))}
          </ul>
        )}
      </section>

      <PaymentDrawer payment={openPayment} onClose={() => setOpenPayment(null)} />
      <RedirectLinks isOpen={redirectOpen} onClose={() => setRedirectOpen(false)} redirectType={redirectType} />
    </div>
  );
}
