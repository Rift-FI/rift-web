/**
 * Money in, money out.
 *
 * One pair of actions beside one balance. The venue keeps two wallets and
 * a deposit lands in the one you cannot spend from, which used to show up
 * here as an "Arriving" strip with a button to move it. Nobody has an
 * opinion about which of a venue's wallets holds their money, so the
 * shuffling moved into the mutations (see use-markets.ts) and the two
 * numbers became one.
 *
 * Nothing here mentions a network, a chain or what it costs to use one.
 * The one real deduction, the dollar the venue keeps for sending money
 * out, is computed for this transaction and shown as the difference
 * between what leaves and what lands, which is the form this audience
 * reads: a fee table tested badly, an in-flow calculation tested well.
 */
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, SideSheet } from "@/v2/ui";
import { MIN_DEPOSIT_USDC } from "@/v2/lib/hyperliquid/config";
import type { OpenStep } from "@/v2/lib/hyperliquid/submit";
import {
  depositProblem,
  useArbitrumUsdc,
  useHyperliquidActions,
} from "@/v2/lib/hyperliquid/use-hyperliquid";
import {
  TAKE_OUT_COST,
  useExitAll,
  useMarketsCash,
  usePositions,
  useTakeOut,
} from "@/v2/lib/hyperliquid/use-markets";
import { usd } from "./format";

/** Progress wording. Never names the venue, the key or a network. */
const STEP_COPY: Record<OpenStep, string> = {
  "creating-key": "Setting up your account",
  "signing-permit": "Authorising",
  funding: "Moving your money",
  depositing: "Sending it over",
  waiting: "Almost there",
  done: "Done",
};

const PRESETS = [5, 10, 20, 50];

function AmountField({
  id,
  label,
  value,
  onChange,
  testId,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  testId: string;
}) {
  return (
    <>
      <label htmlFor={id} className="block text-[13px] font-medium text-ink-2">
        {label}
      </label>
      <div className="mt-1.5 flex items-center rounded-xl border border-hairline bg-canvas px-4 focus-within:border-hairline-strong">
        <span className="text-[22px] font-semibold text-ink-3">$</span>
        <input
          id={id}
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))}
          placeholder="0"
          data-testid={testId}
          className="h-14 w-full bg-transparent pl-1 text-[22px] font-semibold text-ink tabular-numeric placeholder:text-ink-3 focus:outline-none"
        />
      </div>
    </>
  );
}

function Problem({ children, testId }: { children: React.ReactNode; testId?: string }) {
  return (
    <p className="mt-2.5 text-[12.5px] text-ink-2" data-testid={testId}>
      {children}
    </p>
  );
}

function Failed({ error, testId }: { error: unknown; testId?: string }) {
  if (!error) return null;
  return (
    <p
      className="mt-3 flex items-start gap-2 rounded-lg bg-tint-danger px-3 py-2.5 text-[13px] text-danger"
      data-testid={testId}
    >
      <AlertTriangle className="mt-px h-4 w-4 flex-shrink-0" aria-hidden="true" />
      {error instanceof Error ? error.message : "That did not go through."}
    </p>
  );
}

function DoneNote({ title, body, onClose, testId }: { title: string; body: string; onClose: () => void; testId: string }) {
  return (
    <div className="py-2 text-center" data-testid={testId}>
      <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-tint-success">
        <Check className="h-5 w-5 text-success" strokeWidth={2.2} aria-hidden="true" />
      </span>
      <p className="mt-3 text-[15px] font-medium text-ink">{title}</p>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-3">{body}</p>
      <Button variant="secondary" className="mt-4" onClick={onClose}>
        Done
      </Button>
    </div>
  );
}

/* ── in ───────────────────────────────────────────────────────────── */

