/**
 * Putting money on an answer.
 *
 * The ticket takes dollars and speaks dollars. It used to show a share
 * count, a price per share in cents and a payout; three units for one
 * decision, two of which mean nothing to someone who has never owned an
 * investment. What is left is the only three numbers that matter: what
 * goes in, what comes back if it happens, and what comes back if it does
 * not.
 *
 * The shares are still what the venue trades, and they are still whole
 * numbers, so the cost of a round $10 is usually not $10. The real cost
 * is what the rows and the button show, computed for this transaction
 * rather than explained as a rule.
 *
 * IT OPENS WITHOUT AN ACCOUNT. Every number here comes from the order
 * book, which is public, so "put in $10 and get $16.10 back if it
 * happens" is answerable for somebody who has never signed up. It used
 * to be answerable only after making an account, funding it and typing
 * an amount -- three commitments before the one fact that decides
 * whether any of them is worth making. Tapping an answer now opens this
 * ticket whoever you are; only the button at the bottom knows the
 * difference, and it asks for what is actually missing.
 */
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, SideSheet } from "@/v2/ui";
import type { Answer, Market } from "@/v2/lib/hyperliquid/outcomes";
import { OrderRejected } from "@/v2/lib/hyperliquid/outcomes";
import {
  quoteSpend,
  useBook,
  useMarketsCash,
  useTrade,
} from "@/v2/lib/hyperliquid/use-markets";
import { readExit } from "@/v2/lib/hyperliquid/liquidity";
import { ExitNote } from "./exit-badge";
import { chancePct, shortTitle, usd } from "./format";

/**
 * Whole-dollar shortcuts, sized to this audience rather than to a desk.
 *
 * The app's own quick amounts elsewhere are $3 to $100, and the closest
 * real comparison, buying shares inside M-PESA, sees an average ticket of
 * about $22 to $37. So the row starts at five, which is also the smallest
 * amount that can be added to the account at all.
 */
const PRESETS = [5, 10, 20, 50];

