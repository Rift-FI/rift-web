/**
 * Your markets account: cash in, cash out, and the backup that makes it
 * survivable.
 *
 * The account is a key held on this device, sealed under a passkey. Rift
 * never sees it, which is exactly why the recovery phrase gets a third of
 * this screen -- a self-custody account without a readable backup story
 * is a trap, however good the trading UI is.
 *
 * Two balances, named for what they are to the person holding them:
 *   Cash      spendable right now
 *   Arriving  bridged in, one tap from spendable
 * The venue calls these spot and perp. Nobody using this needs to know
 * that, and saying it would only invite them to guess wrong.
 */
import { useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Loader2,
  RefreshCw,
  Sparkles,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, Page, PageHeader, Skeleton } from "@/v2/ui";
import { hyperliquidUnlocked } from "@/v2/lib/hyperliquid/flag";
import { MIN_DEPOSIT_USDC } from "@/v2/lib/hyperliquid/config";
import type { OpenStep } from "@/v2/lib/hyperliquid/submit";
import {
  depositProblem,
  useArbitrumUsdc,
  useHyperliquidActions,
  useHyperliquidBalances,
  useSafeAddress,
  useTradingKey,
} from "@/v2/lib/hyperliquid/use-hyperliquid";
import { usePositions, useSpotUsdc } from "@/v2/lib/hyperliquid/use-markets";
import { signedUsd, usd } from "./format";
import { RecoveryPhraseCard } from "./recovery-phrase";
import { RestoreCard } from "./restore";

/** Progress wording. Never names the venue or the key. */
const STEP_COPY: Record<OpenStep, string> = {
  "creating-key": "Setting up your account",
  "signing-permit": "Authorising",
  funding: "Moving your cash",
  depositing: "Sending it over",
  waiting: "Almost there",
  done: "Done",
};

/* ── balances ─────────────────────────────────────────────────────── */

function Balances({ owner }: { owner: string }) {
  const { data: cash, isLoading } = useSpotUsdc(owner);
  const { data: bal } = useHyperliquidBalances(owner);
  const { total, positions } = usePositions(owner);
  const arriving = bal?.perpUsd ?? 0;
  const { move } = useHyperliquidActions(owner);

  return (
    <section className="rounded-xl border border-hairline bg-card px-5 py-5" data-testid="account-balances">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-surface-subtle">
          <Wallet className="h-[18px] w-[18px] text-ink-2" strokeWidth={1.8} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-medium text-ink-3">Cash</p>
          {isLoading && cash === undefined ? (
            <Skeleton className="mt-1 h-7 w-28 rounded-md" />
          ) : (
            <p className="mt-0.5 text-[26px] font-semibold leading-none tracking-[-0.02em] text-ink tabular-numeric">
              {usd(cash)}
            </p>
          )}
        </div>
      </div>

      {positions.length > 0 && (
        <div className="mt-4 flex items-baseline justify-between gap-3 border-t border-hairline pt-3.5">
          <span className="text-[13px] text-ink-3">In {positions.length === 1 ? "1 market" : `${positions.length} markets`}</span>
          <span className="flex items-baseline gap-2">
            <span className="text-[14px] font-semibold text-ink tabular-numeric">{usd(total.value)}</span>
            {total.marked && (
              <span
                className={cn(
                  "text-[12.5px] font-semibold tabular-numeric",
                  total.pnl >= 0 ? "text-success" : "text-danger",
                )}
              >
                {signedUsd(total.pnl)}
              </span>
            )}
          </span>
        </div>
      )}

      {arriving > 0.01 && (
        <div
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-tint-pending px-3.5 py-3"
          data-testid="account-arriving"
        >
          <p className="text-[13px] text-ink-2">
            <span className="font-semibold text-ink tabular-numeric">{usd(arriving)}</span> arrived
            and needs one tap to become spendable.
          </p>
          <Button
            size="sm"
            disabled={move.isPending}
            onClick={() => move.mutate({ amount: arriving.toFixed(2), toPerp: false })}
            data-testid="account-move"
          >
            {move.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Moving
              </>
            ) : (
              <>
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Move to cash
              </>
            )}
          </Button>
        </div>
      )}
      {move.isError && (
        <p className="mt-2 text-[12.5px] text-danger">
          {move.error instanceof Error ? move.error.message : "That did not go through."}
        </p>
      )}
    </section>
  );
}

/* ── add cash ─────────────────────────────────────────────────────── */

