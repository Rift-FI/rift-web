import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ArrowRight, ArrowUpRight, Landmark, Loader2, MoreHorizontal, Plus, RefreshCw, X, Zap } from "lucide-react";
import useAggregateBalance from "@/hooks/data/use-aggregate-balance";
import type { SupportedCurrency } from "@/hooks/data/use-base-usdc-balance";
import useCountryDetection from "@/hooks/data/use-country-detection";
import { useMyHandle } from "@/hooks/data/use-username";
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
import { Button, Card, EmptyState, Skeleton, SkeletonRows, formatMoney } from "@/v2/ui";
import {
  Blob,
  Doodle,
  Emphasis,
  HeroBalanceCard,
  MascotSlot,
  PosterTitle,
  PromoBanner,
  QuickActions,
  type QuickActionItem,
} from "@/v2/ui/brand";
import { CurrencyPicker, Flag } from "@/v2/ui/currency-picker";
import { PaymentDrawer, PaymentListItem } from "@/v2/pages/payments/components";

type EventName = "SEND_BUTTON_CLICKED" | "RECEIVE_BUTTON_CLICKED" | "TOPUP_BUTTON_CLICKED" | "WITHDRAW_BUTTON_CLICKED";

const CARDS = [
  { id: "receive", title: "Add USDC/USDT", body: "Your wallet address and QR to receive stablecoins.", cta: "Show address", to: "/app/add-funds?tab=address", tone: "brand" as const },
  { id: "cash-out", title: "Cash out", body: "USDC and USDT to M-Pesa and mobile money.", cta: "Cash out", to: "/app/send?method=mobile", tone: "plain" as const },
  { id: "add-funds", title: "Add funds", body: "From your bank, mobile money or another wallet.", cta: "Add funds", to: "/app/add-funds", tone: "plain" as const },
  { id: "links", title: "Get paid by link", body: "Share a link or QR. Customers pay from any wallet.", cta: "Create link", to: "/app/add-funds?tab=link", tone: "plain" as const },
];

const RATES: { code: SupportedCurrency; iso: string }[] = [
  { code: "KES", iso: "ke" },
  { code: "NGN", iso: "ng" },
  { code: "UGX", iso: "ug" },
  { code: "TZS", iso: "tz" },
  { code: "MWK", iso: "mw" },
  { code: "BRL", iso: "br" },
];

const DISPLAY_CURRENCIES: SupportedCurrency[] = ["USD", "KES", "NGN", "UGX", "TZS", "CDF", "MWK", "BRL"];

function RateChip({ code, iso }: { code: SupportedCurrency; iso: string }) {
  const { data, isLoading } = useOfframpFeePreview(code);
  const rate = data?.buying_rate || data?.rate;
  return (
    <li className="flex flex-shrink-0 items-center gap-2.5 rounded-full border border-hairline bg-card px-3.5 py-2" data-testid={`rate-${code}`}>
      <Flag iso={iso} />
      <span className="text-[13px] font-semibold text-ink">{code}</span>
      <span className="text-[13px] text-ink-3 tabular-numeric">
        {isLoading && !rate ? "…" : rate ? rate.toLocaleString(undefined, { maximumFractionDigits: 2 }) : "—"}
      </span>
    </li>
  );
}

