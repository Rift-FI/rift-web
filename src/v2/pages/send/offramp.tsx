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
import { Button, EmptyState, Field, INPUT_CLASS, Row, Rows, Skeleton, ZERO_DECIMAL_CURRENCIES } from "@/v2/ui";
import { usePayoutCountry } from "@/v2/lib/countries";
import { acceptedAssetsText, assetAllowed, limitError, mergeLimits, type PayoutLimits } from "@/lib/payoutRules";
import type { OfframpInitResponse } from "@/lib/v3Offramp";
import { OptionTile, SectionActions } from "@/v2/ui/flow";
import { Keypad, MicroLabel, TYPE } from "@/v2/ui/brand";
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
  GHS: "GH₵",
  RWF: "FRw",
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
  GHS: "Ghana",
  RWF: "Rwanda",
  USD: "International",
};

export const formatLocal = (n: number, currency?: string) =>
  n.toLocaleString(undefined, { maximumFractionDigits: currency && ZERO_DECIMAL_CURRENCIES.has(currency) ? 0 : 2 });
export const money = (currency: string, n: number) =>
  currency === "USD" ? "$" + formatLocal(n) : `${CURRENCY_SYMBOLS[currency] || currency} ${formatLocal(n, currency)}`;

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
  GHS: [20, 50, 100, 500, 1000],
  RWF: [2000, 5000, 10000, 20000, 50000],
  USD: [3, 5, 10, 20, 50, 100],
};