function AddCash({ owner, onDone }: { owner: string; onDone?: () => void }) {
  const { amount: available, isLoading } = useArbitrumUsdc();
  const [step, setStep] = useState<OpenStep | null>(null);
  const [amount, setAmount] = useState("");
  const { open } = useHyperliquidActions(owner, setStep);
  const problem = depositProblem(amount, available);
  const n = Number(amount);

  const presets = useMemo(
    () => [10, 25, 50, 100].filter((p) => p <= Math.max(available, 10)),
    [available],
  );

  async function submit() {
    setStep(null);
    try {
      await open.mutateAsync(amount);
      setAmount("");
      onDone?.();
    } catch {
      /* surfaced below */
    } finally {
      setStep(null);
    }
  }

  return (
    <section className="rounded-xl border border-hairline bg-card px-5 py-5" data-testid="account-add-cash">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-surface-subtle">
          <ArrowDownToLine className="h-[18px] w-[18px] text-ink-2" strokeWidth={1.8} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-ink">Add cash</h2>
          <p className="mt-1 text-[13px] text-ink-2">
            {isLoading ? "Checking your balance…" : `${usd(available)} ready to move from your wallet.`}
          </p>
        </div>
      </div>

      <div className="mt-4 flex items-center rounded-xl border border-hairline bg-canvas px-4 focus-within:border-hairline-strong">
        <span className="text-[20px] font-semibold text-ink-3">$</span>
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
          placeholder="0"
          aria-label="Amount to add"
          data-testid="account-amount"
          className="h-14 w-full bg-transparent pl-1 text-[20px] font-semibold text-ink tabular-numeric placeholder:text-ink-3 focus:outline-none"
        />
      </div>
      <div className="mt-2.5 flex gap-2">
        {presets.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setAmount(String(p))}
            className={cn(
              "h-9 flex-1 cursor-pointer rounded-lg text-[13.5px] font-semibold transition-colors duration-150",
              Number(amount) === p
                ? "bg-accent-solid text-white"
                : "border border-hairline bg-card text-ink-2 hover:text-ink",
            )}
          >
            ${p}
          </button>
        ))}
      </div>

      {problem && (
        <p className="mt-2.5 text-[12.5px] text-ink-2" data-testid="account-problem">
          {problem.replace(/Hyperliquid destroys deposits under/, "The minimum is")}
        </p>
      )}
      {open.isError && (
        <p
          className="mt-3 flex items-start gap-2 rounded-lg bg-tint-danger px-3 py-2.5 text-[13px] text-danger"
          data-testid="account-add-error"
        >
          <AlertTriangle className="mt-px h-4 w-4 flex-shrink-0" aria-hidden="true" />
          {open.error instanceof Error ? open.error.message : "That did not go through."}
        </p>
      )}

      <Button
        block
        size="lg"
        className="mt-4"
        disabled={!!problem || !amount || n < MIN_DEPOSIT_USDC || open.isPending}
        onClick={() => void submit()}
        data-testid="account-add-submit"
      >
        {open.isPending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {step ? STEP_COPY[step] : "Working"}
          </>
        ) : (
          "Add cash"
        )}
      </Button>
      <p className="mt-2.5 text-[12px] leading-relaxed text-ink-3">
        No gas, no network to choose. It takes about a minute to land.
      </p>
    </section>
  );
}

/* ── cash out ─────────────────────────────────────────────────────── */

function CashOut({ owner }: { owner: string }) {
  const { data: bal } = useHyperliquidBalances(owner);
  const { data: cash } = useSpotUsdc(owner);
  const { move, withdraw } = useHyperliquidActions(owner);
  const [amount, setAmount] = useState("");
  const [sent, setSent] = useState(false);
  const spendable = cash ?? 0;
  const onPerp = bal?.perpUsd ?? 0;
  const n = Number(amount);

  // Withdrawal leaves from the perp side, so cash has to go back there
  // first. Done for them in one flow rather than explained as two.
  async function submit() {
    setSent(false);
    const need = Math.max(0, n - onPerp);
    if (need > 0.004) await move.mutateAsync({ amount: need.toFixed(2), toPerp: true });
    await withdraw.mutateAsync(amount);
    setAmount("");
    setSent(true);
  }

  const total = spendable + onPerp;
  const busy = move.isPending || withdraw.isPending;
  const problem =
    !amount || n <= 0
      ? null
      : n > total
        ? `You have ${usd(total)} to take out.`
        : n <= 1
          ? "The network charges $1, so take out more than that."
          : null;
  const err = withdraw.error ?? move.error;

  return (
    <section className="rounded-xl border border-hairline bg-card px-5 py-5" data-testid="account-cash-out">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-surface-subtle">
          <ArrowUpFromLine className="h-[18px] w-[18px] text-ink-2" strokeWidth={1.8} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-ink">Take cash out</h2>
          <p className="mt-1 text-[13px] text-ink-2">Back to your Rift wallet. $1 network fee.</p>
        </div>
      </div>

      <div className="mt-4 flex items-center rounded-xl border border-hairline bg-canvas px-4 focus-within:border-hairline-strong">
        <span className="text-[20px] font-semibold text-ink-3">$</span>
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
          placeholder="0"
          aria-label="Amount to take out"
          data-testid="account-out-amount"
          className="h-14 w-full bg-transparent pl-1 text-[20px] font-semibold text-ink tabular-numeric placeholder:text-ink-3 focus:outline-none"
        />
        {total > 1 && (
          <button
            type="button"
            onClick={() => setAmount(total.toFixed(2))}
            className="flex-shrink-0 cursor-pointer text-[13px] font-semibold text-accent-primary hover:underline"
          >
            Max
          </button>
        )}
      </div>

      {problem && <p className="mt-2.5 text-[12.5px] text-ink-2">{problem}</p>}
      {err && (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-tint-danger px-3 py-2.5 text-[13px] text-danger">
          <AlertTriangle className="mt-px h-4 w-4 flex-shrink-0" aria-hidden="true" />
          {err instanceof Error ? err.message : "That did not go through."}
        </p>
      )}
      {sent && (
        <p className="mt-3 flex items-center gap-2 rounded-lg bg-tint-success px-3 py-2.5 text-[13px] text-success">
          <Check className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
          On its way. It lands in your wallet in a few minutes.
        </p>
      )}

      <Button
        variant="secondary"
        className="mt-4"
        disabled={!!problem || !amount || n <= 1 || busy}
        onClick={() => void submit()}
        data-testid="account-out-submit"
      >
        {busy ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Sending
          </>
        ) : (
          "Take out"
        )}
      </Button>
    </section>
  );
}

