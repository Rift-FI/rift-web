/**
 * One market.
 *
 * The screen answers four questions in order, because that is the order
 * someone actually asks them: what is being decided, what does the market
 * think, what has it thought lately, and what do I want to do about it.
 *
 * The trade ticket deliberately takes dollars, not shares. "Put $10 on
 * yes" is a sentence; "buy 15.873 shares at 0.63" is a spreadsheet. The
 * shares are shown as the consequence of the dollars, never as the input.
 */
import { useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { AlertTriangle, Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, Page, PageHeader, SideSheet, Skeleton } from "@/v2/ui";
import type { Choice, Market } from "@/v2/lib/hyperliquid/outcomes";
import { OrderRejected } from "@/v2/lib/hyperliquid/outcomes";
import {
  quoteSpend,
  sharesHeld,
  useBook,
  useCandles,
  defaultRange,
  rangesFor,
  useMarket,
  usePositions,
  useSpotUsdc,
  useTrade,
  type ChartRange,
} from "@/v2/lib/hyperliquid/use-markets";
import { useSafeAddress, useTradingKey } from "@/v2/lib/hyperliquid/use-hyperliquid";
import { hyperliquidUnlocked } from "@/v2/lib/hyperliquid/flag";
import { EventChart } from "./chart";
import { CATEGORY_ICON } from "./icons";
import { cents, chancePct, isClosed, leadChoice, signedUsd, until, usd } from "./format";

/** Whole-dollar shortcuts. Five is the smallest amount worth a passkey prompt. */
const PRESETS = [5, 10, 25, 100];

/* ── the ticket ───────────────────────────────────────────────────── */

type Leg = { choice: Choice; side: 0 | 1 };

function legLabel(leg: Leg, market: Market): string {
  const s = leg.side === 0 ? leg.choice.yes : leg.choice.no;
  // A binary market's own side names ("Over 4.5", "Arsenal") say more than
  // "Yes" ever could, so they win where the venue supplied them.
  if (market.kind === "binary") return s.label;
  return leg.side === 0 ? leg.choice.label : "Not " + leg.choice.label;
}

function TradeSheet({
  market,
  leg,
  onClose,
  owner,
}: {
  market: Market;
  leg: Leg | null;
  onClose: () => void;
  owner: string;
}) {
  const side = leg ? (leg.side === 0 ? leg.choice.yes : leg.choice.no) : null;
  const { data: depth } = useBook(side?.coin);
  const { data: cash } = useSpotUsdc(owner);
  const { positions } = usePositions(owner);
  const trade = useTrade(owner);
  const [spend, setSpend] = useState("10");
  const [mode, setMode] = useState<"buy" | "sell">("buy");
  const [done, setDone] = useState<string | null>(null);

  // A new leg is a new ticket: carrying a half-typed amount or a success
  // banner from the last one across is how people buy the wrong thing.
  // Keyed on the leg object, which `pick` builds fresh every tap, so
  // reopening the SAME side also starts clean rather than reshowing the
  // last confirmation.
  useEffect(() => {
    if (!leg) return;
    setSpend("10");
    setMode("buy");
    setDone(null);
    trade.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leg]);

  const held = leg ? sharesHeld(positions, leg.choice.outcome, leg.side) : 0;
  const amount = Number(spend);
  const quote = useMemo(
    () => (mode === "buy" && depth ? quoteSpend(depth.asks, amount) : null),
    [depth, amount, mode],
  );
  const bid = depth?.bids[0]?.px;
  const proceeds = mode === "sell" && bid !== undefined ? held * bid : undefined;

  const shares = mode === "buy" ? Math.floor(quote?.shares ?? 0) : Math.floor(held);
  const cost = mode === "buy" ? (quote ? (shares / quote.shares) * quote.cost : 0) : 0;

  let problem: string | null = null;
  if (mode === "buy") {
    if (!spend) problem = null;
    else if (!Number.isFinite(amount) || amount <= 0) problem = "Enter an amount.";
    else if (cash !== undefined && amount > cash) problem = `You have ${usd(cash)} to spend.`;
    else if (!depth) problem = null;
    else if (!quote) problem = "Not enough on offer to fill that.";
    else if (shares < 1) problem = "Too small. Try a few dollars more.";
  } else if (held < 1) {
    problem = "Nothing to sell here.";
  } else if (bid === undefined) {
    problem = "Nobody is bidding right now.";
  }

  const canSubmit =
    !!leg && !problem && !trade.isPending && (mode === "buy" ? shares >= 1 : held >= 1 && bid !== undefined);

  async function submit() {
    if (!leg || !canSubmit) return;
    setDone(null);
    try {
      await trade.mutateAsync({
        outcome: leg.choice.outcome,
        side: leg.side,
        isBuy: mode === "buy",
        sz: mode === "buy" ? shares : Math.floor(held),
        // A buy pays up to the worst price the walk already showed the
        // user; a sell accepts a little under the bid. Both are bounded, so
        // a book that moves between tap and fill cannot surprise them.
        px: mode === "buy" ? Math.min(0.999, (quote?.worst ?? 0.999) * 1.02) : (bid ?? 0) * 0.98,
      });
      setDone(
        mode === "buy"
          ? `Bought ${shares} ${shares === 1 ? "share" : "shares"} for about ${usd(cost)}.`
          : `Sold ${Math.floor(held)} ${held === 1 ? "share" : "shares"}.`,
      );
    } catch {
      /* surfaced from trade.error below */
    }
  }

  const err = trade.error
    ? trade.error instanceof OrderRejected
      ? "The market would not fill that. Prices move fast here; try again."
      : trade.error instanceof Error
        ? trade.error.message
        : "Something went wrong."
    : null;

  return (
    <SideSheet
      open={!!leg}
      onClose={onClose}
      title={leg ? legLabel(leg, market) : ""}
      description={market.title}
      testId="trade-sheet"
      footer={
        <Button block size="lg" disabled={!canSubmit} onClick={() => void submit()} data-testid="trade-confirm">
          {trade.isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Confirming
            </>
          ) : mode === "buy" ? (
            // "Buy 16 for $9.92" leaves two bare numbers side by side and
            // invites reading the first as money too.
            shares >= 1 ? `Buy ${shares} ${shares === 1 ? "share" : "shares"} · ${usd(cost)}` : "Buy"
          ) : (
            `Sell for about ${usd(proceeds)}`
          )}
        </Button>
      }
    >
      {done ? (
        <div className="py-2 text-center" data-testid="trade-done">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-tint-success">
            <Check className="h-5 w-5 text-success" strokeWidth={2.2} aria-hidden="true" />
          </span>
          <p className="mt-3 text-[15px] font-medium text-ink">{done}</p>
          <p className="mt-1 text-[13px] text-ink-3">
            {mode === "buy" ? "Each share pays $1 if this happens." : "The cash is back in your balance."}
          </p>
          <Button variant="secondary" className="mt-4" onClick={onClose}>
            Done
          </Button>
        </div>
      ) : (
        <>
          {held >= 1 && (
            <div className="mb-4 inline-flex rounded-lg p-0.5 ring-1 ring-hairline" role="group" aria-label="Side">
              {(["buy", "sell"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  aria-pressed={mode === m}
                  data-testid={`trade-mode-${m}`}
                  className={cn(
                    "cursor-pointer rounded-md px-3 py-1.5 text-[13px] font-semibold capitalize transition-colors duration-150",
                    mode === m ? "bg-surface-subtle text-ink" : "text-ink-3 hover:text-ink",
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
          )}

          {mode === "buy" ? (
            <>
              <label htmlFor="trade-spend" className="block text-[13px] font-medium text-ink-2">
                Amount
              </label>
              <div className="mt-1.5 flex items-center rounded-xl border border-hairline bg-canvas px-4 focus-within:border-hairline-strong">
                <span className="text-[22px] font-semibold text-ink-3">$</span>
                <input
                  id="trade-spend"
                  inputMode="decimal"
                  value={spend}
                  onChange={(e) => setSpend(e.target.value.replace(/[^0-9.]/g, ""))}
                  data-testid="trade-spend"
                  className="h-14 w-full bg-transparent pl-1 text-[22px] font-semibold text-ink tabular-numeric focus:outline-none"
                />
              </div>
              <div className="mt-2.5 flex gap-2">
                {PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setSpend(String(p))}
                    data-testid={`trade-preset-${p}`}
                    className={cn(
                      "h-9 flex-1 cursor-pointer rounded-lg text-[13.5px] font-semibold transition-colors duration-150",
                      Number(spend) === p
                        ? "bg-accent-solid text-white"
                        : "border border-hairline bg-card text-ink-2 hover:text-ink",
                    )}
                  >
                    ${p}
                  </button>
                ))}
              </div>
              {cash !== undefined && (
                <p className="mt-2 text-[12.5px] text-ink-3">
                  {usd(cash)} available ·{" "}
                  <button
                    type="button"
                    onClick={() => setSpend(String(Math.floor(cash)))}
                    className="cursor-pointer font-medium text-ink-2 hover:underline"
                  >
                    Max
                  </button>
                </p>
              )}

              <dl className="mt-5 space-y-2.5 rounded-xl bg-surface-subtle px-4 py-3.5">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-[13px] text-ink-3">Shares</dt>
                  <dd className="text-[13.5px] font-semibold text-ink tabular-numeric">
                    {shares >= 1 ? shares : "—"}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-[13px] text-ink-3">Price each</dt>
                  <dd className="text-[13.5px] font-semibold text-ink tabular-numeric">
                    {quote && shares >= 1 ? cents(quote.avg) : "—"}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3 border-t border-hairline pt-2.5">
                  <dt className="text-[13px] font-medium text-ink-2">If it happens</dt>
                  <dd className="text-[14px] font-semibold text-success tabular-numeric">
                    {shares >= 1 ? usd(shares) : "—"}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-[13px] font-medium text-ink-2">If it does not</dt>
                  <dd className="text-[14px] font-semibold text-ink-2 tabular-numeric">$0.00</dd>
                </div>
              </dl>
              <p className="mt-2.5 text-[12px] leading-relaxed text-ink-3">
                You can lose what you put in, and nothing more. A small fee applies only when you
                close.
              </p>
            </>
          ) : (
            <dl className="space-y-2.5 rounded-xl bg-surface-subtle px-4 py-3.5">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-[13px] text-ink-3">You hold</dt>
                <dd className="text-[13.5px] font-semibold text-ink tabular-numeric">
                  {Math.floor(held)} shares
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-[13px] text-ink-3">Best bid</dt>
                <dd className="text-[13.5px] font-semibold text-ink tabular-numeric">{cents(bid)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 border-t border-hairline pt-2.5">
                <dt className="text-[13px] font-medium text-ink-2">You receive about</dt>
                <dd className="text-[14px] font-semibold text-ink tabular-numeric">{usd(proceeds)}</dd>
              </div>
            </dl>
          )}

          {problem && (
            <p className="mt-3 text-[13px] text-ink-2" data-testid="trade-problem">
              {problem}
            </p>
          )}
          {err && (
            <p
              className="mt-3 flex items-start gap-2 rounded-lg bg-tint-danger px-3 py-2.5 text-[13px] text-danger"
              data-testid="trade-error"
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

/* ── choice rows ──────────────────────────────────────────────────── */

function ChoiceRow({
  choice,
  held,
  onPick,
  selectable,
  selected,
  onSelect,
}: {
  choice: Choice;
  held: { yes: number; no: number };
  onPick: (leg: Leg) => void;
  selectable: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  // Symmetric by construction. The venue's own names ("Above"/"Below",
  // "Arsenal"/"Chelsea") beat Yes/No wherever it supplies them, but one
  // side named and the other left as "No" is the worst of both -- it was
  // "Arsenal" against "No", which reads as a different question.
  // Both sides take whatever the venue (or the ladder grouping) named
  // them. Re-deriving the second one as "Not <first>" overflowed the
  // button on a ladder rung and read worse than the real word anyway.
  const yesLabel = choice.yes.label || choice.label;
  const noLabel = choice.no.label || "No";
  const pct = Math.min(100, Math.max(0, (choice.chance ?? 0) * 100));
  return (
    <div
      className={cn(
        "rounded-xl border bg-card px-4 py-3.5 transition-colors duration-150",
        selected ? "border-accent-primary ring-1 ring-accent-primary" : "border-hairline",
      )}
      data-testid={`choice-${choice.outcome}`}
      data-selected={selected ? "true" : "false"}
    >
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          "block w-full text-left",
          selectable ? "cursor-pointer" : "cursor-default",
        )}
        aria-pressed={selectable ? selected : undefined}
        // On a one-option market there is nothing to switch to, so the
        // header is text rather than a control that does nothing.
        tabIndex={selectable ? 0 : -1}
      >
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium text-ink">{yesLabel}</span>
          <span className="flex-shrink-0 text-[16px] font-semibold text-ink tabular-numeric">
            {chancePct(choice.chance)}
          </span>
        </span>
        {/* The bar is the reason the list reads before the numbers do;
            dropping it here made the detail page harder than the list. */}
        <span aria-hidden="true" className="mt-2 block h-1 w-full overflow-hidden rounded-full bg-surface-subtle">
          <span
            className="block h-full rounded-full bg-accent-solid transition-[width] duration-300"
            style={{ width: pct + "%" }}
          />
        </span>
        {selectable && (
          <span className="mt-1.5 block text-[11.5px] text-ink-3">
            {selected ? "Shown on the chart" : "Tap to chart"}
          </span>
        )}
      </button>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onPick({ choice, side: 0 })}
          data-testid={`buy-yes-${choice.outcome}`}
          className="flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-tint-success px-2 text-[14px] font-semibold text-success transition-opacity duration-150 hover:opacity-80"
        >
          <span className="truncate">{yesLabel}</span>
          <span className="tabular-numeric opacity-70">{cents(choice.yes.px)}</span>
        </button>
        <button
          type="button"
          onClick={() => onPick({ choice, side: 1 })}
          data-testid={`buy-no-${choice.outcome}`}
          className="flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-tint-danger px-2 text-[14px] font-semibold text-danger transition-opacity duration-150 hover:opacity-80"
        >
          <span className="truncate">{noLabel}</span>
          <span className="tabular-numeric opacity-70">{cents(choice.no.px)}</span>
        </button>
      </div>
      {(held.yes >= 1 || held.no >= 1) && (
        <p className="mt-2.5 text-[12.5px] text-ink-3">
          You hold{" "}
          {held.yes >= 1 && (
            <span className="font-medium text-ink-2">
              {Math.floor(held.yes)} {yesLabel}
            </span>
          )}
          {held.yes >= 1 && held.no >= 1 && " and "}
          {held.no >= 1 && (
            <span className="font-medium text-ink-2">
              {Math.floor(held.no)} {noLabel}
            </span>
          )}
        </p>
      )}
    </div>
  );
}

/* ── the screen ───────────────────────────────────────────────────── */

function MarketScreen() {
  const { key } = useParams<{ key: string }>();
  const owner = useSafeAddress();
  const { data: tradingKey, isLoading: keyLoading } = useTradingKey(owner);
  const { market, isLoading } = useMarket(key);
  const { positions } = usePositions(owner);
  // Null until the market loads, because the ranges a market can offer
  // depend on when it closes and a fifteen-minute market has no week.
  const [range, setRange] = useState<ChartRange | null>(null);
  const [leg, setLeg] = useState<Leg | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const navigate = useNavigate();

  const lead = market ? leadChoice(market) : undefined;
  const shown = market?.choices.find((c) => c.outcome === focus) ?? lead;
  const deadline = market?.closesAt ?? market?.startsAt;
  const ranges = rangesFor(deadline);
  const active = range && ranges.includes(range) ? range : defaultRange(deadline);
  const { data: bars, isLoading: barsLoading } = useCandles(shown?.yes.coin, active);
  // Fetched here too, not only in the ticket: a market with no trades has
  // nothing to chart, and the book is what the card shows instead.
  const { data: depth } = useBook(shown?.yes.coin);

  if (isLoading && !market) {
    return (
      <Page width="narrow">
        <Skeleton className="h-8 w-2/3 rounded-lg" />
        <Skeleton className="mt-4 h-[260px] w-full rounded-xl" />
        <Skeleton className="mt-4 h-[120px] w-full rounded-xl" />
      </Page>
    );
  }

  if (!market) {
    return (
      <Page width="narrow">
        <PageHeader title="Market" back="/app/events" />
        <div className="rounded-xl border border-hairline bg-card px-5 py-12 text-center">
          <p className="text-[14px] text-ink-2">This market is no longer listed.</p>
          <Button variant="secondary" className="mt-3" onClick={() => navigate("/app/events")}>
            Back to markets
          </Button>
        </div>
      </Page>
    );
  }

  const Icon = CATEGORY_ICON[market.category];
  const closes = until(market.startsAt ?? market.closesAt);
  const closed = isClosed(market);
  const mine = positions.filter((p) => market.choices.some((c) => c.outcome === p.outcome));
  const myValue = mine.reduce((n, p) => n + (p.value ?? 0), 0);
  const myPnl = mine.reduce((n, p) => n + (p.pnl ?? 0), 0);
  const marked = mine.every((p) => p.pnl !== undefined);

  function pick(next: Leg) {
    // The key lives in IndexedDB, so the lookup is milliseconds -- but
    // "undefined because still reading" and "null because absent" are not
    // the same answer, and treating the first as the second would bounce
    // someone who already has an account to the signup screen.
    if (keyLoading) return;
    if (!tradingKey) {
      navigate("/app/events/account?next=" + encodeURIComponent(`/app/events/${market!.key}`));
      return;
    }
    setLeg(next);
  }

  return (
    <Page width="narrow">
      <PageHeader title={market.title} back="/app/events" />

      <div className="mb-4 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-card px-2.5 py-1 font-medium text-ink-2">
          <Icon className="h-[13px] w-[13px]" strokeWidth={1.9} aria-hidden="true" />
          {market.category}
        </span>
        {closes && (
          <span className="rounded-full border border-hairline bg-card px-2.5 py-1">
            {closed ? "Closed" : `Closes in ${closes}`}
          </span>
        )}
      </div>

      {shown && (
        <>
          <div className="mb-3 flex items-baseline gap-2.5">
            <span className="text-[34px] font-semibold leading-none tracking-[-0.02em] text-ink tabular-numeric">
              {chancePct(shown.chance)}
            </span>
            <span className="text-[13.5px] text-ink-3">
              chance{market.kind === "multi" ? ` · ${shown.label}` : ""}
            </span>
          </div>
          <EventChart
            rows={bars}
            loading={barsLoading}
            range={active}
            ranges={ranges}
            onRange={setRange}
            book={depth}
          />
        </>
      )}

      {mine.length > 0 && (
        <div
          className="mt-4 flex items-center justify-between gap-4 rounded-xl border border-hairline bg-card px-4 py-3.5"
          data-testid="market-position"
        >
          <div>
            <p className="text-[12px] font-medium text-ink-3">Your position</p>
            <p className="mt-0.5 flex items-baseline gap-2">
              <span className="text-[19px] font-semibold leading-none text-ink tabular-numeric">
                {usd(myValue)}
              </span>
              {marked && (
                <span
                  className={cn(
                    "text-[13px] font-semibold tabular-numeric",
                    myPnl >= 0 ? "text-success" : "text-danger",
                  )}
                >
                  {signedUsd(myPnl)}
                </span>
              )}
            </p>
          </div>
          <p className="text-right text-[12.5px] text-ink-3">
            {mine.map((p) => (
              <span key={`${p.outcome}-${p.side}`} className="block">
                {Math.floor(p.size)} ×{" "}
                {market.kind === "binary"
                  ? p.sideInfo?.label
                  : (p.side === 0 ? "" : "not ") + (p.choiceLabel || "option")}
              </span>
            ))}
          </p>
        </div>
      )}

      {closed ? (
        <p className="mt-4 rounded-xl border border-hairline bg-card px-4 py-5 text-center text-[13.5px] text-ink-2">
          This market has closed. Winning shares pay out automatically.
        </p>
      ) : (
        <div className="mt-4 space-y-2.5">
          {market.choices.map((c) => (
            <ChoiceRow
              key={c.outcome}
              choice={c}
              selectable={market.choices.length > 1}
              selected={market.choices.length > 1 && shown?.outcome === c.outcome}
              onSelect={() => setFocus(c.outcome)}
              held={{
                yes: sharesHeld(positions, c.outcome, 0),
                no: sharesHeld(positions, c.outcome, 1),
              }}
              onPick={pick}
            />
          ))}
        </div>
      )}

      <TradeSheet market={market} leg={leg} onClose={() => setLeg(null)} owner={owner} />
    </Page>
  );
}

export default function MarketRoute() {
  if (!hyperliquidUnlocked()) return <Navigate to="/app" replace />;
  return <MarketScreen />;
}
