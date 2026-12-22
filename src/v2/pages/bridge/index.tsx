import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { IoSwapVertical } from "react-icons/io5";
import { AlertTriangle, ChevronDown, ChevronLeft, Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  useBridgeRoutes,
  useBridgeQuote,
  useBridgeExecute,
} from "@/hooks/data/use-bridge";
import useTokenBalance from "@/hooks/data/use-token-balance";
import { Button, Page, Row, Rows, SideSheet } from "@/v2/ui";
import { FlowSection } from "@/v2/ui/flow";
import { Emphasis, HoldToConfirm, MicroLabel, PosterTitle } from "@/v2/ui/brand";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { cn, formatFloatNumber } from "@/lib/utils";
import { addInTransit } from "@/lib/in-transit";
import useAnalytics from "@/hooks/use-analytics";

// Supported chains
const SUPPORTED_CHAINS = ["BASE", "ETHEREUM", "POLYGON", "ARBITRUM"] as const;

const CHAIN_ID_MAP: Record<string, string> = {
  ARBITRUM: "42161",
  BASE: "8453",
  POLYGON: "137",
  ETHEREUM: "1",
};

const CHAIN_LABELS: Record<string, string> = {
  ARBITRUM: "Arbitrum",
  BASE: "Base",
  POLYGON: "Polygon",
  ETHEREUM: "Ethereum",
};

const CHAIN_ICONS: Record<string, string> = {
  ARBITRUM: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/arbitrum/info/logo.png",
  BASE: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/base/info/logo.png",
  POLYGON: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/polygon/info/logo.png",
  ETHEREUM: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/info/logo.png",
};

// Only USDC and USDT can be converted (same token, different chain)
const CONVERTIBLE_TOKENS = ["USDC", "USDT"] as const;

const TOKEN_ICONS: Record<string, string> = {
  USDC: "https://coin-images.coingecko.com/coins/images/6319/small/usdc.png",
  USDT: "https://coin-images.coingecko.com/coins/images/325/small/Tether.png",
};

const TOKEN_ID_MAP: Record<string, string> = {
  USDC: "usd-coin",
  USDT: "tether",
};

function getBackendId(chain: string, token: string) {
  return `${chain}-${token}`;
}

type ConvertStep = "form" | "executing" | "success" | "failed";

export interface MoveFundsInitial {
  sourceChain?: string;
  destChain?: string;
  token?: string;
  amount?: string;
}

/** Move funds page (/app/convert). Prefill via ?sourceChain&destChain&token&amount. */
export default function Convert() {
  return <MoveFunds />;
}

/** Pill button that opens one of the network / token pickers. */
function SelectPill({ icon, label, onClick }: { icon?: string; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-2 rounded-pill border border-hairline-strong bg-surface-subtle px-3 py-2 transition-colors hover:bg-surface cursor-pointer"
    >
      {icon && <img src={icon} alt="" className="h-5 w-5 rounded-full" />}
      <span className="text-[14px] font-semibold text-ink">{label}</span>
      <ChevronDown className="h-3.5 w-3.5 text-ink-3" aria-hidden="true" />
    </button>
  );
}

/**
 * The move-funds (bridge) form. Rendered as a page, or embedded in a sheet
 * by the smart payout source picker ("move first"); `onDone` fires after a
 * successful transfer so the caller can continue.
 */