/** One full-width card per view; swipe snaps to exactly one card. */
function Carousel({ onGo }: { onGo: (to: string) => void }) {
  const ref = useRef<HTMLUListElement>(null);
  const [index, setIndex] = useState(0);
  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    setIndex(Math.round(el.scrollLeft / el.clientWidth));
  };
  const goTo = (i: number) => {
    const el = ref.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: "smooth" });
  };
  return (
    <section aria-label="Shortcuts" aria-roledescription="carousel" className="mt-8">
      <ul
        ref={ref}
        onScroll={onScroll}
        className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        data-testid="home-carousel"
      >
        {CARDS.map((c, i) => {
          const brand = c.tone === "brand";
          return (
            <li key={c.id} className="w-full flex-none snap-start snap-always" aria-roledescription="slide" aria-label={`${i + 1} of ${CARDS.length}`}>
              <button
                type="button"
                onClick={() => onGo(c.to)}
                className={cn(
                  "relative flex h-full min-h-[152px] w-full flex-col items-start overflow-hidden rounded-3xl p-5 text-left transition-transform active:scale-[0.99] cursor-pointer",
                  brand ? "border-2 border-midnight bg-accent-solid text-on-accent shadow-hard" : "border border-hairline bg-card text-ink"
                )}
              >
                {brand && <Doodle kind="sparkle" color="cream" size={22} className="absolute right-4 top-4" />}
                <span className="font-display text-[19px] font-extrabold tracking-[-0.01em]">{c.title}</span>
                <span className={cn("mt-1 text-[14px] leading-snug", brand ? "text-midnight/70" : "text-ink-3")}>{c.body}</span>
                <span
                  className={cn(
                    "mt-auto inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13.5px] font-bold",
                    brand ? "bg-midnight text-cream" : "bg-violet-soft text-accent-primary"
                  )}
                >
                  {c.cta}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex justify-center gap-1" data-testid="carousel-dots">
        {CARDS.map((c, i) => (
          <button
            key={c.id}
            type="button"
            onClick={() => goTo(i)}
            aria-label={`Show ${c.title}`}
            aria-current={i === index}
            className="flex h-5 items-center px-0.5 cursor-pointer"
          >
            <span className={cn("block h-1.5 rounded-full transition-all", i === index ? "w-4 bg-accent-primary" : "w-1.5 bg-hairline-strong")} />
          </button>
        ))}
      </div>
    </section>
  );
}

function Notice({ icon, title, body, onClick, onDismiss }: { icon: React.ReactNode; title: string; body?: string; onClick?: () => void; onDismiss?: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-3xl border border-hairline bg-card px-4 py-3">
      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-violet-soft text-accent-primary">{icon}</span>
      <button type="button" onClick={onClick} disabled={!onClick} className="min-w-0 flex-1 text-left disabled:cursor-default">
        <span className="block truncate text-[13.5px] font-semibold text-ink">{title}</span>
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
  const { data: myHandle } = useMyHandle();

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
  const [openPayment, setOpenPayment] = useState<Payment | null>(null);
  const { data: wcSessions } = useWalletConnectSessions();
  const { data: wcPending } = useWalletConnectRequests((wcSessions?.length ?? 0) > 0);
  const firstWc = wcPending?.[0];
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

  // Hero balance number. Never renders a failed read or a loading state as
  // "$0": a skeleton covers loading, "$—" covers a failed read. `reveal`
  // carries the hide toggle (same node is used for the hidden placeholder).
  const renderBalance = (reveal: boolean) => {
    if (balanceLoading && !balance) return <Skeleton className="h-11 w-44" />;
    if (!balance && balanceError)
      return (
        <span data-testid="balance-unavailable" className="text-midnight/40">
          $—
        </span>
      );
    return <span data-testid="balance-amount">{reveal ? formatMoney(balance?.totalUsd ?? 0, "USD") : "$•••••"}</span>;
  };

  const quickActions: QuickActionItem[] = [
    { icon: <ArrowUpRight className="h-5 w-5" strokeWidth={2.25} />, label: "Send", onClick: () => go("/app/send", "SEND_BUTTON_CLICKED"), testId: "home-action-send", "aria-label": "Send" },
    { icon: <Plus className="h-5 w-5" strokeWidth={2.25} />, label: "Add funds", onClick: () => go("/app/add-funds", "TOPUP_BUTTON_CLICKED"), testId: "home-action-add-funds", "aria-label": "Add funds" },
    { icon: <Landmark className="h-5 w-5" strokeWidth={2.25} />, label: "Withdraw", onClick: () => go("/app/withdraw", "WITHDRAW_BUTTON_CLICKED"), testId: "home-action-withdraw", "aria-label": "Withdraw" },
    // Rendered as a link (not a button) → the "more" hub, and keeps the
    // Send/Add funds/Withdraw action count unchanged.
    { icon: <MoreHorizontal className="h-5 w-5" strokeWidth={2.25} />, label: "More", href: "/app/advanced", testId: "home-action-more", "aria-label": "More options" },
  ];

  return (
    <div className="relative mx-auto w-full max-w-[560px] px-4 pb-16 pt-6 sm:pt-10 lg:pt-14">
      {/* Loud header */}
      <header className="relative z-10 mb-5 flex items-start justify-between gap-3">
        <div className="relative min-w-0">
          <PosterTitle as="h1" size="display-l" emphasis="money" mark="squiggle" emphasisColor="lime" className="text-ink">
            Your money.
          </PosterTitle>
          <Doodle kind="sparkle" color="lime" size={20} className="absolute -right-5 top-1" />
        </div>
        <button
          type="button"
          onClick={async () => {
            setRefreshing(true);
            await refetch();
            setRefreshing(false);
          }}
          aria-label="Refresh balance"
          className="mt-1 inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border border-hairline bg-card text-ink-2 transition-colors hover:text-ink cursor-pointer"
        >
          <RefreshCw className={cn("h-[18px] w-[18px]", refreshing && "animate-spin")} />
        </button>
      </header>

      {/* Balance hero */}
      <div id="balance-section" className="relative z-10">
        <HeroBalanceCard
          label="Balance"
          handle={myHandle?.username ?? undefined}
          hidden={hidden}
          onToggleHidden={toggleHidden}
          balance={renderBalance(true)}
          hiddenPlaceholder={renderBalance(false)}
          secondary={
            balance && displayCurrency !== "USD" && !hidden ? (
              <span>&asymp; {formatMoney(balance.localAmount, displayCurrency)}</span>
            ) : undefined
          }
          currencyPill={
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
          }
          mascot={<MascotSlot pose="home" size={64} />}
        />
        {(balanceStale || (!balance && balanceError)) && (
          <p className="mt-3 text-center text-[12.5px] text-ink-3" data-testid="balance-stale">
            {balance
              ? `Couldn't refresh · as of ${new Date(balance.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
              : "Couldn't load your balance"}
            {" · "}
            <button type="button" onClick={() => refetch()} className="cursor-pointer font-semibold text-accent-primary hover:underline">
              Retry
            </button>
          </p>
        )}
      </div>

      {/* Quick actions */}
      <nav ref={actionsRef} aria-label="Wallet actions" data-testid="home-actions" className="relative z-10 mt-6">
        <QuickActions items={quickActions} />
      </nav>

      {(zeroBalance || firstWc || inTransit.length > 0 || pendingWithdrawals.length > 0) && (
        <div className="mt-6 space-y-2">
          {zeroBalance && (
            <Notice
              icon={<Plus className="h-4 w-4" />}
              title="Add money to get started"
              body="Show your wallet address to receive USDC or USDT"
              onClick={() => go("/app/add-funds?tab=address", "TOPUP_BUTTON_CLICKED")}
            />
          )}
          {firstWc && (
            <Notice
              icon={<Zap className="h-4 w-4" />}
              title={`${firstWc.peerName} · ${formatMethod(firstWc.method)}`}
              body="Waiting for your approval"
              onClick={() => navigate("/app/advanced/walletconnect")}
            />
          )}
          {inTransit.map((e) => (
            <Notice
              key={e.id}
              icon={<Loader2 className="h-4 w-4 animate-spin" />}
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
              icon={<Loader2 className="h-4 w-4 animate-spin" />}
              title={`Payout on its way · ${e.currencySymbol} ${e.amount.toLocaleString()}`}
              onDismiss={() => {
                clearPendingWithdrawal(e.id);
                setPendingWithdrawals(getPendingWithdrawals());
              }}
            />
          ))}
        </div>
      )}

      <Carousel onGo={(to) => navigate(to)} />

      {/* Rates */}
      <section aria-label="Rates" className="mt-8">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="font-display text-[18px] font-extrabold tracking-[-0.01em] text-ink">Rates</h2>
          <span className="text-[12.5px] text-ink-3">1 USD</span>
        </div>
        <ul
          className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,transparent,#000_12px,#000_calc(100%-24px),transparent)]"
          data-testid="rates-strip"
        >
          {RATES.map((r) => (
            <RateChip key={r.code} code={r.code} iso={r.iso} />
          ))}
        </ul>
      </section>

      {/* Activity */}
      <section aria-label="Recent activity" className="mt-8">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="font-display text-[18px] font-extrabold tracking-[-0.01em] text-ink">Activity</h2>
          {payments.length > 0 && (
            <button type="button" onClick={() => navigate("/app/payments")} className="text-[13.5px] font-semibold text-accent-primary hover:underline cursor-pointer">
              See all
            </button>
          )}
        </div>
        {paymentsLoading && payments.length === 0 ? (
          <Card className="overflow-hidden">
            <SkeletonRows rows={3} />
          </Card>
        ) : paymentsError && payments.length === 0 ? (
          <Card className="overflow-hidden">
            <p className="px-6 py-10 text-center text-[14px] text-ink-3" data-testid="activity-error">
              Couldn{"’"}t load activity.{" "}
              <button type="button" onClick={() => refetchPayments()} className="cursor-pointer font-semibold text-accent-primary hover:underline">
                Retry
              </button>
            </p>
          </Card>
        ) : payments.length === 0 ? (
          <Card className="overflow-hidden">
            <EmptyState
              icon={<Plus className="h-5 w-5" />}
              title="No moves yet."
              description="Your payments show up here. Add money to get started."
              action={
                <Button onClick={() => go("/app/add-funds", "TOPUP_BUTTON_CLICKED")}>
                  Add money
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              }
            />
          </Card>
        ) : (
          <Card className="overflow-hidden">
            <ul className="divide-y divide-hairline">
              {payments.slice(0, 5).map((p) => (
                <PaymentListItem key={p.id} payment={p} onOpen={setOpenPayment} />
              ))}
            </ul>
          </Card>
        )}
      </section>

      {/* Promo */}
      <PromoBanner
        className="mt-8"
        variant="violet"
        headline={
          <>
            Get paid, <Emphasis mark="squiggle" color="lime">anywhere.</Emphasis>
          </>
        }
        description="One link. Any wallet. Straight to you."
        cta={{ label: "Create a link", onClick: () => navigate("/app/add-funds?tab=link"), "aria-label": "Create a payment link" }}
        art={<Blob color="lime" variant={3} size={220} opacity={0.9} className="translate-x-12 translate-y-2" />}
      />

      <PaymentDrawer payment={openPayment} onClose={() => setOpenPayment(null)} />
      <RedirectLinks isOpen={redirectOpen} onClose={() => setRedirectOpen(false)} redirectType={redirectType} />
    </div>
  );
}