export function AddMoneySheet({
  owner,
  open,
  onClose,
  onAdded,
}: {
  owner: string;
  open: boolean;
  onClose: () => void;
  onAdded?: () => void;
}) {
  const { amount: wallet, isLoading } = useArbitrumUsdc();
  const [step, setStep] = useState<OpenStep | null>(null);
  const [amount, setAmount] = useState("");
  const [sent, setSent] = useState<number | null>(null);
  const actions = useHyperliquidActions(owner, setStep);
  const add = actions.open;
  const problem = depositProblem(amount, wallet);
  const n = Number(amount);

  useEffect(() => {
    if (!open) return;
    setAmount("");
    setSent(null);
    setStep(null);
    add.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const presets = useMemo(
    () => PRESETS.filter((p) => p <= Math.max(wallet, MIN_DEPOSIT_USDC)),
    [wallet],
  );

  async function submit() {
    setStep(null);
    try {
      await add.mutateAsync(amount);
      setSent(n);
      onAdded?.();
    } catch {
      /* surfaced below */
    } finally {
      setStep(null);
    }
  }

  return (
    <SideSheet
      open={open}
      onClose={onClose}
      title="Add money"
      description="From your Rift wallet"
      testId="add-money-sheet"
      footer={
        sent === null ? (
          <Button
            block
            size="lg"
            disabled={!!problem || !amount || n < MIN_DEPOSIT_USDC || add.isPending}
            onClick={() => void submit()}
            data-testid="add-money-confirm"
          >
            {add.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {step ? STEP_COPY[step] : "Working"}
              </>
            ) : amount && !problem ? (
              `Add ${usd(n)}`
            ) : (
              "Add money"
            )}
          </Button>
        ) : undefined
      }
    >
      {sent !== null ? (
        <DoneNote
          testId="add-money-done"
          title={`On its way. ${usd(sent)} lands here in about a minute.`}
          body="You can start putting money on answers as soon as it arrives."
          onClose={onClose}
        />
      ) : (
        <>
          <AmountField
            id="add-money-amount"
            label="How much do you want to add?"
            value={amount}
            onChange={setAmount}
            testId="add-money-amount"
          />
          <div className="mt-2.5 flex gap-2">
            {presets.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setAmount(String(p))}
                data-testid={`add-money-preset-${p}`}
                className={cn(
                  "h-9 flex-1 cursor-pointer rounded-lg text-[13.5px] font-semibold transition-colors duration-150",
                  Number(amount) === p
                    ? "bg-accent-solid text-on-accent"
                    : "border border-hairline bg-card text-ink-2 hover:text-ink",
                )}
              >
                ${p}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[12.5px] text-ink-3">
            {isLoading ? (
              "Checking your Rift wallet…"
            ) : (
              <>
                {usd(wallet)} in your Rift wallet ·{" "}
                <button
                  type="button"
                  onClick={() => setAmount(String(Math.floor(wallet)))}
                  className="cursor-pointer font-semibold text-accent-primary hover:underline"
                >
                  All of it
                </button>
              </>
            )}
          </p>

          {problem && <Problem testId="add-money-problem">{problem}</Problem>}
          <Failed error={add.error} testId="add-money-error" />

          {/* No claim about what this costs. Moving money across does
              carry a small cost that comes out of the Rift wallet, and
              naming the mechanism is not allowed here, so the honest
              thing is to promise only what is certain: the time, and that
              it is still their money. */}
          <p className="mt-4 text-[12px] leading-relaxed text-ink-3">
            It takes about a minute to land, and it stays yours the whole time.
          </p>
        </>
      )}
    </SideSheet>
  );
}

/* ── out ──────────────────────────────────────────────────────────── */

/**
 * Taking money out, and the one tap that takes all of it.
 *
 * A product that is easy to put money into and fiddly to get money out of
 * is a trap, so the whole exit is one button in the same sheet: sell
 * everything held, then send the lot back. It reports what it could not
 * sell rather than claiming a clean exit, because a position nobody is
 * bidding on cannot be sold at any price and someone would go looking for
 * money that is still in a market.
 */
export function TakeOutSheet({
  owner,
  open,
  onClose,
}: {
  owner: string;
  open: boolean;
  onClose: () => void;
}) {
  const { data: cash } = useMarketsCash(owner);
  const { positions, total } = usePositions(owner);
  const takeOut = useTakeOut(owner);
  const exit = useExitAll(owner);
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<"some" | "all">("some");
  const [sent, setSent] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setAmount("");
    setMode("some");
    setSent(null);
    takeOut.reset();
    exit.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const here = cash?.cash ?? 0;
  const inMarkets = total.value;
  const n = Number(amount);
  const lands = Math.max(0, n - TAKE_OUT_COST);
  const held = positions.filter((p) => Math.floor(p.size) >= 1);

  const problem =
    !amount || n <= 0
      ? null
      : n > here + 0.004
        ? `You have ${usd(here)} ready to take out.`
        : n <= TAKE_OUT_COST
          ? `Take out more than ${usd(TAKE_OUT_COST)}, because ${usd(TAKE_OUT_COST)} goes on moving it.`
          : null;

  async function submit() {
    try {
      await takeOut.mutateAsync(n.toFixed(2));
      setSent(lands);
    } catch {
      /* surfaced below */
    }
  }

  async function submitAll() {
    try {
      const r = await exit.mutateAsync();
      setSent(Math.max(0, r.sent - TAKE_OUT_COST));
    } catch {
      /* surfaced below */
    }
  }

  const busy = takeOut.isPending || exit.isPending;

  return (
    <SideSheet
      open={open}
      onClose={onClose}
      title={mode === "all" ? "Take everything out" : "Take out"}
      description="To your Rift wallet"
      testId="take-out-sheet"
      footer={
        sent === null ? (
          mode === "all" ? (
            <Button
              block
              size="lg"
              disabled={busy}
              onClick={() => void submitAll()}
              data-testid="take-out-all-confirm"
            >
              {exit.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Selling and sending
                </>
              ) : (
                "Sell everything and take it out"
              )}
            </Button>
          ) : (
            <Button
              block
              size="lg"
              disabled={!!problem || !amount || n <= TAKE_OUT_COST || busy}
              onClick={() => void submit()}
              data-testid="take-out-confirm"
            >
              {takeOut.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Sending
                </>
              ) : amount && !problem ? (
                `Take out ${usd(n)}`
              ) : (
                "Take out"
              )}
            </Button>
          )
        ) : undefined
      }
    >
      {sent !== null ? (
        <DoneNote
          testId="take-out-done"
          title={`On its way. ${usd(sent)} lands in your Rift wallet.`}
          body={
            exit.data && exit.data.stuck > 0
              ? `${exit.data.stuck === 1 ? "One holding" : `${exit.data.stuck} holdings`} could not be sold, because nobody is buying ${exit.data.stuck === 1 ? "it" : "them"} right now. ${exit.data.stuck === 1 ? "It is" : "They are"} still yours, and you can come back for ${exit.data.stuck === 1 ? "it" : "them"}.`
              : "It usually takes a few minutes to show up there."
          }
          onClose={onClose}
        />
      ) : mode === "all" ? (
        <>
          <p className="text-[13.5px] leading-relaxed text-ink-2">
            Everything you are holding gets sold at what buyers are offering right now, and the
            whole balance goes back to your Rift wallet.
          </p>
          <dl className="mt-4 space-y-2.5 rounded-xl bg-surface-subtle px-4 py-3.5">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-[13px] text-ink-3">
                In {held.length === 1 ? "1 market" : `${held.length} markets`}
              </dt>
              <dd className="text-[13.5px] font-semibold text-ink tabular-numeric">
                {usd(inMarkets)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-[13px] text-ink-3">Not in a market</dt>
              <dd className="text-[13.5px] font-semibold text-ink tabular-numeric">{usd(here)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-t border-hairline pt-2.5">
              <dt className="text-[13px] font-medium text-ink-2">Lands in your wallet</dt>
              <dd className="text-[15px] font-semibold text-ink tabular-numeric">
                about {usd(Math.max(0, here + inMarkets - TAKE_OUT_COST))}
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-[12.5px] leading-relaxed text-ink-3">
            Selling pays what buyers are offering, which can be a little under the worth shown, and{" "}
            {usd(TAKE_OUT_COST)} goes on moving the money out. Your account stays open, so you can
            come back any time.
          </p>
          <Failed error={exit.error} testId="take-out-all-error" />
          <button
            type="button"
            onClick={() => setMode("some")}
            className="mt-4 cursor-pointer text-[13px] font-semibold text-accent-primary hover:underline"
          >
            Take out an amount instead
          </button>
        </>
      ) : (
        <>
          <AmountField
            id="take-out-amount"
            label="How much do you want to take out?"
            value={amount}
            onChange={setAmount}
            testId="take-out-amount"
          />
          <p className="mt-2 text-[12.5px] text-ink-3">
            {usd(here)} ready ·{" "}
            <button
              type="button"
              onClick={() => setAmount(here.toFixed(2))}
              className="cursor-pointer font-semibold text-accent-primary hover:underline"
            >
              All of it
            </button>
          </p>

          {amount && !problem && (
            <dl className="mt-4 space-y-2.5 rounded-xl bg-surface-subtle px-4 py-3.5" data-testid="take-out-rows">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-[13px] text-ink-3">You take out</dt>
                <dd className="text-[13.5px] font-semibold text-ink tabular-numeric">{usd(n)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-[13px] text-ink-3">To move it out</dt>
                <dd className="text-[13.5px] font-semibold text-ink tabular-numeric">
                  {usd(TAKE_OUT_COST)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 border-t border-hairline pt-2.5">
                <dt className="text-[13px] font-medium text-ink-2">Lands in your wallet</dt>
                <dd className="text-[15px] font-semibold text-ink tabular-numeric">{usd(lands)}</dd>
              </div>
            </dl>
          )}

          {problem && <Problem testId="take-out-problem">{problem}</Problem>}
          <Failed error={takeOut.error} testId="take-out-error" />

          {held.length > 0 && (
            <div className="mt-5 border-t border-hairline pt-4">
              <p className="text-[13px] leading-relaxed text-ink-2">
                You still have {usd(inMarkets)} in{" "}
                {held.length === 1 ? "a market" : `${held.length} markets`}, which is not part of
                the amount above.
              </p>
              <Button
                variant="secondary"
                block
                className="mt-3"
                onClick={() => setMode("all")}
                data-testid="take-out-everything"
              >
                Sell everything and take it all out
              </Button>
            </div>
          )}

          <p className="mt-4 text-[12px] leading-relaxed text-ink-3">
            It usually takes a few minutes to show up in your Rift wallet.
          </p>
        </>
      )}
    </SideSheet>
  );
}
