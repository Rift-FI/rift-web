import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { AlertTriangle, Check, Fingerprint, Loader2, Pencil, Plus } from "lucide-react";
import { WithdrawProvider, useWithdraw, type WithdrawStep } from "./context";
import useUser from "@/hooks/data/use-user";
import useUpdateUser from "@/hooks/data/use-update-user";
import { useOfframpInit } from "@/v2/lib/offramp-init";
import type { OfframpInitParams } from "@/lib/v3Offramp";
import type { PayoutLimits } from "@/lib/payoutRules";
import type { SupportedCurrency } from "@/hooks/data/use-base-usdc-balance";
import useAnalytics from "@/hooks/use-analytics";
import { checkAndSetTransactionLock } from "@/utils/transaction-lock";
import { markAccountDeployed } from "@/hooks/wallet/use-account-deployed";
import { addPendingWithdrawal } from "@/lib/pending-withdrawal";
import { useOfframpStatus } from "@/v2/lib/offramp-status";
import PaymentAccountSetup from "@/components/ui/payment-account-setup";
import { Button, EmptyState, Row, Skeleton } from "@/v2/ui";
import { FlowSection, SectionActions, type SectionState } from "@/v2/ui/flow";
import { ReceiptCard } from "@/v2/ui/receipt";
import { AmountStep, InitStatus, OfframpSourceStep, QuoteRows, money, sourceLabel, useOfframpQuote } from "@/v2/pages/send/offramp";
import { MicroLabel } from "@/v2/ui/brand";
import { SheetModal, useCloseSheet } from "@/v2/ui/sheet-modal";

type SectionKey = "account" | "source" | "amount" | "review";
const SECTION_OF: Record<WithdrawStep, SectionKey> = { source: "source", amount: "amount", confirmation: "review", success: "review" };
const ORDER: SectionKey[] = ["account", "amount", "source", "review"];

function describeAccount(raw?: string) {
  if (!raw) return null;
  try {
    const a = JSON.parse(raw);
    const digits = String(a.accountNumber || a.accountIdentifier || "").replace(/\s/g, "");
    const last4 = digits.slice(-4);
    return {
      currency: (a.currency || "KES") as SupportedCurrency,
      label: `${a.institution}${a.type ? ` (${a.type})` : ""}: ${a.accountIdentifier}${a.accountNumber ? ` – ${a.accountNumber}` : ""}${a.accountName ? ` – ${a.accountName}` : ""}`,
      // Masked, for display on the review/success surfaces (never the account
      // summary, which keeps the full identifier).
      masked: `${a.institution || "Account"}${last4 ? ` •••• ${last4}` : ""}`,
      name: a.accountName ? String(a.accountName) : "",
    };
  } catch {
    return { currency: "KES" as SupportedCurrency, label: "Account configured", masked: "Account configured", name: "" };
  }
}

/** Compact "TO · account" chip above the amount (mobile DestChip); opens the saved-account editor. */
function DestChip({ label, onEdit }: { label: string; onEdit: () => void }) {
  return (
    <button
      type="button"
      onClick={onEdit}
      data-testid="withdraw-account-chip"
      aria-label={`To ${label}. Change account`}
      className="mb-4 inline-flex max-w-full items-center gap-2 rounded-full border border-hairline bg-surface-subtle py-1.5 pl-3 pr-2.5 transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid cursor-pointer"
    >
      <span className="font-mono text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink-3">To</span>
      <span className="min-w-0 truncate text-[13.5px] font-semibold text-ink">{label}</span>
      <Pencil className="h-3.5 w-3.5 flex-shrink-0 text-ink-3" aria-hidden="true" />
    </button>
  );
}

interface WithdrawReceipt {
  orderId?: string;
  amount: number;
  currency: string;
  account: string;
  reference?: string;
  status: string;
  at: Date;
  totalDeducted: number;
  fee: number;
  source: string;
}

/**
 * Withdraw to the saved payout account as one sectioned form:
 * Payout account → Pay from → Amount → Review → passkey → receipt.
 * Same createWithdrawalOrder call (offramp init → passkey → finalize).
 */
