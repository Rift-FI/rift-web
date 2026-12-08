/**
 * Money, in words.
 *
 * Everything on these screens that answers "am I up or down" and
 * "how do I get out" lives here, once, because the list, the market page
 * and the account page all have to answer them the same way.
 *
 * The register is set by what the audience can be assumed to know. Among
 * Nigerian adults, 16% recognise the word "shares" and 3% "unit trust";
 * in Kenya, better than a quarter of adults cannot correctly read a
 * standard mobile money transaction-cost message. So: no shares, no
 * prices per share, no cents, no sign glyphs carrying meaning on their
 * own. Up and down are words. Amounts are dollars.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { AlertTriangle, Check, ChevronRight, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, SideSheet } from "@/v2/ui";
import { OrderRejected } from "@/v2/lib/hyperliquid/outcomes";
import {
  quoteSell,
  useBook,
  useCashOut,
  type Position,
} from "@/v2/lib/hyperliquid/use-markets";
import { chancePct, movement, shortTitle, usd } from "./format";

/* ── up or down ───────────────────────────────────────────────────── */

const TONE: Record<string, string> = {
  up: "text-success",
  down: "text-danger",
  flat: "text-ink-2",
};

/**
 * "Up $4.40".
 *
 * A word and an amount, never a bare "+$4.40": colour alone is not a
 * signal, and a leading sign next to a dollar reads as punctuation.
 */
export function UpDown({
  pnl,
  className,
}: {
  pnl: number | undefined;
  className?: string;
}) {
  const m = movement(pnl);
  if (!m) return null;
  return (
    <span
      data-testid="updown"
      data-tone={m.tone}
      className={cn("font-semibold tabular-numeric", TONE[m.tone], className)}
    >
      {m.tone === "flat" ? "Even" : `${m.word === "up" ? "Up" : "Down"} ${m.amount}`}
    </span>
  );
}

/**
 * The sentence under a total: what went in, and where it stands.
 *
 * `value` names the subject. Without it the note sits next to the amount
 * it is talking about and "You put in $14.00" is unambiguous. With it,
 * the note sits under a headline that also includes money NOT in a market
 * -- where "You put in $23.00. You are up $1.20." under a balance of
 * $65.40 reads as a claim about the $65.40.
 */
export function MoneyNote({
  cost,
  pnl,
  value,
  className,
  testId,
}: {
  cost: number;
  pnl: number | undefined;
  value?: number;
  className?: string;
  testId?: string;
}) {
  const m = movement(pnl);
  const tail =
    m === null ? (
      "What it is worth now is not available."
    ) : m.tone === "flat" ? (
      "You are even."
    ) : (
      <>
        You are{" "}
        <span className={cn("font-semibold tabular-numeric", TONE[m.tone])}>
          {m.word} {m.amount}
        </span>
        .
      </>
    );
  return (
    // A span, not a paragraph: this sits inside the link on the list
    // screen, where a block-level child would be invalid markup.
    <span className={cn("block text-[13px] leading-relaxed text-ink-2", className)} data-testid={testId}>
      {value === undefined ? (
        <>
          You put in <span className="font-medium text-ink tabular-numeric">{usd(cost)}</span>.{" "}
        </>
      ) : (
        <>
          You put <span className="font-medium text-ink tabular-numeric">{usd(cost)}</span> on
          markets, worth <span className="font-medium text-ink tabular-numeric">{usd(value)}</span>{" "}
          now.{" "}
        </>
      )}
      {tail}
    </span>
  );
}

/* ── one position ─────────────────────────────────────────────────── */

/**
 * A position, with the way out printed on it.
 *
 * The exit is a primary button on the row carrying the money it returns,
 * which is what every sportsbook and Kalshi do, rather than something
 * reached by opening the market, finding a toggle and typing a quantity.
 * Robinhood makes you close in contracts even if you bought in dollars;
 * that is the trap this avoids.
 */
