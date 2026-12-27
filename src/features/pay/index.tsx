import { useEffect, useState } from "react";
import { supportsRail, useCountries } from "@/v2/lib/countries";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { AlertTriangle, Fingerprint, Loader2 } from "lucide-react";
import { PayProvider, usePay, type PayMethod, type PayStep } from "./context";
import CountrySelector from "./components/CountrySelector";
import RecipientInput from "./components/RecipientInput";
import { useOfframpInit } from "@/v2/lib/offramp-init";
import type { OfframpInitParams } from "@/lib/v3Offramp";
import type { PayoutLimits } from "@/lib/payoutRules";
import type { SupportedCurrency } from "@/hooks/data/use-base-usdc-balance";
import { checkAndSetTransactionLock } from "@/utils/transaction-lock";
import { markAccountDeployed } from "@/hooks/wallet/use-account-deployed";
import { addPendingWithdrawal } from "@/lib/pending-withdrawal";
import { useOfframpStatus } from "@/v2/lib/offramp-status";
import { Button, Row } from "@/v2/ui";
import { FlowSection, SectionActions, type SectionState } from "@/v2/ui/flow";
import { ReceiptCard } from "@/v2/ui/receipt";
import { SaveBeneficiaryOffer } from "@/v2/pages/send/saved";
import type { NewBeneficiary } from "@/v2/lib/beneficiaries";
import type { RecipientData } from "./context";

function beneficiaryDraft(r: RecipientData, currency: string, country?: string): NewBeneficiary {
  const type: NewBeneficiary["type"] =
    r.type === "BUY_GOODS" ? "till" : r.type === "PAYBILL" ? "paybill" : r.type === "BANK" || currency === "NGN" || currency === "BRL" ? "bank" : "mobile";
  const name = r.validatedName ?? r.accountName;
  return {
    label: name ?? r.accountIdentifier,
    type,
    country,
    currency,
    identifier: r.accountIdentifier,
    ...(r.accountNumber ? { accountNumber: r.accountNumber } : {}),
    ...(type === "mobile" && r.institution ? { network: r.institution } : {}),
    ...(type === "bank" && r.institution ? { bankName: r.institutionName ?? r.institution } : {}),
    ...(r.bankCode ? { bankCode: r.bankCode } : {}),
    ...(name ? { accountName: name } : {}),
  };
}
import { AmountStep, COUNTRY_NAMES, InitStatus, OfframpSourceStep, QuoteRows, SuccessTakeover, money, sourceLabel, useOfframpQuote } from "@/v2/pages/send/offramp";

type SectionKey = "destination" | "recipient" | "source" | "amount" | "review";
const SECTION_OF: Record<PayStep, SectionKey> = {
  country: "destination",
  type: "destination",
  recipient: "recipient",
  source: "source",
  amount: "amount",
  confirmation: "review",
};
const ORDER: SectionKey[] = ["destination", "recipient", "amount", "source", "review"];

const TYPE_LABEL: Record<string, string> = {
  MOBILE: "Send money",
  BANK: "Bank transfer",
  PAYBILL: "Paybill",
  BUY_GOODS: "Buy goods (till)",
};

interface PayReceipt {
  amount: number;
  currency: string;
  recipient: string;
  institution?: string;
  reference?: string;
  orderId?: string;
  status: string;
  at: Date;
  totalDeducted: number;
  fee: number;
  source: string;
  beneficiaryId?: string;
  draft?: NewBeneficiary;
}

/**
 * Mobile-money and bank payouts as one sectioned form:
 * Destination → Recipient → Pay from → Amount → Review → passkey → receipt.
 * Same offramp call (makePayment → init → passkey → finalize) as before.
 */
