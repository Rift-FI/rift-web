/**
 * Shared building blocks for the offramp money flows (mobile-money / bank
 * payouts and withdrawals): source picker, amount step, quote + review rows.
 *
 * The maths and validation are carried over unchanged from the previous
 * step screens (PaySourceSelect / AmountInput / PaymentConfirmation and
 * their withdraw twins): fee preview → calculateOfframpFeeBreakdown, the
 * 1%-fee fallback, max-payable, first-send $3 minimum, the paymaster gas
 * estimate and the balance gate. Only the presentation changed.
 */
import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { ArrowLeftRight, Check, Wallet } from "lucide-react";
import useAggregateBalance from "@/hooks/data/use-aggregate-balance";
import type { SupportedCurrency } from "@/hooks/data/use-base-usdc-balance";
import { useOfframpFeePreview, calculateOfframpFeeBreakdown, type FeeBreakdown } from "@/hooks/data/use-offramp-fee";
import { useTransactionFee } from "@/hooks/data/use-transaction-fee";
import useUser from "@/hooks/data/use-user";
import useAccountDeployed from "@/hooks/wallet/use-account-deployed";
import { SOURCE_CONFIGS, type OfframpSource } from "@/features/withdraw/context";
import { affordability, totalRequired } from "@/lib/affordability";
import { Button, EmptyState, Field, INPUT_CLASS, Row, Rows, Skeleton } from "@/v2/ui";
import { OptionTile, SectionActions } from "@/v2/ui/flow";
import { Doodle, Keypad, MicroLabel, PosterTitle, TYPE, usePrefersReducedMotion } from "@/v2/ui/brand";
import { SmartSourcePicker, sourceKey, useSources, type SourceOption } from "./source-picker";
import { cn } from "@/lib/utils";

export const CURRENCY_SYMBOLS: Record<string, string> = {
  KES: "KSh",
  NGN: "₦",
  UGX: "USh",
  TZS: "TSh",
  CDF: "FC",
  MWK: "MK",
  BRL: "R$",
  ETB: "Br",
  GHS: "₵",
  USD: "$",
};

export const COUNTRY_NAMES: Record<string, string> = {
  KES: "Kenya",
  NGN: "Nigeria",
  UGX: "Uganda",
  TZS: "Tanzania",
  CDF: "DR Congo",
  MWK: "Malawi",
  BRL: "Brazil",
  USD: "International",
};

export const formatLocal = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
export const money = (currency: string, n: number) =>
  currency === "USD" ? "$" + formatLocal(n) : `${CURRENCY_SYMBOLS[currency] || currency} ${formatLocal(n)}`;

export function sourceLabel(id?: OfframpSource) {
  const s = SOURCE_CONFIGS.find((c) => c.id === id);
  return s ? `${s.token} on ${s.chainLabel}` : "";
}

/* ── Amount ────────────────────────────────────────────────────────── */

const QUICK_AMOUNTS: Record<string, number[]> = {
  KES: [100, 500, 1000, 2000, 5000],
  NGN: [1000, 5000, 10000, 50000, 100000],
  UGX: [5000, 10000, 50000, 100000, 500000],
  TZS: [5000, 10000, 50000, 100000, 500000],
  CDF: [5000, 10000, 50000, 100000, 500000],
  MWK: [1000, 5000, 10000, 50000, 100000],
  BRL: [20, 50, 100, 500, 1000],
  USD: [3, 5, 10, 20, 50, 100],
};