export function BuySheet({
  market,
  answer,
  owner,
  ready,
  onOpenAccount,
  onAddMoney,
  onClose,
}: {
  market: Market;
  answer: Answer | null;
  owner: string;
  /** An account that exists, has seen the risks and has its phrase written down. */
  ready: boolean;
  /** No account yet, or one of its gates still standing. */
  onOpenAccount: () => void;
  /** An account, but not enough money in it for this. */
  onAddMoney: () => void;
  onClose: () => void;
}) {
  const { data: depth } = useBook(answer?.side.coin);
  const { data: cash } = useMarketsCash(owner);
  const trade = useTrade(owner);
  const [spend, setSpend] = useState("10");
  const [done, setDone] = useState<{ cost: number; back: number } | null>(null);

  // A new answer is a new ticket: carrying a half-typed amount or a
  // success banner across is how people buy the wrong thing. Keyed on the
  // answer object, which the market page builds fresh on every tap, so
  // reopening the SAME answer also starts clean.
  useEffect(() => {
    if (!answer) return;
    setSpend("10");
    setDone(null);
    trade.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer]);

  const available = cash?.cash;
  const amount = Number(spend);
  const quote = useMemo(
    () => (depth ? quoteSpend(depth.asks, amount) : null),
    [depth, amount],
  );

  // Whole shares only, so the real cost is a little under what they typed.
  const shares = Math.floor(quote?.shares ?? 0);
  const cost = quote && shares >= 1 ? (shares / quote.shares) * quote.cost : 0;
  const back = shares;
  const more = back - cost;

  // Not enough money is not the same obstacle as no account, and on the
  // screen that exists to answer "what would I get", neither of them is
  // a reason to withhold the answer. Both are stated under the button
  // that fixes them, not as a complaint about the amount typed.
  const short = ready && available !== undefined && amount > available;

  let problem: string | null = null;
  if (!spend) problem = null;
  else if (!Number.isFinite(amount) || amount <= 0) problem = "Enter an amount.";
  else if (!depth) problem = null;
  else if (!quote) problem = "There is not enough on offer to take that much.";
  else if (shares < 1) problem = "That is too small to buy anything here. Try a dollar more.";

  const canSubmit = ready && !short && !!answer && !problem && !trade.isPending && shares >= 1;

  async function submit() {
    if (!answer || !canSubmit) return;
    try {
      await trade.mutateAsync({
        outcome: answer.outcome,
        side: answer.side.side,
        isBuy: true,
        sz: shares,
        // Pays up to a little over the worst price the walk already showed
        // them, so a book that moves between tap and fill cannot surprise
        // them.
        px: Math.min(0.999, (quote?.worst ?? 0.999) * 1.02),
        needs: cost,
      });
      setDone({ cost, back });
    } catch {
      /* surfaced from trade.error below */
    }
  }

  const err = trade.error
    ? trade.error instanceof OrderRejected
      ? "The market would not take that. Prices move quickly here, so try again."
      : trade.error instanceof Error
        ? trade.error.message
        : "Something went wrong."
    : null;

  return (
    <SideSheet
      open={!!answer}
      onClose={onClose}
      title={answer?.label ?? ""}
      description={shortTitle(market.title)}
      testId="buy-sheet"
      footer={
        done !== null ? undefined : !ready ? (
          // The numbers above already answered the question. This asks
          // for the thing that is actually missing, and says which.
          <Button block size="lg" onClick={onOpenAccount} data-testid="buy-open-account">
            Add money to do this
          </Button>
        ) : short ? (
          <Button block size="lg" onClick={onAddMoney} data-testid="buy-add-money">
            Add money
          </Button>
        ) : (
          <Button
            block
            size="lg"
            disabled={!canSubmit}
            onClick={() => void submit()}
            data-testid="buy-confirm"
          >
            {trade.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Confirming
              </>
            ) : shares >= 1 ? (
              `Put in ${usd(cost)}`
            ) : (
              "Put in"
            )}
          </Button>
        )
      }
    >
      {done ? (
        <div className="py-2 text-center" data-testid="buy-done">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-tint-success">
            <Check className="h-5 w-5 text-success" strokeWidth={2.2} aria-hidden="true" />
          </span>
          <p className="mt-3 text-[15px] font-medium text-ink">
            Done. You put in {usd(done.cost)}.
          </p>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
            If this happens you get back {usd(done.back)}. If it does not, you get nothing back.
          </p>
          <ExitNote read={readExit(depth)} className="mt-3 text-left" />
          <Button variant="secondary" className="mt-4" onClick={onClose}>
            Done
          </Button>
        </div>
      ) : (
        <>
          <p className="text-[13px] leading-relaxed text-ink-2" data-testid="buy-chance">
            The market puts the chance of this at{" "}
            <span className="font-semibold text-ink">{chancePct(answer?.chance)}</span>.
          </p>

          <label htmlFor="buy-amount" className="mt-4 block text-[13px] font-medium text-ink-2">
            How much do you want to put in?
          </label>
          <div className="mt-1.5 flex items-center rounded-xl border border-hairline bg-canvas px-4 focus-within:border-hairline-strong">
            <span className="text-[22px] font-semibold text-ink-3">$</span>
            <input
              id="buy-amount"
              inputMode="decimal"
              value={spend}
              onChange={(e) => setSpend(e.target.value.replace(/[^0-9.]/g, ""))}
              data-testid="buy-amount"
              className="h-14 w-full bg-transparent pl-1 text-[22px] font-semibold text-ink tabular-numeric focus:outline-none"
            />
          </div>
          <div className="mt-2.5 flex gap-2">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setSpend(String(p))}
                data-testid={`buy-preset-${p}`}
                className={cn(
                  "h-9 flex-1 cursor-pointer rounded-lg text-[13.5px] font-semibold transition-colors duration-150",
                  Number(spend) === p
                    ? "bg-accent-solid text-on-accent"
                    : "border border-hairline bg-card text-ink-2 hover:text-ink",
                )}
              >
                ${p}
              </button>
            ))}
          </div>
          {available !== undefined && (
            <p className="mt-2 text-[12.5px] text-ink-3">
              {usd(available)} to use ·{" "}
              <button
                type="button"
                onClick={() => setSpend(String(Math.floor(available)))}
                className="cursor-pointer font-semibold text-accent-primary hover:underline"
              >
                All of it
              </button>
            </p>
          )}

          {/* Under the field that caused it. It used to sit below the
              payout rows and the reassurance line, a screen away from the
              amount, where "that is too small" looked like a remark about
              the market rather than about what had just been typed. */}
          {problem && (
            <p className="mt-2.5 text-[12.5px] text-ink-2" data-testid="buy-problem">
              {problem}
            </p>
          )}

          {/* The venue sells these in whole units, so a round $10 usually
              buys a little under $10 of them. The row below and the
              button both show the real cost, and this says where the rest
              went: a number that changed itself with no explanation is
              how someone decides the app took their money. */}
          {shares >= 1 && amount - cost >= 0.01 && (
            <p className="mt-2 text-[12.5px] text-ink-2" data-testid="buy-remainder">
              {usd(cost)} of your {usd(amount)} goes in. The rest stays as your money here.
            </p>
          )}

          {/* Only once there is an answer to give. Three rows of $0.00
              under an amount the market cannot fill is a payout table
              saying nothing, and it reads as the real answer. */}
          {shares >= 1 && (
            <dl className="mt-5 space-y-3 rounded-xl bg-surface-subtle px-4 py-3.5" data-testid="buy-outcome">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-[13px] text-ink-3">You put in</dt>
                <dd className="text-[14px] font-semibold text-ink tabular-numeric">{usd(cost)}</dd>
              </div>
              <div className="border-t border-hairline pt-3">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-[13px] font-medium text-ink-2">If this happens</dt>
                  <dd className="text-[16px] font-semibold text-success tabular-numeric">
                    {usd(back)}
                  </dd>
                </div>
                <p className="mt-0.5 text-right text-[12px] text-ink-3">
                  {usd(more)} more than you put in
                </p>
              </div>
              <div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-[13px] font-medium text-ink-2">If it does not</dt>
                  <dd className="text-[16px] font-semibold text-ink-2 tabular-numeric">{usd(0)}</dd>
                </div>
                <p className="mt-0.5 text-right text-[12px] text-ink-3">you lose the {usd(cost)}</p>
              </div>
            </dl>
          )}
          {/* Said after the answer, never instead of it. Somebody
              working out whether this is worth joining has earned the
              numbers first. */}
          {!ready && (
            <p className="mt-4 text-[12.5px] leading-relaxed text-ink-2" data-testid="buy-no-account">
              This is what the market is offering right now. To take it you need money in your
              markets account, which takes a minute to set up from your Rift wallet.
            </p>
          )}
          {short && (
            <p className="mt-4 text-[12.5px] leading-relaxed text-ink-2" data-testid="buy-short">
              You have {usd(available)} here, so you need{" "}
              <span className="font-semibold text-ink tabular-numeric">
                {usd(Math.max(0, amount - (available ?? 0)))}
              </span>{" "}
              more for this. Moving it across from your Rift wallet takes a moment.
            </p>
          )}
          <p className="mt-2.5 text-[12px] leading-relaxed text-ink-3">
            You can lose what you put in, and never more than that.
          </p>
          {/* This used to end "and you can cash out any time before the
              result", said on every market without checking. Measured
              against the live book, that was untrue of roughly a third
              of them, and on thirteen outcomes in a hundred and forty
              there was no buyer at any price. The sentence is now the
              book's answer for this market rather than a promise. */}
          <ExitNote read={readExit(depth)} className="mt-2.5" />

          {err && (
            <p
              className="mt-3 flex items-start gap-2 rounded-lg bg-tint-danger px-3 py-2.5 text-[13px] text-danger"
              data-testid="buy-error"
            >
              <AlertTriangle className="mt-px h-4 w-4 flex-shrink-0" aria-hidden="true" />
              {err}
            </p>
          )}
        </>
      )}
    </SideSheet>
  );
}