function PayFlow() {
  const navigate = useNavigate();
  const { paymentData, updatePaymentData, currentStep, setCurrentStep, resetPayment, method } = usePay();
  const { countries } = useCountries();

  // Till and paybill exist in one country (Kenya): skip the country step.
  useEffect(() => {
    if ((method !== "till" && method !== "paybill") || currentStep !== "country") return;
    const only = countries.filter((c) => c.offrampActive && supportsRail(c, method));
    if (only.length === 1) {
      updatePaymentData({ currency: only[0].currency as SupportedCurrency, type: method === "till" ? "BUY_GOODS" : "PAYBILL" });
      setCurrentStep("recipient");
    }
  }, [method, countries, currentStep]);
  const [receipt, setReceipt] = useState<PayReceipt | null>(null);
  const [serverLimits, setServerLimits] = useState<PayoutLimits | undefined>(undefined);
  const live = useOfframpStatus(receipt?.orderId, receipt?.status);

  const currency = (paymentData.currency || "KES") as SupportedCurrency;
  // Limits from a refused quote belong to that country only.
  useEffect(() => setServerLimits(undefined), [currency]);
  // The estimate decides what init is asked for; init's answer is what the
  // review shows and what the passkey approves.
  const localAmount = paymentData.amount || 0;

  const buildInitParams = (): OfframpInitParams | null => {
    const sourceConfig = quote.sourceConfig;
    if (!paymentData.amount || !paymentData.recipient || !sourceConfig) return null;
    // The estimate, never the backend's answer: init is asked once per visit.
    const est = quote.estimate;
    const exchangeRate = est?.exchangeRate || null;
    const usdAmountToSend =
      est?.usdcAmount || (currency === "USD" ? localAmount : exchangeRate ? Math.round((localAmount / exchangeRate) * 1e6) / 1e6 : 0);
    if (!usdAmountToSend) return null;
    return {
      token: sourceConfig.token,
      amount: usdAmountToSend,
      localAmount,
      currency,
      chain: sourceConfig.sdkChain,
      recipient: JSON.stringify(paymentData.recipient),
      ...(paymentData.recipient.beneficiaryId ? { beneficiaryId: paymentData.recipient.beneficiaryId } : {}),
    };
  };
  const reviewing = currentStep === "confirmation";
  const initQuote = useOfframpInit(buildInitParams, reviewing);
  const quote = useOfframpQuote({
    currency,
    sourceId: paymentData.selectedSource,
    amount: paymentData.amount,
    feeBreakdownIn: paymentData.feeBreakdown,
    backend: initQuote.init,
  });

  const active = SECTION_OF[currentStep] ?? "destination";
  const stateOf = (k: SectionKey): SectionState => {
    const i = ORDER.indexOf(k);
    const a = ORDER.indexOf(active);
    return i < a ? "done" : i === a ? "active" : "upcoming";
  };

  const recipientDisplay = (() => {
    const r = paymentData.recipient;
    if (!r) return "";
    if (currency === "KES" && r.type === "PAYBILL") return `${r.accountIdentifier} – ${r.accountNumber}${r.accountName ? ` (${r.accountName})` : ""}`;
    return `${r.accountIdentifier}${r.accountName ? ` (${r.accountName})` : ""}`;
  })();

  const executePayment = async () => {
    const sourceConfig = quote.sourceConfig;
    const init = initQuote.init;
    if (!paymentData.amount || !paymentData.recipient) {
      toast.error("Missing payment information");
      return;
    }
    if (!sourceConfig) {
      toast.error("No payment source selected");
      return;
    }
    if (!init || quote.displayedTotal == null || quote.serviceFeeLocal == null) return;
    const recipientString = JSON.stringify(paymentData.recipient);

    const lockError = checkAndSetTransactionLock("pay", init.transferAmount, recipientString, currency);
    if (lockError) {
      toast.error(lockError);
      return;
    }

    // What the user approved, captured before the passkey prompt.
    const approved = { fiat: init.fiatAmount, fee: quote.serviceFeeLocal + quote.networkFeeInLocal, total: quote.displayedTotal };
    try {
      const res = await initQuote.approve();
      if (!res) return; // the quote expired; a fresh one is on screen to approve
      markAccountDeployed(sourceConfig.chain);
      addPendingWithdrawal({ amount: approved.fiat, currency });
      setReceipt({
        amount: approved.fiat,
        currency,
        recipient: recipientDisplay,
        institution: paymentData.recipient.institutionName ?? paymentData.recipient.institution,
        reference: res.transactionCode,
        orderId: res.orderId,
        status: res.status || "PENDING",
        at: new Date(),
        totalDeducted: approved.total,
        fee: approved.fee,
        source: sourceLabel(paymentData.selectedSource),
        beneficiaryId: paymentData.recipient.beneficiaryId,
        draft: beneficiaryDraft(paymentData.recipient, currency, countries.find((c) => c.currency === currency)?.country),
      });
    } catch (error: any) {
      toast.error(error.message || "Failed to process payment. Please try again.");
    }
  };

  if (receipt) {
    return (
      <SuccessTakeover
        title={live.status === "completed" ? "Done." : "Sent."}
        amount={money(receipt.currency, receipt.amount)}
        detail={
          <>
            to {receipt.recipient}
            {receipt.institution ? ` · ${receipt.institution}` : ""}
          </>
        }
        note="Most payouts arrive within a few minutes. Track it in Activity."
        receipt={
          <>
            <ReceiptCard
              title={live.status === "completed" ? "Payout completed" : "Payout submitted"}
              amount={money(receipt.currency, receipt.amount)}
              status={live.status}
              date={receipt.at}
              from={receipt.source}
              toText={receipt.recipient}
              reference={receipt.reference}
              to={
                <>
                  {receipt.recipient}
                  {receipt.institution && <span className="block text-[12px] font-normal text-ink-3">via {receipt.institution}</span>}
                </>
              }
              lines={[
                { label: "Recipient gets", value: money(receipt.currency, receipt.amount) },
                { label: "Fees", value: money(receipt.currency, receipt.fee) },
                { label: "Total deducted", value: money(receipt.currency, receipt.totalDeducted), strong: true },
                ...(receipt.reference ? [{ label: "Reference", value: <span className="font-mono text-[13px]">{receipt.reference}</span>, text: receipt.reference }] : []),
              ]}
              shareText={`Rift payout: ${money(receipt.currency, receipt.amount)} to ${receipt.recipient}${receipt.reference ? ` (ref ${receipt.reference})` : ""}`}
            />
            <SaveBeneficiaryOffer draft={receipt.draft ?? null} alreadySavedId={receipt.beneficiaryId} />
          </>
        }
        secondary={{ label: "View payments", onClick: () => navigate("/app/payments") }}
        primary={{
          label: "New payout",
          onClick: () => {
            setReceipt(null);
            resetPayment();
          },
        }}
      />
    );
  }

  // Till and paybill auto-skip the country step (one country), so a back
  // arrow to it would bounce straight back here: don't offer one.
  const countrySkipped = (method === "till" || method === "paybill") && countries.filter((c) => c.offrampActive && supportsRail(c, method)).length === 1;

  const destinationSummary = paymentData.currency
    ? `${COUNTRY_NAMES[currency] || currency}${paymentData.type && currency === "KES" ? ` · ${TYPE_LABEL[paymentData.type] || paymentData.type}` : ""}`
    : undefined;

  return (
    <div className="space-y-3" data-testid="payout-flow">
      <FlowSection
        step={1}
        total={5}
        title="Country"
        testId="section-destination"
        description={
          method === "bank" ? "Where the receiving bank account is held" : method === "mobile" ? "Where the mobile money wallet is registered" : "Where the money is going"
        }
        state={stateOf("destination")}
        summary={destinationSummary}
        onEdit={() => setCurrentStep("country")}
      >
        <CountrySelector />
      </FlowSection>

      <FlowSection
        step={2}
        total={5}
        title="Recipient"
        testId="section-recipient"
        description="Who receives the payout"
        state={stateOf("recipient")}
        summary={
          paymentData.recipient && (
            <>
              {recipientDisplay}
              {paymentData.recipient.institution && <span className="text-ink-3">{" · "}{paymentData.recipient.institutionName ?? paymentData.recipient.institution}</span>}
            </>
          )
        }
        onEdit={() => setCurrentStep("recipient")}
        back={countrySkipped ? undefined : () => setCurrentStep("country")}
      >
        <RecipientInput />
      </FlowSection>

      <FlowSection
        step={3}
        total={5}
        title="Amount"
        testId="section-amount"
        state={stateOf("amount")}
        summary={paymentData.amount ? money(currency, paymentData.amount) : undefined}
        onEdit={() => setCurrentStep("amount")}
        back={() => setCurrentStep("recipient")}
      >
        <AmountStep
          currency={currency}
          initialAmount={paymentData.amount}
          serverLimits={serverLimits}
          onBack={() => setCurrentStep("recipient")}
          onContinue={(amount, feeBreakdown) => {
            updatePaymentData({ amount, feeBreakdown });
            setCurrentStep("source");
          }}
        />
      </FlowSection>

      <FlowSection
        step={4}
        total={5}
        title="Pay from"
        testId="section-source"
        state={stateOf("source")}
        summary={sourceLabel(paymentData.selectedSource)}
        onEdit={() => setCurrentStep("source")}
        back={() => setCurrentStep("amount")}
      >
        <OfframpSourceStep
          currency={currency}
          amount={paymentData.amount || 0}
          feeBreakdown={paymentData.feeBreakdown}
          value={paymentData.selectedSource}
          onSelect={(id) => updatePaymentData({ selectedSource: id })}
          onBack={() => setCurrentStep("amount")}
          onContinue={() => setCurrentStep("confirmation")}
        />
      </FlowSection>

      <FlowSection
        step={5}
        total={5}
        title="Review and confirm"
        testId="section-review"
        description="Check the details. Payouts can't be reversed."
        state={stateOf("review")}
        back={() => setCurrentStep("source")}
      >
        <QuoteRows
          quote={quote}
          currency={currency}
          receiveLabel="Recipient gets"
          extra={
            <>
              <Row label="To">
                <span className="block">{recipientDisplay}</span>
                {paymentData.recipient?.institution && <span className="block text-[12.5px] text-ink-3">via {paymentData.recipient.institutionName ?? paymentData.recipient.institution}</span>}
              </Row>
              {paymentData.type && currency === "KES" && <Row label="Payment type">{TYPE_LABEL[paymentData.type]}</Row>}
            </>
          }
          footer={<Row label="Arrival">Usually within a few minutes</Row>}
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
            onClick={() => executePayment()}
            data-testid="approve-payout"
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
    </div>
  );
}

export default function Pay({ method = "all" }: { method?: PayMethod }) {
  return (
    <PayProvider method={method}>
      <PayFlow />
    </PayProvider>
  );
}