export function AmountStep({
  currency,
  initialAmount,
  label = "Recipient gets",
  serverLimits,
  onBack,
  onContinue,
}: {
  currency: SupportedCurrency;
  initialAmount?: number;
  label?: string;
  /** Limits the backend reported on a refused quote (min / max right now). */
  serverLimits?: PayoutLimits;
  onBack?: () => void;
  onContinue: (amount: number, feeBreakdown: FeeBreakdown | undefined, ctx: { exchangeRate: number }) => void;
}) {
  const [localAmount, setLocalAmount] = useState(initialAmount ? String(initialAmount) : "");
  const symbol = CURRENCY_SYMBOLS[currency];
  const { data: feePreview, isLoading: feeLoading } = useOfframpFeePreview(currency, currency !== "USD");
  const { data: balanceData } = useAggregateBalance({ currency });
  const country = usePayoutCountry(currency);
  const countryName = country?.name ?? COUNTRY_NAMES[currency] ?? currency;
  const limits = useMemo(() => mergeLimits(country?.limits, serverLimits), [country?.limits, serverLimits]);

  // Everything that can pay out directly, across tokens and networks — and,
  // where the country publishes them, only the assets it accepts right now.
  const totalBalance = useMemo(() => {
    if (!balanceData?.breakdown) return 0;
    return balanceData.breakdown
      .filter((b) => SOURCE_CONFIGS.some((c) => c.token === b.token && c.chain === b.chain))
      .filter((b) => assetAllowed(country?.offrampAssets, b.token, b.chain))
      .reduce((a, b) => a + b.amount, 0);
  }, [balanceData?.breakdown, country?.offrampAssets]);
  const exchangeRate = balanceData?.exchangeRate || 1;
  const buyingRate = feePreview?.buying_rate || feePreview?.rate || (currency === "USD" ? 1 : null);

  const maxPayableLocal = useMemo(() => {
    if (!feePreview || totalBalance <= 0) return 0;
    const rate = feePreview.buying_rate || feePreview.rate;
    const feePercent = (feePreview.feeBps || 100) / 10000;
    const byBalance = Math.floor((totalBalance * rate) / (1 + feePercent));
    return limits.max ? Math.min(byBalance, Math.floor(limits.max)) : byBalance;
  }, [feePreview, totalBalance, limits.max]);

  const feeBreakdown = useMemo(() => {
    const amount = parseFloat(localAmount);
    if (!feePreview || isNaN(amount) || amount <= 0 || currency === "USD") return null;
    return calculateOfframpFeeBreakdown(amount, feePreview);
  }, [localAmount, feePreview, currency]);

  const entered = parseFloat(localAmount);
  const hasEntered = !!localAmount && !isNaN(entered) && entered > 0;
  const needed = feeBreakdown ? feeBreakdown.usdcNeeded : currency === "USD" ? entered : 0;
  const overTotal = hasEntered && !!balanceData && needed > totalBalance + 1e-9;
  const outOfLimits = hasEntered && currency !== "USD" ? limitError(entered, limits, countryName, (n) => money(currency, n)) : null;
  const acceptedNote = acceptedAssetsText(country?.offrampAssets, countryName);
  const overMessage = acceptedNote
    ? maxPayableLocal > 0
      ? `${acceptedNote}. You can send up to ${symbol} ${maxPayableLocal.toLocaleString()} from those.`
      : `${acceptedNote}. You have none of those right now.`
    : `That's more than your balance. You can send up to ${symbol} ${maxPayableLocal.toLocaleString()}.`;
  const error = outOfLimits ?? (overTotal ? overMessage : null);
  const usd = (n: number) => "$" + n.toFixed(2);

  const handleNext = () => {
    const amount = parseFloat(localAmount);
    if (!amount || amount <= 0) {
      toast.error("Please enter a valid amount");
      return;
    }
    if (outOfLimits) return;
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
            onChange={(e) =>
              setLocalAmount(
                ZERO_DECIMAL_CURRENCIES.has(currency) ? e.target.value.replace(/[^0-9]/g, "") : e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1")
              )
            }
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
  const country = usePayoutCountry(currency);
  const acceptedNote = acceptedAssetsText(country?.offrampAssets, country?.name ?? COUNTRY_NAMES[currency] ?? currency);
  const needed = feeBreakdown?.usdcNeeded ?? (currency === "USD" ? amount : 0);
  const usdAmount = feeBreakdown?.usdcAmount ?? (currency === "USD" ? amount : 0);
  const selected = sources.find((s) => s.key === offrampKey(value));
  // A payout source must be one the offramp can pull from AND, where the
  // country publishes `offrampAssets`, one its provider accepts right now.
  const canPayOut = (s: SourceOption) => !!offrampId(s.key) && assetAllowed(country?.offrampAssets, s.token, s.chain);
  const usd = (n: number) => "$" + n.toFixed(2);

  const handleNext = () => {
    const cfg = SOURCE_CONFIGS.find((c) => c.id === value);
    if (!cfg || !selected || !canPayOut(selected)) {
      toast.error(acceptedNote ? `${acceptedNote}.` : "Choose a balance to pay from");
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
        allowedNote={acceptedNote ?? undefined}
        sources={sources}
        isLoading={isLoading}
        onRefresh={() => refetch()}
      />
      <SectionActions onBack={onBack}>
        <Button size="lg" onClick={handleNext} disabled={!selected || !canPayOut(selected) || selected.balance < needed}>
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
  backend,
}: {
  currency: SupportedCurrency;
  sourceId?: OfframpSource;
  amount?: number;
  feeBreakdownIn?: FeeBreakdown;
  /** The init response for this review: once present, every number shown comes from it. */
  backend?: OfframpInitResponse | null;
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

  // Token amount to ask init for when the fee preview is unavailable: the
  // plain conversion. Its fee is never shown — the review waits for init.
  const fallbackFeeBreakdown = useMemo(() => {
    if (feeBreakdown) return null;
    if (!balanceData?.exchangeRate || !amount) return null;
    const usdcAmount = Math.ceil((amount / balanceData.exchangeRate) * 1e6) / 1e6;
    return { localAmount: amount, feeLocal: 0, totalLocalDeducted: amount, usdcAmount, usdcNeeded: usdcAmount, exchangeRate: balanceData.exchangeRate, feePercentage: 0, feeBps: 0 };
  }, [feeBreakdown, balanceData?.exchangeRate, amount]);

  /** Client-side estimate: only what is sent to init, never what is approved. */
  const estimate = feeBreakdown || fallbackFeeBreakdown;
  const display = useMemo(() => (backend ? backendBreakdown(backend, estimate) : estimate), [backend, estimate]);
  const exchangeRate = display?.exchangeRate ?? balanceData?.exchangeRate ?? 0;

  const sourceBalance = useMemo(() => {
    if (!balanceData?.breakdown || !sourceConfig) return 0;
    return balanceData.breakdown.find((b) => b.token === sourceConfig.token && b.chain === sourceConfig.chain)?.amount ?? 0;
  }, [balanceData?.breakdown, sourceConfig]);

  // Paymaster gas, paid in the same token, on top of the post-fee spend.
  // The spend is the backend's transferAmount once init has answered.
  const { data: user } = useUser();
  const onchainSpend = backend && backend.transferAmount > 0 ? backend.transferAmount : display?.usdcNeeded ?? display?.usdcAmount ?? 0;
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

  // Fee and total are the backend's (init) numbers; until init answers there
  // are none to show, so they stay null rather than a guessed percentage.
  const serviceFeeLocal = backend ? backend.feeFiat : null;
  const displayedTotal = backend ? backend.totalDeductedFiat + networkFeeInLocal : null;

  return {
    sourceConfig,
    sourceBalance,
    estimate,
    display,
    backend: backend ?? null,
    exchangeRate,
    serviceFeeLocal,
    networkFeeInLocal,
    displayedTotal,
    totalUsdcRequired,
    isGasDegraded: gasFeeQuery.data?.degraded === true,
    gasUnknown,
    balanceInsufficient,
    isLoading: balanceLoading || feeLoading,
  };
}

/** The init response as a FeeBreakdown, so every reader sees the backend's numbers. */
export function backendBreakdown(init: OfframpInitResponse, estimate?: FeeBreakdown | null): FeeBreakdown {
  return {
    localAmount: init.fiatAmount,
    feeLocal: init.feeFiat,
    totalLocalDeducted: init.totalDeductedFiat,
    usdcAmount: estimate?.usdcAmount ?? init.transferAmount,
    usdcNeeded: init.transferAmount,
    exchangeRate: init.exchangeRate,
    feePercentage: init.feePercentage,
    feeBps: Math.round(init.feePercentage * 100),
  };
}

/** "Fee (1.55%)" when the backend sent a percentage, else "Fee". */
export function feeLabel(feePercentage?: number) {
  return typeof feePercentage === "number" && Number.isFinite(feePercentage) && feePercentage > 0
    ? `Fee (${Number(feePercentage.toFixed(2))}%)`
    : "Fee";
}

export type OfframpQuote = ReturnType<typeof useOfframpQuote>;

export function QuoteRows({ quote, currency, receiveLabel, extra, footer }: { quote: OfframpQuote; currency: string; receiveLabel: string; extra?: ReactNode; footer?: ReactNode }) {
  const { display, backend } = quote;
  if (!display) {
    return (
      <div className="space-y-2 py-2" role="status" aria-label="Calculating fees">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }
  const pending = <Skeleton className="ml-auto h-4 w-20" />;
  return (
    <Rows>
      {extra}
      <Row label={receiveLabel}>{money(currency, display.localAmount)}</Row>
      {currency !== "USD" && quote.exchangeRate > 0 && <Row label="Rate">1 USD = {formatLocal(quote.exchangeRate)} {currency}</Row>}
      <Row label={feeLabel(backend?.feePercentage)}>{backend && quote.serviceFeeLocal != null ? <span data-testid="quote-fee">{money(currency, quote.serviceFeeLocal)}</span> : pending}</Row>
      {/* Network fee is always shown — even at 0 — so the total is never a surprise. */}
      <Row label={quote.isGasDegraded ? "Network fee (estimated)" : "Network fee"}>
        {quote.networkFeeInLocal > 0 ? `${quote.isGasDegraded ? "~ " : ""}${money(currency, quote.networkFeeInLocal)}` : money(currency, 0)}
      </Row>
      <Row label="Total deducted" strong>
        {quote.displayedTotal != null ? <span data-testid="quote-total">{money(currency, quote.displayedTotal)}</span> : pending}
      </Row>
      {quote.sourceConfig && (
        <Row label="Paid from">
          {quote.sourceConfig.token} on {quote.sourceConfig.chainLabel}
          {backend && backend.transferAmount > 0 && (
            <span className="block text-[12.5px] text-ink-3 tabular-numeric">
              {Number(backend.transferAmount.toFixed(6))} {quote.sourceConfig.token}
            </span>
          )}
        </Row>
      )}
      {footer}
    </Rows>
  );
}

/**
 * What the review shows while init runs or after it refused: a status line,
 * or the backend's own message with the one action that fixes it.
 */
export function InitStatus({
  status,
  problem,
  refreshed,
  onRetry,
  onChangeAmount,
}: {
  status: "idle" | "loading" | "ready" | "error";
  problem?: { kind: string; message: string };
  refreshed?: boolean;
  onRetry: () => void;
  onChangeAmount: () => void;
}) {
  if (status === "loading") {
    return (
      <p role="status" className="mt-3 flex items-center gap-2 text-[13px] text-ink-3" data-testid="quote-loading">
        Getting your quote…
      </p>
    );
  }
  if (status === "error" && problem) {
    const aboutAmount = problem.kind === "below_min" || problem.kind === "unavailable";
    return (
      <div role="alert" className="mt-3 rounded-2xl bg-tint-danger px-4 py-3" data-testid="quote-error">
        <p className="text-[13.5px] font-medium text-ink">{problem.message}</p>
        <Button className="mt-2.5" size="sm" variant="secondary" onClick={aboutAmount ? onChangeAmount : onRetry}>
          {aboutAmount ? "Change amount" : "Try again"}
        </Button>
      </div>
    );
  }
  if (status === "ready" && refreshed) {
    return (
      <p role="status" className="mt-3 rounded-2xl bg-tint-pending px-3 py-2 text-[12.5px] font-medium text-ink" data-testid="quote-refreshed">
        Your last quote expired, so here's a new one. Check it and approve again.
      </p>
    );
  }
  return null;
}

/* ── Success (brand v3) — exported, shared pattern ─────────────────── */

export interface SuccessAction {
  label: ReactNode;
  onClick: () => void;
  testId?: string;
}

/**
 * The calm success moment every money flow shares — send to a handle, wallet
 * send, payout — rendered IN PLACE (inside the Send sheet, like mobile's
 * SendSuccess): a success-tint well with a check, a plain title, the amount and
 * recipient, the finished receipt, and the flow's own done/again actions. No
 * lime takeover, doodles or poster headline (mobile v3).
 *
 * Presentation ONLY: it shows a result that already happened. It never
 * submits, finalizes or retries anything — the flow owns that and is already
 * done by the time this mounts. The `receipt` node is always rendered (not
 * hidden behind a reveal) so receipts and save-beneficiary offers are
 * immediately present.
 */
export function SuccessTakeover({
  title = "Sent",
  amount,
  detail,
  receipt,
  primary,
  secondary,
  note,
  testId = "success-takeover",
}: {
  /** Plain headline. Defaults to "Sent". */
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
  // Old callers pass the poster form ("Sent.", "Done."): show it plainly.
  const heading = title.replace(/\.$/, "");
  return (
    <div data-testid={testId} role="status" aria-live="polite" className="mx-auto w-full max-w-[520px]">
      <section className="flex flex-col items-center pb-2 pt-2 text-center">
        <div aria-hidden="true" className="flex h-[72px] w-[72px] items-center justify-center rounded-2xl bg-success/12 text-success">
          <Check className="h-[30px] w-[30px]" strokeWidth={2.5} />
        </div>
        <h2 className="mt-4 font-sans text-[20px] font-bold leading-[26px] tracking-[-0.01em] text-ink">{heading}</h2>
        {amount != null && (
          <p className="mt-2 text-center font-extrabold text-ink tabular-numeric" style={{ ...TYPE["display-m"] }}>
            {amount}
          </p>
        )}
        {detail != null && <p className="mt-1 break-words text-center text-[14px] font-semibold text-ink-2">{detail}</p>}
      </section>

      {receipt && <div className="mt-5 w-full">{receipt}</div>}
      {note != null && <p className="mt-3 text-center text-[12.5px] text-ink-3">{note}</p>}

      {(primary || secondary) && (
        <div className="mt-5 flex w-full flex-col gap-2 sm:flex-row-reverse">
          {primary && (
            <Button size="lg" block onClick={primary.onClick} data-testid={primary.testId}>
              {primary.label}
            </Button>
          )}
          {secondary && (
            <Button size="lg" block variant="secondary" onClick={secondary.onClick} data-testid={secondary.testId}>
              {secondary.label}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