export function AmountStep({
  currency,
  initialAmount,
  label = "Recipient gets",
  onBack,
  onContinue,
}: {
  currency: SupportedCurrency;
  initialAmount?: number;
  label?: string;
  onBack?: () => void;
  onContinue: (amount: number, feeBreakdown: FeeBreakdown | undefined, ctx: { exchangeRate: number }) => void;
}) {
  const [localAmount, setLocalAmount] = useState(initialAmount ? String(initialAmount) : "");
  const symbol = CURRENCY_SYMBOLS[currency];
  const { data: feePreview, isLoading: feeLoading } = useOfframpFeePreview(currency, currency !== "USD");
  const { data: balanceData } = useAggregateBalance({ currency });

  // Everything that can pay out directly, across tokens and networks.
  const totalBalance = useMemo(() => {
    if (!balanceData?.breakdown) return 0;
    return balanceData.breakdown
      .filter((b) => SOURCE_CONFIGS.some((c) => c.token === b.token && c.chain === b.chain))
      .reduce((a, b) => a + b.amount, 0);
  }, [balanceData?.breakdown]);
  const exchangeRate = balanceData?.exchangeRate || 1;
  const buyingRate = feePreview?.buying_rate || feePreview?.rate || (currency === "USD" ? 1 : null);

  const maxPayableLocal = useMemo(() => {
    if (!feePreview || totalBalance <= 0) return 0;
    const rate = feePreview.buying_rate || feePreview.rate;
    const feePercent = (feePreview.feeBps || 100) / 10000;
    return Math.floor((totalBalance * rate) / (1 + feePercent));
  }, [feePreview, totalBalance]);

  const feeBreakdown = useMemo(() => {
    const amount = parseFloat(localAmount);
    if (!feePreview || isNaN(amount) || amount <= 0 || currency === "USD") return null;
    return calculateOfframpFeeBreakdown(amount, feePreview);
  }, [localAmount, feePreview, currency]);

  const entered = parseFloat(localAmount);
  const hasEntered = !!localAmount && !isNaN(entered) && entered > 0;
  const needed = feeBreakdown ? feeBreakdown.usdcNeeded : currency === "USD" ? entered : 0;
  const overTotal = hasEntered && !!balanceData && needed > totalBalance + 1e-9;
  const error = overTotal ? `That's more than your balance. You can send up to ${symbol} ${maxPayableLocal.toLocaleString()}.` : null;
  const usd = (n: number) => "$" + n.toFixed(2);

  const handleNext = () => {
    const amount = parseFloat(localAmount);
    if (!amount || amount <= 0) {
      toast.error("Please enter a valid amount");
      return;
    }
    if (overTotal) {
      toast.error(`Insufficient balance. You need ${usd(needed)} but only have ${usd(totalBalance)}.`);
      return;
    }
    onContinue(amount, feeBreakdown || undefined, { exchangeRate });
  };

  return (
    <div>
      {/*
        Keypad-forward amount step (brand §5): the big tabular figure IS the
        input — it keeps its label + id so the automation and desktop typing
        still drive it, while the Keypad below writes the same state for
        touch. Over-balance turns the figure danger and the helper explains.
      */}
      <Field label={label} htmlFor="offramp-amount" error={error || undefined} hint={maxPayableLocal > 0 ? `Balance up to ${symbol} ${maxPayableLocal.toLocaleString()} · Max` : undefined}>
        <div className="relative flex items-center justify-center rounded-3xl border border-hairline bg-surface-subtle px-4 py-5">
          <span className={cn("mr-1 text-[22px] font-bold", error ? "text-danger" : "text-ink-3")} aria-hidden="true">
            {symbol}
          </span>
          <input
            id="offramp-amount"
            inputMode="decimal"
            value={localAmount}
            onChange={(e) => setLocalAmount(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))}
            onKeyDown={(e) => e.key === "Enter" && handleNext()}
            aria-invalid={!!error}
            placeholder="0"
            className={cn(
              "w-full min-w-0 bg-transparent text-center font-sans tabular-numeric outline-none placeholder:text-ink-3/50",
              error ? "text-danger" : "text-ink",
            )}
            style={{ fontSize: 44, lineHeight: "48px", fontWeight: 800, letterSpacing: "-0.03em" }}
            autoFocus
          />
          {maxPayableLocal > 0 && (
            <button
              type="button"
              onClick={() => setLocalAmount(String(maxPayableLocal))}
              className="absolute right-3 top-3 rounded-full bg-card px-2.5 py-1 text-[12px] font-bold text-accent-primary ring-1 ring-hairline hover:ring-hairline-strong cursor-pointer"
            >
              Max
            </button>
          )}
        </div>
      </Field>
      <div className="mt-3 flex flex-wrap gap-2" aria-label="Quick amounts">
        {(QUICK_AMOUNTS[currency] || QUICK_AMOUNTS.KES).slice(0, 5).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setLocalAmount(String(v))}
            className={cn(
              "h-9 rounded-full px-3.5 text-[13px] font-semibold tabular-numeric transition-colors cursor-pointer",
              localAmount === String(v) ? "bg-accent-solid text-on-accent" : "bg-surface-subtle text-ink-2 hover:text-ink"
            )}
          >
            {v.toLocaleString()}
          </button>
        ))}
      </div>
      <Keypad value={localAmount} onChange={setLocalAmount} className="mx-auto mt-4 max-w-[320px]" testId="offramp-keypad" />
      <dl className="mt-4 grid grid-cols-2 gap-3 rounded-2xl bg-surface-subtle px-4 py-3 text-[13px]">
        <div>
          <dt className="text-ink-3">Rate</dt>
          <dd className="font-semibold text-ink tabular-numeric">
            {feeLoading && currency !== "USD" ? "…" : buyingRate ? `1 USD = ${buyingRate.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${currency}` : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-ink-3">You pay</dt>
          <dd className="font-semibold text-ink tabular-numeric">{needed > 0 ? usd(needed) : "—"}</dd>
        </div>
      </dl>
      <SectionActions onBack={onBack}>
        <Button onClick={handleNext} disabled={!hasEntered || !!error} size="lg">
          Continue
        </Button>
      </SectionActions>
    </div>
  );
}