export function PositionRow({
  position,
  onCashOut,
  testId,
}: {
  position: Position;
  onCashOut: () => void;
  testId?: string;
}) {
  const title = position.market ? shortTitle(position.market.title) : null;
  /**
   * The row is the way to the market it is about.
   *
   * It was not, and that was a dead end with money in it: somebody with
   * a position landed on this screen, saw the market named, and had
   * nowhere to tap. The chart, the chance over time and everything else
   * about the question live one route away at /app/events/<key>, and the
   * only other door to it was the browse list -- find your own market
   * again among everybody else's.
   *
   * The button stays outside the link. A button inside an anchor is
   * invalid markup and, worse here, puts "leave this position" and "look
   * at this position" inside one target.
   */
  const to = position.market ? `/app/events/${position.market.key}` : null;
  const facts = (
    <>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14.5px] font-medium text-ink">{position.label}</p>
        {title && <p className="mt-0.5 truncate text-[12.5px] text-ink-3">{title}</p>}
      </div>
      <div className="flex flex-shrink-0 items-start gap-1.5 text-right">
        <div>
          <p className="text-[16px] font-semibold leading-none text-ink tabular-numeric">
            {usd(position.value)}
          </p>
          <p className="mt-1 text-[12px] text-ink-3">worth about</p>
        </div>
        {to && (
          <ChevronRight
            className="mt-0.5 h-4 w-4 flex-shrink-0 text-ink-3"
            aria-hidden="true"
          />
        )}
      </div>
    </>
  );
  return (
    <div
      className="rounded-xl border border-hairline bg-card px-4 py-3.5"
      data-testid={testId ?? `position-${position.outcome}-${position.side}`}
    >
      {to ? (
        <Link
          to={to}
          className="flex items-start justify-between gap-3"
          data-testid={`position-open-${position.outcome}-${position.side}`}
        >
          {facts}
        </Link>
      ) : (
        <div className="flex items-start justify-between gap-3">{facts}</div>
      )}
      <div className="mt-3 flex items-center justify-between gap-3">
        <MoneyNote cost={position.cost} pnl={position.pnl} className="min-w-0 flex-1" />
        <Button
          size="sm"
          variant="secondary"
          onClick={onCashOut}
          data-testid={`cash-out-${position.outcome}-${position.side}`}
        >
          Cash out
        </Button>
      </div>
    </div>
  );
}

/**
 * Where you stand, on the page about the thing you stand in.
 *
 * PositionRow is a line in a list and reads like one. The market page is
 * not a list: a person arrives there because they have money on this one
 * question and want to see it, so the money is the headline and the rest
 * of the page is the context for it.
 *
 * The percentage is the thing a row cannot carry and the one people
 * actually compare. It is stated next to the amount, never instead of
 * it, because a percentage of a sum you cannot see is not information.
 */