/* ── how it works ─────────────────────────────────────────────────── */

const RULES: [string, string][] = [
  ["A price is a chance", "A share at 63c means the market thinks there is a 63% chance. It pays $1 if it happens, $0 if it does not."],
  ["You can only lose what you put in", "No borrowing, no liquidation, no margin call. The worst case is the amount you spent."],
  ["Fees come at the end", "Nothing to open. A small fee when you sell or when the market settles."],
  ["Payouts are automatic", "When a market resolves, winning shares turn into cash on their own. Nothing to claim."],
];

function HowItWorks() {
  return (
    <section className="rounded-xl border border-hairline bg-card px-5 py-5">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-surface-subtle">
          <Sparkles className="h-[18px] w-[18px] text-ink-2" strokeWidth={1.8} aria-hidden="true" />
        </span>
        <h2 className="mt-1.5 text-[15px] font-semibold text-ink">How it works</h2>
      </div>
      <dl className="mt-4 space-y-3.5">
        {RULES.map(([t, d]) => (
          <div key={t}>
            <dt className="text-[13.5px] font-semibold text-ink">{t}</dt>
            <dd className="mt-0.5 text-[13px] leading-relaxed text-ink-2">{d}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/* ── open the account ─────────────────────────────────────────────── */

function OpenAccount({ owner, onOpened }: { owner: string; onOpened: () => void }) {
  return (
    <>
      <section className="rounded-xl border border-hairline bg-card px-5 py-6">
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">
          Open your markets account
        </h2>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
          Add cash and you are in. You get twelve recovery words to write down, and this device
          locks the account with your passkey.
        </p>
      </section>
      <AddCash owner={owner} onDone={onOpened} />
      <HowItWorks />
      {/* Restoring from a phrase creates the account without spending a
          cent, so it has to refresh this screen too -- not only the
          deposit path. Leaving it out stranded someone who had just typed
          twelve correct words on the signup screen. */}
      <RestoreCard owner={owner} existing={null} onRestored={onOpened} />
    </>
  );
}

/* ── the screen ───────────────────────────────────────────────────── */

function AccountScreen() {
  const owner = useSafeAddress();
  const { data: key, isLoading, refetch } = useTradingKey(owner);
  const [params] = useSearchParams();
  const next = params.get("next");
  const navigate = useNavigate();

  // Arriving from a market with ?next=: once the account exists, go back to
  // the trade they were trying to make rather than leaving them here.
  useEffect(() => {
    if (key && next) navigate(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key?.address]);

  if (isLoading && key === undefined) {
    return (
      <Page width="narrow">
        <PageHeader title="Account" back="/app/events" />
        <Skeleton className="h-[140px] w-full rounded-xl" />
      </Page>
    );
  }

  return (
    <Page width="narrow">
      <PageHeader title="Account" back="/app/events" />
      <div className="space-y-4">
        {!key ? (
          <OpenAccount
            owner={owner}
            onOpened={() => {
              void refetch();
              if (next) navigate(next);
            }}
          />
        ) : (
          <>
            <Balances owner={owner} />
            <AddCash owner={owner} />
            <RecoveryPhraseCard owner={owner} record={key} />
            <CashOut owner={owner} />
            <HowItWorks />
            <RestoreCard owner={owner} existing={key} onRestored={() => void refetch()} />
          </>
        )}
      </div>
    </Page>
  );
}

export default function AccountRoute() {
  if (!hyperliquidUnlocked()) return <Navigate to="/app" replace />;
  return <AccountScreen />;
}