/* ── Pay from (balance-driven) ─────────────────────────────────────── */

const offrampKey = (id?: OfframpSource) => {
  const c = SOURCE_CONFIGS.find((x) => x.id === id);
  return c ? sourceKey(c.chain, c.token) : undefined;
};
const offrampId = (key: string) => {
  const [chain, token] = key.split(":");
  return SOURCE_CONFIGS.find((c) => c.chain === chain && c.token === token)?.id;
};

/*
 * There used to be a FirstSendCheck here refusing any first payout from a
 * network under $3, because the first user-op on a chain also deploys the
 * account and the user was paying that gas. Rift sponsors the deploy now
 * (smart-wallet prepareOperation puts it in `mode: "sponsored"`), so the
 * minimum has nothing left to protect -- and it was actively harmful: it was
 * the upper jaw of a vice: a balance a little over $3 had no withdrawal at
 * all, because every amount either fell under this floor or left too little
 * behind to pay the deployment gas.
 * Affordability is now decided by the real gas quote in `balanceInsufficient`
 * rather than by a flat threshold that guessed.
 */

export function OfframpSourceStep({
  currency,
  amount,
  feeBreakdown,
  value,
  onSelect,
  onBack,
  onContinue,
}: {
  currency: SupportedCurrency;
  amount: number;
  feeBreakdown?: FeeBreakdown;
  value?: OfframpSource;
  onSelect: (id: OfframpSource) => void;
  onBack?: () => void;
  onContinue: () => void;
}) {
  const { sources, isLoading, refetch } = useSources(currency);
  const symbol = CURRENCY_SYMBOLS[currency];
  const needed = feeBreakdown?.usdcNeeded ?? (currency === "USD" ? amount : 0);
  const usdAmount = feeBreakdown?.usdcAmount ?? (currency === "USD" ? amount : 0);
  const selected = sources.find((s) => s.key === offrampKey(value));
  const canPayOut = (s: SourceOption) => !!offrampId(s.key);
  const usd = (n: number) => "$" + n.toFixed(2);

  const handleNext = () => {
    const cfg = SOURCE_CONFIGS.find((c) => c.id === value);
    if (!cfg || !selected) {
      toast.error("Choose a balance to pay from");
      return;
    }
    if (selected.balance < needed) {
      toast.error(`Insufficient balance on ${cfg.chainLabel}. You need ${usd(needed)} but only have ${usd(selected.balance)}.`);
      return;
    }
    onContinue();
  };

  return (
    <div>
      <SmartSourcePicker
        needed={needed}
        neededLabel={usd(needed)}
        value={offrampKey(value)}
        onChange={(key) => {
          const id = offrampId(key);
          if (id) onSelect(id);
        }}
        allowed={canPayOut}
        sources={sources}
        isLoading={isLoading}
        onRefresh={() => refetch()}
      />
      <SectionActions onBack={onBack}>
        <Button size="lg" onClick={handleNext} disabled={!selected || selected.balance < needed}>
          Continue to review
        </Button>
      </SectionActions>
    </div>
  );
}