export function PositionHeadline({
  position,
  onCashOut,
}: {
  position: Position;
  onCashOut: () => void;
}) {
  const m = movement(position.pnl);
  const share =
    position.pnl !== undefined && position.cost > 0
      ? Math.abs(position.pnl / position.cost) * 100
      : undefined;
  return (
    <section
      className="rounded-xl border border-hairline bg-card px-5 py-5"
      data-testid={`position-headline-${position.outcome}-${position.side}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-medium text-ink-3">Your money on this</p>
          <p className="mt-2 text-[34px] font-semibold leading-none tracking-[-0.025em] text-ink tabular-numeric">
            {usd(position.value)}
          </p>
          <p className="mt-2 text-[13.5px] text-ink-2">
            {m === null ? (
              "What it is worth now is not available."
            ) : m.tone === "flat" ? (
              "Even on what you put in."
            ) : (
              <>
                <span className={cn("font-semibold tabular-numeric", TONE[m.tone])}>
                  {m.word === "up" ? "Up" : "Down"} {m.amount}
                </span>
                {share !== undefined && (
                  <span className={cn("tabular-numeric", TONE[m.tone])}>
                    {" "}
                    ({share < 10 ? share.toFixed(1) : Math.round(share)}%)
                  </span>
                )}{" "}
                on what you put in.
              </>
            )}
          </p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={onCashOut}
          data-testid={`cash-out-${position.outcome}-${position.side}`}
        >
          Cash out
        </Button>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-hairline pt-4">
        <div className="min-w-0">
          <dt className="text-[11.5px] text-ink-3">You put in</dt>
          <dd className="mt-1 text-[14px] font-semibold text-ink tabular-numeric">
            {usd(position.cost)}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11.5px] text-ink-3">Backing</dt>
          <dd className="mt-1 truncate text-[14px] font-semibold text-ink">
            {position.choiceLabel}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11.5px] text-ink-3">Chance now</dt>
          <dd className="mt-1 text-[14px] font-semibold text-ink tabular-numeric">
            {chancePct(position.mark)}
          </dd>
        </div>
      </dl>
    </section>
  );
}

/* ── getting out of one ───────────────────────────────────────────── */

/**
 * Sell one position back.
 *
 * No quantity field and no price field. Someone who wants out wants out,
 * and every box between them and the money makes leaving feel like an
 * expert manoeuvre. The number on the button is what the book will
 * actually pay, walked level by level, because the mark shown elsewhere
 * is the middle of the book and a sale pays the near side.
 */
export function CashOutSheet({
  owner,
  position,
  onClose,
}: {
  owner: string;
  position: Position | null;
  onClose: () => void;
}) {
  const { data: depth } = useBook(position?.sideInfo?.coin);
  const { cashOut, isPending, error, reset } = useCashOut(owner);
  const [done, setDone] = useState<number | null>(null);

  useEffect(() => {
    if (!position) return;
    setDone(null);
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position]);

  const size = position ? Math.floor(position.size) : 0;
  const quote = useMemo(
    () => (depth && size >= 1 ? quoteSell(depth.bids, size) : null),
    [depth, size],
  );
  const partial = !!quote && quote.filled < size - 1e-9;
  // The row above said "worth about $16.76" and this sheet is about to
  // offer $12.00. Two numbers with no account of the difference is the
  // single most reported confusion with this kind of product, so when the
  // gap is more than rounding, it gets a sentence.
  const thin =
    !!quote && position?.value !== undefined && quote.proceeds < position.value * 0.98;

  async function submit() {
    if (!position || !quote) return;
    try {
      await cashOut({
        outcome: position.outcome,
        side: position.side,
        size: quote.filled,
        floor: quote.worst,
      });
      setDone(quote.proceeds);
    } catch {
      /* surfaced below */
    }
  }

  const err = error
    ? error instanceof OrderRejected
      ? "The market would not take that. Prices move quickly here, so try again."
      : error instanceof Error
        ? error.message
        : "Something went wrong."
    : null;

  return (
    <SideSheet
      open={!!position}
      onClose={onClose}
      title="Cash out"
      description={position?.label}
      testId="cash-out-sheet"
      footer={
        done === null ? (
          <Button
            block
            size="lg"
            disabled={!quote || isPending}
            onClick={() => void submit()}
            data-testid="cash-out-confirm"
          >
            {isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Cashing out
              </>
            ) : quote ? (
              `Cash out ${usd(quote.proceeds)}`
            ) : (
              "Cash out"
            )}
          </Button>
        ) : undefined
      }
    >
      {done !== null ? (
        <div className="py-2 text-center" data-testid="cash-out-done">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-tint-success">
            <Check className="h-5 w-5 text-success" strokeWidth={2.2} aria-hidden="true" />
          </span>
          <p className="mt-3 text-[15px] font-medium text-ink">
            Done. {usd(done)} is back in your money here.
          </p>
          <p className="mt-1 text-[13px] text-ink-3">
            You can put it somewhere else, or take it out to your Rift wallet.
          </p>
          <Button variant="secondary" className="mt-4" onClick={onClose}>
            Done
          </Button>
        </div>
      ) : !quote ? (
        <p className="text-[14px] leading-relaxed text-ink-2" data-testid="cash-out-nobody">
          Nobody is buying this right now. Try again in a minute, or wait for the result and get
          paid then.
        </p>
      ) : (
        <>
          <dl className="space-y-2.5 rounded-xl bg-surface-subtle px-4 py-3.5">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-[13px] text-ink-3">You put in</dt>
              <dd className="text-[13.5px] font-semibold text-ink tabular-numeric">
                {usd(position?.cost)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-[13px] text-ink-3">Worth about now</dt>
              <dd className="text-[13.5px] font-semibold text-ink tabular-numeric">
                {usd(position?.value)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-t border-hairline pt-2.5">
              <dt className="text-[13px] font-medium text-ink-2">You get</dt>
              <dd className="text-[15px] font-semibold text-ink tabular-numeric">
                {usd(quote.proceeds)}
              </dd>
            </div>
          </dl>

          {thin && (
            <p className="mt-3 text-[12.5px] leading-relaxed text-ink-2" data-testid="cash-out-thin">
              Buyers are offering less than it is worth, because not many people are trading this
              one right now. You can wait and try again later, or hold on for the result.
            </p>
          )}

          {partial && (
            <p className="mt-3 text-[12.5px] leading-relaxed text-ink-2" data-testid="cash-out-partial">
              Buyers will only take part of this right now. The rest stays in the market, and you
              can come back for it.
            </p>
          )}

          <p className="mt-3 text-[12.5px] leading-relaxed text-ink-3">
            Once you cash out, the result does not change what you get.
          </p>

          {err && (
            <p
              className="mt-3 flex items-start gap-2 rounded-lg bg-tint-danger px-3 py-2.5 text-[13px] text-danger"
              data-testid="cash-out-error"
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