function WithdrawFlow() {
  const navigate = useNavigate();
  const { withdrawData, updateWithdrawData, currentStep, setCurrentStep, resetWithdraw } = useWithdraw();
  const { data: user, isLoading: userLoading } = useUser();
  const updateUser = useUpdateUser();
  const { logEvent, updatePersonProperties } = useAnalytics();
  const [setupOpen, setSetupOpen] = useState(false);
  const [receipt, setReceipt] = useState<WithdrawReceipt | null>(null);
  const [serverLimits, setServerLimits] = useState<PayoutLimits | undefined>(undefined);
  const live = useOfframpStatus(receipt?.orderId, receipt?.status);

  const paymentAccount: string | undefined = user?.paymentAccount || user?.payment_account;
  const account = describeAccount(paymentAccount);
  const currency = (withdrawData.currency as SupportedCurrency) || account?.currency || "KES";

  const buildInitParams = (): OfframpInitParams | null => {
    const sourceConfig = quote.sourceConfig;
    const localAmount = withdrawData.amount;
    if (!localAmount || !sourceConfig || !paymentAccount) return null;
    // The estimate, never the backend's answer: init is asked once per visit.
    const est = quote.estimate;
    const rate = est?.exchangeRate || null;
    const usdAmountToSend = est?.usdcAmount || (rate ? Math.round((localAmount / rate) * 1e6) / 1e6 : 0);
    if (!usdAmountToSend) return null;
    return { token: sourceConfig.token, amount: usdAmountToSend, localAmount, currency, chain: sourceConfig.sdkChain, recipient: paymentAccount };
  };
  const initQuote = useOfframpInit(buildInitParams, !!account && currentStep === "confirmation");
  const quote = useOfframpQuote({
    currency,
    sourceId: withdrawData.selectedSource,
    amount: withdrawData.amount,
    feeBreakdownIn: withdrawData.feeBreakdown,
    backend: initQuote.init,
  });

  const active: SectionKey = !account ? "account" : SECTION_OF[currentStep] ?? "source";
  const stateOf = (k: SectionKey): SectionState => {
    const i = ORDER.indexOf(k);
    const a = ORDER.indexOf(active);
    return i < a ? "done" : i === a ? "active" : "upcoming";
  };

  const executeWithdrawal = async () => {
    const sourceConfig = quote.sourceConfig;
    const init = initQuote.init;
    if (!withdrawData.amount || !sourceConfig) {
      toast.error("Missing withdrawal information");
      return;
    }
    if (!paymentAccount) {
      toast.error("No withdrawal account configured");
      return;
    }
    if (!init || quote.displayedTotal == null || quote.serviceFeeLocal == null) return;
    const lockError = checkAndSetTransactionLock("withdraw", init.transferAmount, paymentAccount, currency);
    if (lockError) {
      toast.error(lockError);
      return;
    }
    // What the user approved, captured before the passkey prompt.
    const approved = { fiat: init.fiatAmount, fee: quote.serviceFeeLocal + quote.networkFeeInLocal, total: quote.displayedTotal };
    try {
      const response = await initQuote.approve();
      if (!response) return; // the quote expired; a fresh one is on screen to approve
      logEvent("WITHDRAW_COMPLETED", {
        amount_usd: init.transferAmount,
        amount_local: approved.fiat,
        currency,
        exchange_rate: init.exchangeRate,
        fee_local: init.feeFiat,
        fee_percentage: init.feePercentage,
        source: withdrawData.selectedSource,
        chain: sourceConfig.sdkChain,
        token: sourceConfig.token,
      });
      updatePersonProperties({ has_withdrawn: true });
      markAccountDeployed(sourceConfig.chain);
      addPendingWithdrawal({ amount: approved.fiat, currency, transactionCode: response.transactionCode });
      setReceipt({
        amount: approved.fiat,
        currency,
        account: account?.label || "",
        reference: response.transactionCode,
        orderId: response.orderId,
        status: response.status || "PENDING",
        at: new Date(),
        totalDeducted: approved.total,
        fee: approved.fee,
        source: sourceLabel(withdrawData.selectedSource),
      });
      setCurrentStep("success");
    } catch (error: any) {
      logEvent("WITHDRAW_FAILED", {
        amount_usd: init.transferAmount,
        amount_local: approved.fiat,
        currency,
        error: error.message || "Unknown error",
        source: withdrawData.selectedSource,
      });
      toast.error(error.message || "Failed to create withdrawal order. Please try again.");
    }
  };

  if (receipt) {
    const settled = live.status === "completed";
    return (
      <div className="mx-auto w-full max-w-[520px]" data-testid="withdraw-success">
        {/* Calm success moment (brand v3): a success-tint well + check, the
            amount and account below — mirrors the mobile SendSuccess badge. */}
        <section className="mb-4 flex flex-col items-center py-4 text-center">
          <div className="flex h-[72px] w-[72px] items-center justify-center rounded-2xl bg-success/12 text-success">
            <Check className="h-[30px] w-[30px]" strokeWidth={2.5} aria-hidden="true" />
          </div>
          <h2 className="mt-4 font-sans text-[20px] font-bold leading-[26px] tracking-[-0.01em] text-ink">
            {settled ? "Withdrawal complete" : "Withdrawal sent"}
          </h2>
          <p className="mt-2 break-words text-[14px] font-semibold text-ink-2 tabular-numeric">
            {money(receipt.currency, receipt.amount)} · {account?.masked || receipt.source}
          </p>
        </section>
        <ReceiptCard
          title={live.status === "completed" ? "Withdrawal completed" : "Withdrawal submitted"}
          amount={money(receipt.currency, receipt.amount)}
          status={live.status}
          date={receipt.at}
          from={receipt.source}
          reference={receipt.reference}
          to={receipt.account}
          lines={[
            { label: "You receive", value: money(receipt.currency, receipt.amount) },
            { label: "Fees", value: money(receipt.currency, receipt.fee) },
            { label: "Total deducted", value: money(receipt.currency, receipt.totalDeducted), strong: true },
            ...(receipt.reference ? [{ label: "Reference", value: <span className="font-mono text-[13px]">{receipt.reference}</span>, text: receipt.reference }] : []),
          ]}
          shareText={`Rift withdrawal: ${money(receipt.currency, receipt.amount)} to ${receipt.account}${receipt.reference ? ` (ref ${receipt.reference})` : ""}`}
        />
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" block onClick={() => navigate("/app/payments")}>
            View payments
          </Button>
          <Button
            block
            onClick={() => {
              setReceipt(null);
              resetWithdraw();
            }}
          >
            New withdrawal
          </Button>
        </div>
      </div>
    );
  }

  if (userLoading && !user) {
    return <Skeleton className="h-40 w-full" />;
  }

  return (
    <div className="space-y-3" data-testid="withdraw-flow">
      <FlowSection
        step={1}
        title="Payout account"
        testId="section-account"
        description="Withdrawals go to the account saved in Settings"
        state={stateOf("account")}
        summary={account?.label}
        onEdit={() => setSetupOpen(true)}
      >
        <EmptyState
          title="Add a withdrawal account"
          description="Save the mobile money or bank account you want withdrawals sent to."
          action={
            <Button onClick={() => setSetupOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add withdrawal account
            </Button>
          }
        />
      </FlowSection>

      <FlowSection
        step={2}
        title="Amount"
        testId="section-amount"
        state={stateOf("amount")}
        summary={withdrawData.amount ? money(currency, withdrawData.amount) : undefined}
        onEdit={() => setCurrentStep("amount")}
      >
        {account && <DestChip label={account.name ? `${account.masked} · ${account.name}` : account.masked} onEdit={() => setSetupOpen(true)} />}
        <AmountStep
          currency={currency}
          initialAmount={withdrawData.amount}
          label="You receive"
          serverLimits={serverLimits}
          onContinue={(amount, feeBreakdown, { exchangeRate }) => {
            logEvent("WITHDRAW_INITIATED", {
              amount_local: amount,
              amount_usd: feeBreakdown?.usdcAmount || amount / exchangeRate,
              currency,
              exchange_rate: exchangeRate,
              fee_local: feeBreakdown?.feeLocal || 0,
              fee_percentage: feeBreakdown?.feePercentage || 0,
            });
            updateWithdrawData({ amount, currency, feeBreakdown });
            setCurrentStep("source");
          }}
        />
      </FlowSection>

      <FlowSection
        step={3}
        title="Pay from"
        testId="section-source"
        state={stateOf("source")}
        summary={sourceLabel(withdrawData.selectedSource)}
        onEdit={() => setCurrentStep("source")}
        back={() => setCurrentStep("amount")}
      >
        <OfframpSourceStep
          currency={currency}
          amount={withdrawData.amount || 0}
          feeBreakdown={withdrawData.feeBreakdown}
          value={withdrawData.selectedSource}
          onSelect={(id) => updateWithdrawData({ selectedSource: id, currency })}
          onBack={() => setCurrentStep("amount")}
          onContinue={() => setCurrentStep("confirmation")}
        />
      </FlowSection>

      <FlowSection
        step={4}
        title="Review and confirm"
        testId="section-review"
        description="Check the details. Withdrawals can't be reversed."
        state={stateOf("review")}
        back={() => setCurrentStep("source")}
      >
        <div className="mb-4 rounded-3xl bg-surface-subtle px-4 py-4">
          <MicroLabel>You withdraw</MicroLabel>
          <p className="mt-1.5 font-sans text-[32px] font-extrabold leading-none tracking-[-0.02em] text-ink tabular-numeric">
            {money(currency, withdrawData.amount || 0)}
          </p>
          <p className="mt-2 text-[13px] font-medium text-ink-3">to {account?.masked}</p>
        </div>
        <QuoteRows
          quote={quote}
          currency={currency}
          receiveLabel="You receive"
          extra={
            <>
              <Row label="To">{account?.masked}</Row>
              <Row label="Arrives">Usually within minutes</Row>
            </>
          }
        />
        <InitStatus
          status={initQuote.status}
          problem={initQuote.problem}
          refreshed={initQuote.refreshed}
          onRetry={initQuote.retry}
          onChangeAmount={() => {
            if (initQuote.problem?.kind === "below_min" && initQuote.problem.min) setServerLimits({ min: initQuote.problem.min });
            else if (initQuote.problem?.kind === "unavailable" && initQuote.problem.max) setServerLimits({ max: initQuote.problem.max });
            setCurrentStep("amount");
          }}
        />
        <p className="mt-3 rounded-2xl bg-tint-pending px-3 py-2 text-[12.5px] font-medium text-ink">
          Withdrawals can't be reversed — check the details before you confirm.
        </p>
        {quote.balanceInsufficient && quote.sourceConfig && (
          <p role="alert" className="mt-3 flex gap-2 text-[13px] text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
            Insufficient {quote.sourceConfig.token} on {quote.sourceConfig.chainLabel}. Top up your wallet to continue.
          </p>
        )}
        {quote.gasUnknown && (
          <p role="alert" className="mt-3 flex gap-2 text-[13px] text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
            We couldn't check the network fee just now, so we can't tell whether
            your balance covers it. Try again in a moment.
          </p>
        )}
        <SectionActions onBack={() => setCurrentStep("source")}>
          <Button
            size="lg"
            onClick={() => executeWithdrawal()}
            data-testid="approve-withdrawal"
            disabled={initQuote.status !== "ready" || quote.displayedTotal == null || initQuote.approving || quote.balanceInsufficient || quote.gasUnknown}
          >
            {initQuote.approving || initQuote.status === "loading" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Fingerprint className="h-4 w-4" aria-hidden="true" />}
            {initQuote.status === "loading"
              ? "Getting quote…"
              : quote.gasUnknown
                ? "Network fee unavailable"
                : quote.balanceInsufficient && quote.sourceConfig
                  ? `Insufficient ${quote.sourceConfig.token}`
                  : initQuote.approving
                    ? "Waiting for passkey…"
                    : quote.displayedTotal != null
                      ? `Approve ${money(currency, quote.displayedTotal)} with passkey`
                      : "Approve with passkey"}
          </Button>
        </SectionActions>
      </FlowSection>

      <PaymentAccountSetup
        isOpen={setupOpen}
        onClose={() => setSetupOpen(false)}
        onSave={async (pa) => {
          try {
            await updateUser.mutateAsync({ paymentAccount: pa });
            toast.success("Withdrawal account updated");
            resetWithdraw();
          } catch {
            toast.error("Failed to update withdrawal account");
          }
        }}
        currentPaymentAccount={paymentAccount}
      />
    </div>
  );
}

/**
 * Withdraw: a bottom-sheet modal over Home, like mobile. One step at a time:
 * Amount (the saved account rides along as a chip) → Pay from → Review.
 */
export default function Withdraw() {
  const close = useCloseSheet();
  return (
    <WithdrawProvider>
      <SheetModal title="Withdraw" onClose={close} testId="withdraw-sheet">
        <WithdrawFlow />
      </SheetModal>
    </WithdrawProvider>
  );
}