/* ── Quote (review) ────────────────────────────────────────────────── */

export function useOfframpQuote({
  currency,
  sourceId,
  amount,
  feeBreakdownIn,
}: {
  currency: SupportedCurrency;
  sourceId?: OfframpSource;
  amount?: number;
  feeBreakdownIn?: FeeBreakdown;
}) {
  const sourceConfig = SOURCE_CONFIGS.find((s) => s.id === sourceId);
  const { data: balanceData, isLoading: balanceLoading } = useAggregateBalance({ currency });
  const { data: feePreview, isLoading: feeLoading } = useOfframpFeePreview(currency);

  const feeBreakdown = useMemo(() => {
    if (feeBreakdownIn) return feeBreakdownIn;
    const a = amount || 0;
    if (!feePreview || a <= 0) return null;
    return calculateOfframpFeeBreakdown(a, feePreview);
  }, [feeBreakdownIn, amount, feePreview]);

  const fallbackFeeBreakdown = useMemo(() => {
    if (feeBreakdown) return null;
    if (!balanceData?.exchangeRate || !amount) return null;
    const feePercentage = 1;
    const feeLocal = Math.ceil(amount * (feePercentage / 100));
    const totalLocalDeducted = amount + feeLocal;
    const usdcAmount = Math.ceil((amount / balanceData.exchangeRate) * 1e6) / 1e6;
    const usdcNeeded = Math.ceil((totalLocalDeducted / balanceData.exchangeRate) * 1e6) / 1e6;
    return { localAmount: amount, feeLocal, totalLocalDeducted, usdcAmount, usdcNeeded, exchangeRate: balanceData.exchangeRate, feePercentage, feeBps: 100 };
  }, [feeBreakdown, balanceData?.exchangeRate, amount]);

  const display = feeBreakdown || fallbackFeeBreakdown;
  const exchangeRate = display?.exchangeRate ?? balanceData?.exchangeRate ?? 0;

  const sourceBalance = useMemo(() => {
    if (!balanceData?.breakdown || !sourceConfig) return 0;
    return balanceData.breakdown.find((b) => b.token === sourceConfig.token && b.chain === sourceConfig.chain)?.amount ?? 0;
  }, [balanceData?.breakdown, sourceConfig]);

  // Paymaster gas, paid in the same token, on top of the post-fee spend.
  const { data: user } = useUser();
  const onchainSpend = display?.usdcNeeded ?? display?.usdcAmount ?? 0;
  const gasFeeArgs =
    onchainSpend > 0 && user?.address && sourceConfig
      ? { recipient: user.address, amount: onchainSpend, chain: sourceConfig.sdkChain as string, token: sourceConfig.token as string }
      : null;
  const gasFeeQuery = useTransactionFee(gasFeeArgs, true);
  // A failed estimate used to fall straight through to 0, which silently took
  // gas out of `totalUsdcRequired` and let the balance check pass. The send
  // then died on the same unreachable node with viem's bare "HTTP request
  // failed", so the one person who could not cover gas was the one told
  // nothing. Unknown is not zero: say so and let the caller block.
  // `null` while the estimate is out or failed: affordability() keeps that
  // distinct from a zero fee, which is the bug this replaced.
  const gasOrNull = gasFeeQuery.data ? parseFloat(gasFeeQuery.data.gasFeeInToken) : null;
  const verdict = affordability({ balance: sourceBalance, spend: onchainSpend, gas: gasOrNull });
  const gasUnknown = !!gasFeeArgs && !!display && verdict === "unknown";
  const gasFeeInToken = gasOrNull ?? 0;
  const paymasterFeeInToken = gasFeeQuery.data?.paymasterFeeInToken ? parseFloat(gasFeeQuery.data.paymasterFeeInToken) : gasFeeInToken;
  const totalUsdcRequired = totalRequired(onchainSpend, gasOrNull) ?? onchainSpend;
  const balanceInsufficient = !!display && verdict === "short";
  const networkFeeInLocal = exchangeRate > 0 ? paymasterFeeInToken * exchangeRate : 0;

  const SERVICE_FEE_RATE = 0.003; // 0.3%
  const serviceFeeLocal = display ? display.localAmount * SERVICE_FEE_RATE : 0;
  const displayedTotal = display ? display.localAmount + serviceFeeLocal + networkFeeInLocal : 0;

  return {
    sourceConfig,
    sourceBalance,
    display,
    exchangeRate,
    serviceFeeLocal,
    networkFeeInLocal,
    displayedTotal,
    isGasDegraded: gasFeeQuery.data?.degraded === true,
    gasUnknown,
    balanceInsufficient,
    isLoading: balanceLoading || feeLoading,
  };
}