export function MoveFunds({ initial, embedded, onDone }: { initial?: MoveFundsInitial; embedded?: boolean; onDone?: () => void } = {}) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { logEvent } = useAnalytics();

  useEffect(() => {
    logEvent("PAGE_VISIT_BRIDGE");
  }, []);

  const initialSourceChain = initial?.sourceChain || searchParams.get("sourceChain") || "BASE";
  const initialDestChain = initial?.destChain || searchParams.get("destChain") || (initialSourceChain === "ETHEREUM" ? "BASE" : "ETHEREUM");
  const initialToken = initial?.token || searchParams.get("token") || "USDC";
  const initialAmount = initial?.amount || searchParams.get("amount") || "";

  const [token, setToken] = useState(initialToken);
  const [sourceChain, setSourceChain] = useState(initialSourceChain);
  const [destChain, setDestChain] = useState(initialDestChain);
  const [amount, setAmount] = useState(initialAmount);
  const [step, setStep] = useState<ConvertStep>("form");
  const [txHash, setTxHash] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);

  // Picker state
  const [pickerOpen, setPickerOpen] = useState<"token" | "sourceChain" | "destChain" | null>(null);

  // Data hooks
  const { isLoading: routesLoading } = useBridgeRoutes();
  const executeMutation = useBridgeExecute();

  // Debounced quote
  const [debouncedAmount, setDebouncedAmount] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedAmount(amount), 400);
    return () => clearTimeout(t);
  }, [amount]);

  const { data: quote, isLoading: quoteLoading } = useBridgeQuote({
    sourceChain,
    destinationChain: destChain,
    token,
    amount: debouncedAmount,
    enabled: sourceChain !== destChain,
  });

  // Balance for source chain token
  const { data: sourceBalance } = useTokenBalance({
    token: TOKEN_ID_MAP[token] || token.toLowerCase(),
    chain: CHAIN_ID_MAP[sourceChain],
    backendId: getBackendId(sourceChain, token),
  });

  const amountNum = parseFloat(amount) || 0;
  const balanceAmount = sourceBalance?.amount ?? 0;
  const insufficientBalance = amountNum > balanceAmount;
  const sameChain = sourceChain === destChain;
  const belowMinimum = amountNum > 0 && amountNum < 1;
  // Server-side hard-block: when the smart-wallet's bridge-quote reports
  // sufficient=false, the user's USDC/USDT covers the bridge amount but
  // NOT the paymaster gas on top. Block the Convert button rather than
  // letting it 4337-revert in simulation.
  const serverInsufficient = quote?.sufficient === false;
  const canConvert =
    amountNum >= 1 &&
    !insufficientBalance &&
    !serverInsufficient &&
    !sameChain &&
    !!sourceChain &&
    !!destChain &&
    !!token;

  // Available dest chains = all supported chains except source
  const destChainOptions = SUPPORTED_CHAINS.filter((c) => c !== sourceChain);

  const handleSwap = () => {
    const tmp = sourceChain;
    setSourceChain(destChain);
    setDestChain(tmp);
  };

  const handleConvert = async () => {
    if (!canConvert) return;

    logEvent("BRIDGE_INITIATED", {
      token,
      source_chain: sourceChain,
      dest_chain: destChain,
      amount,
    });
    setStep("executing");
    try {
      const result = await executeMutation.mutateAsync({
        sourceChain,
        destinationChain: destChain,
        token,
        amount,
      });

      if (result.timedOut) {
        toast.error("Conversion timed out. It may still complete — check your transaction history.");
        setTxHash(result.transactionHash || null);
        addInTransit({ amount, token, fromChain: sourceChain, toChain: destChain, txHash: result.transactionHash || null });
        setStep("success");
        return;
      }

      logEvent("BRIDGE_COMPLETED", {
        token,
        source_chain: sourceChain,
        dest_chain: destChain,
        amount,
        tx_hash: result.transactionHash,
      });
      setTxHash(result.transactionHash);
      addInTransit({ amount, token, fromChain: sourceChain, toChain: destChain, txHash: result.transactionHash });
      setStep("success");
      onDone?.();
    } catch (err: any) {
      logEvent("BRIDGE_FAILED", {
        token,
        source_chain: sourceChain,
        dest_chain: destChain,
        amount,
        error: err.message,
      });
      toast.error(err.message || "Conversion failed");
      setStep("form");
    }
  };

  const handleReset = () => {
    setStep("form");
    setAmount("");
    setTxHash(null);
  };

  const pickerItemClass = (active: boolean) =>
    cn(
      "flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition-colors cursor-pointer",
      active ? "border-accent-primary/30 bg-violet-soft" : "border-transparent hover:bg-surface-subtle",
    );

  const ctaLabel = routesLoading
    ? "Loading…"
    : serverInsufficient
      ? `Insufficient ${token} for gas`
      : quoteLoading && amountNum > 0
        ? "Fetching quote…"
        : "Review transfer";

  const renderForm = () => (
    <div className="space-y-3">
      {/* Token selector */}
      <div className="flex items-center gap-2">
        <MicroLabel brackets={false} className="text-ink-3">
          Token
        </MicroLabel>
        <SelectPill icon={TOKEN_ICONS[token]} label={token} onClick={() => setPickerOpen("token")} />
      </div>

      {/* FROM card */}
      <div className="rounded-3xl border border-hairline bg-card p-4">
        <div className="mb-3 flex items-center justify-between">
          <MicroLabel brackets={false} className="text-ink-3">
            From
          </MicroLabel>
          <SelectPill icon={CHAIN_ICONS[sourceChain]} label={CHAIN_LABELS[sourceChain]} onClick={() => setPickerOpen("sourceChain")} />
        </div>
        <input
          type="number"
          inputMode="decimal"
          placeholder="0.00"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-full bg-transparent text-[32px] font-extrabold tabular-numeric tracking-[-0.02em] text-ink outline-none placeholder:text-ink-3/40"
        />
        <div className="mt-1.5 flex items-center justify-end gap-2">
          <span className="text-[13px] text-ink-3 tabular-numeric">
            Bal: {formatFloatNumber(balanceAmount)} {token}
          </span>
          <button
            type="button"
            onClick={() => setAmount(formatFloatNumber(balanceAmount).toString())}
            className="text-[13px] font-bold text-accent-primary cursor-pointer"
          >
            Max
          </button>
        </div>
      </div>

      {/* Swap button */}
      <div className="relative z-10 -my-3 flex justify-center">
        <button
          type="button"
          onClick={handleSwap}
          aria-label="Swap networks"
          className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-midnight bg-accent-solid text-on-accent shadow-hard transition-transform active:scale-95 active:shadow-none cursor-pointer"
        >
          <IoSwapVertical className="h-5 w-5" />
        </button>
      </div>

      {/* TO card */}
      <div className="rounded-3xl border border-hairline bg-card p-4">
        <div className="mb-3 flex items-center justify-between">
          <MicroLabel brackets={false} className="text-ink-3">
            To
          </MicroLabel>
          <SelectPill icon={CHAIN_ICONS[destChain]} label={CHAIN_LABELS[destChain]} onClick={() => setPickerOpen("destChain")} />
        </div>
        <div className="text-[32px] font-extrabold tabular-numeric tracking-[-0.02em]">
          {quoteLoading && amountNum > 0 ? (
            <span className="inline-flex items-center gap-2 text-[18px] text-ink-3">
              <Loader2 className="h-4 w-4 animate-spin" />
              Fetching quote…
            </span>
          ) : quote && amountNum > 0 && !sameChain ? (
            <span className="text-ink">
              {quote.outputAmount} {token}
            </span>
          ) : (
            <span className="text-ink-3/40">0.00</span>
          )}
        </div>
      </div>

      {/* Errors */}
      {sameChain && amount && (
        <p className="px-1 text-[13px] font-medium text-danger">Source and destination network must be different</p>
      )}
      {belowMinimum && !sameChain && (
        <p className="px-1 text-[13px] font-medium text-danger">Minimum amount is 1 {token}</p>
      )}
      {insufficientBalance && amount && !sameChain && (
        <p className="px-1 text-[13px] font-medium text-danger">Insufficient {token} balance</p>
      )}
      {serverInsufficient && quote?.deficit && (
        <p className="px-1 text-[13px] font-medium text-danger">
          Insufficient {token} on {CHAIN_LABELS[sourceChain]}. Need {quote.totalNeeded} {token} (incl. ~
          {quote.feeBreakdown?.gasFeeInToken || "0"} network fee), have {quote.tokenBalance}. Top up {quote.deficit} more.
        </p>
      )}

      {/* Review CTA */}
      <Button block size="lg" disabled={!canConvert || quoteLoading} onClick={() => setReviewOpen(true)}>
        {ctaLabel}
      </Button>

      {/* Token picker */}
      <Drawer open={pickerOpen === "token"} onClose={() => setPickerOpen(null)} onOpenChange={(o) => !o && setPickerOpen(null)}>
        <DrawerContent className="bg-card">
          <DrawerHeader className="p-4">
            <DrawerTitle>Select token</DrawerTitle>
          </DrawerHeader>
          <div className="space-y-1.5 px-4 pb-5">
            {CONVERTIBLE_TOKENS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setToken(t);
                  setPickerOpen(null);
                }}
                className={pickerItemClass(t === token)}
              >
                <img src={TOKEN_ICONS[t]} alt="" className="h-8 w-8 rounded-full" />
                <p className="text-[14px] font-semibold text-ink">{t}</p>
              </button>
            ))}
          </div>
        </DrawerContent>
      </Drawer>

      {/* Source chain picker */}
      <Drawer open={pickerOpen === "sourceChain"} onClose={() => setPickerOpen(null)} onOpenChange={(o) => !o && setPickerOpen(null)}>
        <DrawerContent className="bg-card">
          <DrawerHeader className="p-4">
            <DrawerTitle>From network</DrawerTitle>
          </DrawerHeader>
          <div className="space-y-1.5 px-4 pb-5">
            {SUPPORTED_CHAINS.map((chain) => (
              <button
                key={chain}
                type="button"
                onClick={() => {
                  setSourceChain(chain);
                  if (destChain === chain) {
                    setDestChain(SUPPORTED_CHAINS.find((c) => c !== chain) || "BASE");
                  }
                  setPickerOpen(null);
                }}
                className={pickerItemClass(chain === sourceChain)}
              >
                <img src={CHAIN_ICONS[chain]} alt="" className="h-8 w-8 rounded-full" />
                <p className="text-[14px] font-semibold text-ink">{CHAIN_LABELS[chain]}</p>
              </button>
            ))}
          </div>
        </DrawerContent>
      </Drawer>

      {/* Dest chain picker */}
      <Drawer open={pickerOpen === "destChain"} onClose={() => setPickerOpen(null)} onOpenChange={(o) => !o && setPickerOpen(null)}>
        <DrawerContent className="bg-card">
          <DrawerHeader className="p-4">
            <DrawerTitle>To network</DrawerTitle>
          </DrawerHeader>
          <div className="space-y-1.5 px-4 pb-5">
            {destChainOptions.map((chain) => (
              <button
                key={chain}
                type="button"
                onClick={() => {
                  setDestChain(chain);
                  setPickerOpen(null);
                }}
                className={pickerItemClass(chain === destChain)}
              >
                <img src={CHAIN_ICONS[chain]} alt="" className="h-8 w-8 rounded-full" />
                <p className="text-[14px] font-semibold text-ink">{CHAIN_LABELS[chain]}</p>
              </button>
            ))}
          </div>
        </DrawerContent>
      </Drawer>

      {/* Review sheet: from → to → amount → confirm, with fee + arrival. */}
      <SideSheet
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        title="Review transfer"
        testId="bridge-review"
        footer={
          <HoldToConfirm
            label="Hold to move funds"
            disabled={!canConvert || quoteLoading}
            testId="bridge-review-confirm"
            onConfirm={() => {
              setReviewOpen(false);
              handleConvert();
            }}
          />
        }
      >
        <div className="space-y-3">
          <FlowSection step={1} total={4} title="From" state="done" summary={CHAIN_LABELS[sourceChain]} onEdit={() => setReviewOpen(false)} testId="bridge-review-from" />
          <FlowSection step={2} total={4} title="To" state="done" summary={CHAIN_LABELS[destChain]} onEdit={() => setReviewOpen(false)} testId="bridge-review-to" />
          <FlowSection step={3} total={4} title="Amount" state="done" summary={`${amount} ${token}`} onEdit={() => setReviewOpen(false)} testId="bridge-review-amount" />
          <FlowSection step={4} total={4} title="Review & confirm" state="active" testId="bridge-review-fees">
            <Rows>
              {quote?.feeBreakdown ? (
                <>
                  <Row label="Platform fee">
                    {quote.feeBreakdown.platformFee} {token}
                  </Row>
                  <Row label="Bridge fee (Across)">
                    {quote.feeBreakdown.bridgeFee} {token}
                  </Row>
                  {parseFloat(quote.feeBreakdown.gasFeeInToken) > 0 && (
                    <Row label={`Network fee${quote.degraded ? " (approx)" : ""}`}>
                      ~{quote.feeBreakdown.gasFeeInToken} {token}
                    </Row>
                  )}
                  <Row label="You'll receive">
                    {quote.outputAmount} {token}
                  </Row>
                  {quote.totalNeeded && (
                    <Row label="Total from wallet" strong>
                      {quote.totalNeeded} {token}
                    </Row>
                  )}
                </>
              ) : quote ? (
                <>
                  <Row label="Fee">
                    {quote.fee} {token} ({(quote.feeBps / 100).toFixed(2)}%)
                  </Row>
                  <Row label="You'll receive" strong>
                    {quote.outputAmount} {token}
                  </Row>
                </>
              ) : null}
              <Row label="Arrives in">{quote?.estimatedTime}</Row>
            </Rows>
            <p className="mt-4 text-[13px] text-ink-3">Transfers can't be reversed once they start.</p>
          </FlowSection>
        </div>
      </SideSheet>
    </div>
  );

  const renderExecuting = () => {
    const steps = [`Submitting on ${CHAIN_LABELS[sourceChain]}`, "Bridging across networks", `Arriving on ${CHAIN_LABELS[destChain]}`];
    return (
      <div className="py-6">
        <div className="mb-6 text-center">
          <MicroLabel>IN PROGRESS</MicroLabel>
          <PosterTitle as="p" size="display-m" className="mt-2">
            Moving {token}
          </PosterTitle>
          <p className="mt-1 text-[14px] text-ink-3">
            {CHAIN_LABELS[sourceChain]} → {CHAIN_LABELS[destChain]}
          </p>
        </div>
        <ol className="mx-auto max-w-xs space-y-4">
          {steps.map((label, i) => {
            const done = i === 0;
            const active = i === 1;
            return (
              <li key={label} className="flex items-center gap-3">
                <span
                  className={cn(
                    "flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border-2 text-[12px] font-bold tabular-numeric",
                    done && "border-midnight bg-accent-solid text-on-accent",
                    active && "border-accent-primary text-accent-primary",
                    !done && !active && "border-hairline-strong text-ink-3",
                  )}
                >
                  {done ? <Check className="h-4 w-4" strokeWidth={2.5} /> : active ? <Loader2 className="h-4 w-4 animate-spin" /> : i + 1}
                </span>
                <span className={cn("text-[14px]", active ? "font-semibold text-ink" : "text-ink-3")}>{label}</span>
              </li>
            );
          })}
        </ol>
        <p className="mt-6 text-center text-[13px] text-ink-3">This can take up to 2 minutes.</p>
      </div>
    );
  };

  const renderSuccess = () => (
    <div className="py-6 text-center">
      <div className="mx-auto mb-4 flex h-[72px] w-[72px] items-center justify-center rounded-2xl bg-success/12 text-success">
        <Check className="h-[30px] w-[30px]" strokeWidth={2.5} aria-hidden="true" />
      </div>
      <MicroLabel>TRANSFER STARTED</MicroLabel>
      <h2 className="mt-2 font-display text-[28px] font-extrabold leading-[30px] tracking-[-0.02em] text-ink">
        On its way.
      </h2>
      <p className="mt-2 text-[14px] text-ink-2 tabular-numeric">
        {amount} {token} · {CHAIN_LABELS[sourceChain]} → {CHAIN_LABELS[destChain]}
      </p>
      <p className="mt-1 text-[13px] text-ink-3">Tokens usually arrive within 1–5 minutes.</p>
      {txHash && (
        <p className="mt-3 break-all font-mono text-[12px] text-ink-3">
          Tx {txHash.slice(0, 10)}…{txHash.slice(-8)}
        </p>
      )}
      <div className="mt-6 space-y-3">
        <Button block size="lg" onClick={handleReset}>
          Move more funds
        </Button>
        <button type="button" onClick={() => navigate("/app")} className="text-[14px] font-semibold text-accent-primary cursor-pointer">
          Back to home
        </button>
      </div>
    </div>
  );

  const renderFailed = () => (
    <div className="py-6 text-center">
      <div className="mx-auto mb-4 flex h-[72px] w-[72px] items-center justify-center rounded-2xl bg-danger/10 text-danger">
        <AlertTriangle className="h-[30px] w-[30px]" aria-hidden="true" />
      </div>
      <MicroLabel>TRANSFER FAILED</MicroLabel>
      <h2 className="mt-2 font-display text-[28px] font-extrabold leading-[30px] tracking-[-0.02em] text-ink">
        Didn't go through.
      </h2>
      <p className="mt-2 text-[14px] text-ink-3">Something went wrong. Your funds are safe.</p>
      <Button block size="lg" className="mt-6" onClick={handleReset}>
        Try again
      </Button>
    </div>
  );

  const body = (
    <>
      {step === "form" && renderForm()}
      {step === "executing" && renderExecuting()}
      {step === "success" && renderSuccess()}
      {step === "failed" && renderFailed()}
    </>
  );
  if (embedded) return body;
  return (
    <Page width="narrow">
      <header className="mb-7">
        <button
          type="button"
          onClick={() => navigate("/app/advanced")}
          className="-ml-1.5 mb-3 inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[13px] font-medium text-ink-3 hover:bg-surface-subtle hover:text-ink cursor-pointer"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </button>        <PosterTitle as="h1" size="display-l">
          Move{" "}
          <span className="whitespace-nowrap">
            <Emphasis mark="squiggle" color="lime">
              funds
            </Emphasis>
            .
          </span>
        </PosterTitle>
      </header>
      {body}
    </Page>
  );
}