export type OfframpQuote = ReturnType<typeof useOfframpQuote>;

export function QuoteRows({ quote, currency, receiveLabel, extra, footer }: { quote: OfframpQuote; currency: string; receiveLabel: string; extra?: ReactNode; footer?: ReactNode }) {
  const { display } = quote;
  if (!display) {
    return (
      <div className="space-y-2 py-2" role="status" aria-label="Calculating fees">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }
  return (
    <Rows>
      {extra}
      <Row label={receiveLabel}>{money(currency, display.localAmount)}</Row>
      {currency !== "USD" && quote.exchangeRate > 0 && <Row label="Rate">1 USD = {formatLocal(quote.exchangeRate)} {currency}</Row>}
      <Row label="Service fee (0.3%)">{money(currency, quote.serviceFeeLocal)}</Row>
      {/* Network fee is always shown — even at 0 — so the total is never a surprise. */}
      <Row label={quote.isGasDegraded ? "Network fee (estimated)" : "Network fee"}>
        {quote.networkFeeInLocal > 0 ? `${quote.isGasDegraded ? "~ " : ""}${money(currency, quote.networkFeeInLocal)}` : money(currency, 0)}
      </Row>
      <Row label="Total deducted" strong>
        {money(currency, quote.displayedTotal)}
      </Row>
      {quote.sourceConfig && (
        <Row label="Paid from">
          {quote.sourceConfig.token} on {quote.sourceConfig.chainLabel}
        </Row>
      )}
      {footer}
    </Rows>
  );
}

/* ── Success takeover (brand §6) — exported, shared pattern ─────────── */

/** Decorative burst / sparkles scattered across the lime takeover. Original
 *  SVG doodles only (never emoji); static under prefers-reduced-motion. */
const CELEBRATION: { kind: "sparkle" | "star" | "burst"; color: "violet" | "cream" | "midnight"; top: string; left: string; size: number; rotate: number }[] = [
  { kind: "burst", color: "midnight", top: "7%", left: "14%", size: 30, rotate: 0 },
  { kind: "star", color: "violet", top: "15%", left: "80%", size: 26, rotate: -12 },
  { kind: "sparkle", color: "cream", top: "33%", left: "9%", size: 22, rotate: 0 },
  { kind: "sparkle", color: "midnight", top: "58%", left: "87%", size: 20, rotate: 0 },
  { kind: "star", color: "cream", top: "74%", left: "13%", size: 24, rotate: 10 },
];

export interface SuccessAction {
  label: ReactNode;
  onClick: () => void;
  testId?: string;
}

/**
 * Full-bleed lime success takeover (brand §6), rendered in a portal over the
 * whole shell: a mascot in the success pose, the poster headline in midnight
 * ("Sent."), the amount + recipient summary, the finished receipt, and the
 * flow's own done/again actions. Every money flow — send to a handle, wallet
 * send, payout, withdraw, add-funds — shows the same celebration so success
 * reads the same everywhere.
 *
 * Presentation ONLY: it shows a result that already happened. It never
 * submits, finalizes or retries anything — the flow owns that and is already
 * done by the time this mounts. The `receipt` node is always rendered (not
 * hidden behind a reveal) so receipts and save-beneficiary offers are
 * immediately present.
 */
export function SuccessTakeover({
  title = "Sent.",
  amount,
  detail,
  receipt,
  primary,
  secondary,
  note,
  testId = "success-takeover",
}: {
  /** Poster headline, midnight on lime. Defaults to "Sent." */
  title?: string;
  /** Big amount line under the headline. */
  amount?: ReactNode;
  /** One short line under the amount, e.g. "to @cynthia". */
  detail?: ReactNode;
  /** The finished receipt (ReceiptCard + any save-beneficiary offer). Always rendered. */
  receipt?: ReactNode;
  /** Main action, e.g. Send again / New payout. */
  primary?: SuccessAction;
  /** Secondary action, e.g. View activity. */
  secondary?: SuccessAction;
  /** Optional one-liner under the receipt (arrival note, etc.). */
  note?: ReactNode;
  testId?: string;
}) {
  const reduced = usePrefersReducedMotion();
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      data-testid={testId}
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[90] overflow-y-auto"
      style={{ background: "var(--color-lime)", color: "var(--color-midnight)" }}
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        {CELEBRATION.map((c, i) => (
          <span
            key={i}
            className={cn("absolute", !reduced && "animate-in fade-in zoom-in duration-500")}
            style={{ top: c.top, left: c.left, transform: `rotate(${c.rotate}deg)` }}
          >
            <Doodle kind={c.kind} color={c.color} size={c.size} />
          </span>
        ))}
      </div>

      <div className="relative mx-auto flex min-h-full w-full max-w-[560px] flex-col items-center px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(3rem,env(safe-area-inset-top))]">
        <div
          aria-hidden="true"
          className="flex h-[88px] w-[88px] items-center justify-center rounded-full"
          style={{ background: "var(--color-midnight)" }}
        >
          <Check className="h-11 w-11" strokeWidth={2.5} style={{ color: "var(--color-lime)" }} />
        </div>
        <MicroLabel className="mt-5" style={{ color: "var(--color-midnight)", opacity: 0.55 }}>
          DONE
        </MicroLabel>
        <PosterTitle size="display-xl" className="mt-2 text-center" style={{ color: "var(--color-midnight)" }}>
          {title}
        </PosterTitle>
        {amount != null && (
          <p className="mt-4 text-center tabular-numeric" style={{ ...TYPE["display-m"], color: "var(--color-midnight)" }}>
            {amount}
          </p>
        )}
        {detail != null && (
          <p className="mt-1 text-center text-[15px] font-semibold" style={{ color: "var(--color-midnight)", opacity: 0.72 }}>
            {detail}
          </p>
        )}

        {receipt && <div className="mt-7 w-full">{receipt}</div>}
        {note != null && (
          <p className="mt-3 text-center text-[12.5px]" style={{ color: "var(--color-midnight)", opacity: 0.6 }}>
            {note}
          </p>
        )}

        {(primary || secondary) && (
          <div className="mt-6 flex w-full flex-col gap-2 sm:flex-row-reverse">
            {primary && (
              <button
                type="button"
                onClick={primary.onClick}
                data-testid={primary.testId}
                className="inline-flex h-14 flex-1 items-center justify-center rounded-pill border-2 border-midnight text-[16px] font-bold shadow-hard transition-transform active:translate-x-[2px] active:translate-y-[2px] active:shadow-none cursor-pointer"
                style={{ background: "var(--color-midnight)", color: "var(--color-cream)" }}
              >
                {primary.label}
              </button>
            )}
            {secondary && (
              <button
                type="button"
                onClick={secondary.onClick}
                data-testid={secondary.testId}
                className="inline-flex h-14 flex-1 items-center justify-center rounded-pill border-2 border-midnight text-[16px] font-bold transition-transform active:translate-x-[2px] active:translate-y-[2px] cursor-pointer"
                style={{ background: "transparent", color: "var(--color-midnight)" }}
              >
                {secondary.label}
              </button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
