/**
 * One market.
 *
 * The screen answers four questions in the order someone actually asks
 * them: where do I stand if I am already in, what is being decided, what
 * has the market thought lately, and what do I want to do about it.
 *
 * YOU BACK AN ANSWER. YOU NEVER BET AGAINST ONE. The venue sells both
 * sides of every outcome, so this page used to render a three-way
 * football match as three cards and six buttons, two of them reading
 * "Not Villarreal CF", and the rate decision market as a button reading
 * "Not No change". Backing against a named answer is the venue's
 * symmetry, not a thing a first-time investor needs, and on a
 * three-way market it is the same bet as backing the other two. The
 * buyable list now comes from the model (see Answer in outcomes.ts) and
 * every row here is one tap towards one confirm screen.
 */
import { useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { ChevronRight, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, Page, PageHeader, Skeleton } from "@/v2/ui";
import type { Answer } from "@/v2/lib/hyperliquid/outcomes";
import {
  positionsIn,
  RANGES,
  useCandles,
  useMarket,
  usePositions,
  windowFor,
  type Position,
  type RangeId,
} from "@/v2/lib/hyperliquid/use-markets";
import { useSafeAddress, useTradingKey } from "@/v2/lib/hyperliquid/use-hyperliquid";
import { needsBackup, needsTerms } from "@/v2/lib/hyperliquid/trading-key";
import { categoryOpen, marketsOpen } from "@/v2/lib/hyperliquid/flag";
import { EventChart, Segmented } from "./chart";
import { CATEGORY_LOOK, hueFor, hueForLabel, logoFor, symbolOf, type Hue } from "./icons";
import { ExitBadge, useExitRead } from "./exit-badge";
import { CashOutSheet, PositionHeadline } from "./money";
import { BuySheet } from "./ticket";
import { AddMoneySheet } from "./transfer";
import {
  chancePct,
  chanceShort,
  deadline,
  isClosed,
  leadAnswer,
  splitTitle,
  until,
  usd,
} from "./format";

/* ── one answer ───────────────────────────────────────────────────── */

/**
 * A row you can put money on.
 *
 * The whole row is the control. It used to be a header with a bar, a
 * "tap to chart" hint, and a pair of coloured buttons carrying a price in
 * cents; four targets and two units for one decision. The chance is the
 * only number on the row, because it is the only one that means anything
 * before an amount has been chosen.
 */
function AnswerRow({
  answer,
  held,
  hue,
  onPick,
}: {
  answer: Answer;
  held: number;
  hue: Hue;
  onPick: () => void;
}) {
  const pct = Math.min(100, Math.max(0, (answer.chance ?? 0) * 100));
  // Per answer, not per market: a ten team field can have a favourite
  // with a real book and nine longshots nobody will buy back, and one
  // label over the lot of them would be wrong nine times.
  const exit = useExitRead(answer.side.coin);
  return (
    <button
      type="button"
      onClick={onPick}
      data-testid={`answer-${answer.outcome}-${answer.side.side}`}
      className="group block w-full cursor-pointer rounded-xl border border-hairline bg-card px-4 py-3.5 text-left transition-colors duration-150 hover:border-hairline-strong"
    >
      <span className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className={cn("h-2.5 w-2.5 flex-shrink-0 rounded-full", hue.dot)}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14.5px] font-medium text-ink">{answer.label}</span>
          {held >= 1 && (
            <span className={cn("mt-0.5 block text-[12px] font-medium", hue.text)}>
              you have money on this
            </span>
          )}
          <ExitBadge read={exit} quiet className="mt-1.5" />
        </span>
        <span className="flex-shrink-0 text-right">
          <span className="block text-[16px] font-semibold leading-none text-ink tabular-numeric">
            {chanceShort(answer.chance)}
          </span>
          <span className="mt-1 block text-[11px] text-ink-3">chance</span>
        </span>
        <ChevronRight
          className="h-4 w-4 flex-shrink-0 text-ink-3 transition-transform duration-150 group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </span>
      {/* The bar is the reason the list reads before the numbers do;
          dropping it here made the detail page harder than the list. */}
      <span
        aria-hidden="true"
        className="mt-2.5 block h-1 w-full overflow-hidden rounded-full bg-surface-subtle"
      >
        <span
          className={cn("block h-full rounded-full transition-[width] duration-300", hue.bar)}
          style={{ width: pct + "%" }}
        />
      </span>
    </button>
  );
}

/* ── the screen ───────────────────────────────────────────────────── */

function MarketScreen() {
  const { key } = useParams<{ key: string }>();
  const owner = useSafeAddress();
  const { data: tradingKey, isLoading: keyLoading } = useTradingKey(owner);
  const { market, isLoading } = useMarket(key);
  const { positions } = usePositions(owner);
  const [picked, setPicked] = useState<Answer | null>(null);
  const [leaving, setLeaving] = useState<Position | null>(null);
  // Both controls only ever appear once there is a position, so their
  // defaults are also what somebody browsing silently gets.
  const [range, setRange] = useState<RangeId | undefined>(undefined);
  const [money, setMoney] = useState(false);
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();

  const mine = positionsIn(positions, market);
  // Same moment the countdown badge names. A fixture carries a kick-off
  // in startsAt and an expiry far behind it in closesAt, so reading them
  // in the other order asked for a month of history on a match that is
  // decided tonight, and the axis came back labelled in dates.
  const when = market ? deadline(market) : undefined;
  // The line follows what you already hold, else the leading answer. It
  // used to be a row you tapped to re-plot, which is a control that only
  // moves a line.
  const lead = market ? leadAnswer(market) : undefined;
  const shownSide = mine.mine[0]?.sideInfo ?? lead?.side;
  const shownLabel = mine.mine[0]?.label ?? lead?.label ?? "";
  const win = windowFor(when);
  // The position the chart is actually about. shownSide prefers what is
  // held, so this is normally mine.mine[0] -- but it is matched rather
  // than assumed, because charting one answer while measuring another
  // would be the worst kind of wrong: quietly plausible.
  const held = mine.mine.find(
    (p) => p.outcome === shownSide?.outcome && p.side === shownSide?.side,
  );
  // Which tab to light up before anybody has pressed one. The automatic
  // window is still what is drawn; this only names it.
  const autoRange: RangeId =
    win.ms <= 24 * 60 * 60 * 1000 ? "day" : win.ms <= 7 * 24 * 60 * 60 * 1000 ? "week" : "month";
  const { data: bars, isLoading: barsLoading } = useCandles(shownSide?.coin, when, range);
  // The line takes the colour of the answer it is the chance of, so the
  // chart and the row below it are visibly about the same thing.
  const shownIndex =
    market?.answers.findIndex(
      (a) => a.outcome === shownSide?.outcome && a.side.side === shownSide?.side,
    ) ?? -1;
  const shownHue =
    market && shownIndex >= 0 ? hueFor(market.answers, shownIndex) : hueForLabel(shownLabel);

  if (isLoading && !market) {
    return (
      <Page width="narrow">
        <Skeleton className="h-8 w-2/3 rounded-lg" />
        <Skeleton className="mt-4 h-[260px] w-full rounded-xl" />
        <Skeleton className="mt-4 h-[120px] w-full rounded-xl" />
      </Page>
    );
  }

  // A withheld category is not listed, so a link naming one lands on
  // exactly the screen an unknown key does. Nothing here says which of
  // the two it was, which is the right amount to say.
  if (!market || !categoryOpen(market.category)) {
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

  const look = CATEGORY_LOOK[market.category];
  const symbol = symbolOf(market.fields);
  const logo = logoFor(symbol);
  const { eyebrow, headline } = splitTitle(market.title);
  const closes = until(deadline(market));
  const closed = isClosed(market);
  const closesAt = deadline(market);
  const soon =
    closesAt !== undefined && closesAt > Date.now() && closesAt - Date.now() < 2 * 60 * 60 * 1000;
  const headline2Way =
    market.answers.length === 2 && market.answers.every((a) => /^(yes|no)$/i.test(a.label.trim()));
  const shownChance =
    market.answers.find(
      (a) => a.outcome === shownSide?.outcome && a.side.side === shownSide?.side,
    )?.chance ??
    mine.mine[0]?.mark ??
    lead?.chance;

  /**
   * Tapping an answer opens the ticket for anybody who does not have an
   * account yet.
   *
   * It used to bounce them straight to the signup screen, which answered
   * a question nobody had asked yet. The one thing somebody is weighing
   * at that moment -- put in ten dollars, get what back -- comes
   * entirely from the public price, so there is no reason to charge an
   * account for it. The ticket shows the numbers and its button asks for
   * whatever is missing.
   *
   * An account that already exists but is unfinished is a different
   * person entirely, and still goes to the screen that finishes it. Its
   * money is already on the line, so "here are some numbers" is the
   * wrong thing to say to it.
   */
  function pick(answer: Answer) {
    // The key lives in IndexedDB, so the lookup is milliseconds -- but
    // "undefined because still reading" and "null because absent" are not
    // the same answer, and treating the first as the second would offer
    // to open an account to somebody who already has one.
    if (keyLoading) return;
    // Never shown the risks, or a phrase never written down. The second
    // is the one that matters most: the money is already there and
    // losing this device would end it.
    if (tradingKey && (needsTerms(tradingKey) || needsBackup(tradingKey))) {
      toAccount();
      return;
    }
    setPicked(answer);
  }

  /** No account, never shown the risks, or a phrase never written down. */
  function toAccount() {
    navigate("/app/events/account?next=" + encodeURIComponent(`/app/events/${market!.key}`));
  }

  return (
    <Page width="narrow">
      <PageHeader title={headline} back="/app/events" />

      <div className="mb-4 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3">
        {/* The category chip carries its hue so the detail screen is
            recognisably the same thing as the card that got here. */}
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium",
            look.bg,
            look.fg,
          )}
        >
          {/* The asset's logo where there is one, the category's glyph
              otherwise. No monogram here: the chip prints the symbol as
              text already, so a monogram beside it would say it twice. */}
          {logo ? (
            <img src={logo} alt="" className="h-[14px] w-[14px] rounded-full" />
          ) : (
            <look.Icon className="h-[13px] w-[13px]" strokeWidth={2} aria-hidden="true" />
          )}
          {symbol ?? market.category}
        </span>
        {eyebrow && (
          <span className="rounded-full border border-hairline bg-card px-2.5 py-1">{eyebrow}</span>
        )}
        {closes && (
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1",
              soon
                ? "bg-hue-amber-tint font-medium text-hue-amber"
                : "border border-hairline bg-card",
            )}
          >
            <Clock className="h-[13px] w-[13px]" strokeWidth={2} aria-hidden="true" />
            {closed ? "Closed" : `Closes in ${closes}`}
          </span>
        )}
      </div>

      {/* Where you stand, first, and the way out printed on it. */}
      {mine.mine.length > 0 && (
        <div className="mb-4 space-y-2.5" data-testid="market-position">
          {mine.mine.map((p) => (
            <PositionHeadline
              key={`${p.outcome}-${p.side}`}
              position={p}
              onCashOut={() => setLeaving(p)}
            />
          ))}
        </div>
      )}

      {shownSide && (
        <>
          {/* The headline number only earns its place on a market whose
              answers are its own yes and no, where it IS the market's one
              number. On a market with named answers every row below
              already carries its own chance next to its own name, and a
              big copy of the leading one on top just says it twice. */}
          {headline2Way && (
            <div className="mb-3">
              <p className="text-[34px] font-semibold leading-none tracking-[-0.02em] text-ink tabular-numeric">
                {chancePct(shownChance)}
              </p>
              <p className="mt-1.5 text-[13.5px] text-ink-2">
                is the chance of <span className="font-medium text-ink">{shownLabel}</span>
              </p>
            </div>
          )}
          {/* Two readings of one line, offered only to somebody with
              money on it. "The market" is the chance; "My money" is the
              same bars times the shares held, against what was paid. */}
          {held && (
            <div className="mb-2.5">
              <Segmented
                block
                options={[
                  { id: "market", label: "The market" },
                  { id: "money", label: "My money" },
                ]}
                value={money ? "money" : "market"}
                onChange={(id) => setMoney(id === "money")}
                testId="chart-modes"
                idPrefix="chart-mode"
              />
            </div>
          )}
          <EventChart
            rows={bars}
            loading={barsLoading}
            intraday={
              range ? range === "day" : win.interval === "1m" || win.interval === "15m"
            }
            subject={
              held && money ? `Your money on ${shownLabel}` : `The chance of ${shownLabel}`
            }
            hueVar={shownHue.cssVar}
            mode={
              held && money
                ? { kind: "money", size: held.size, cost: held.cost }
                : { kind: "chance" }
            }
            ranges={held ? RANGES : undefined}
            range={held ? (range ?? autoRange) : undefined}
            onRange={held ? (id) => setRange(id as RangeId) : undefined}
          />
          {held && money && (
            <p
              className="mt-2 px-1 text-[12px] leading-relaxed text-ink-3"
              data-testid="market-chart-note"
            >
              The solid line is what your money on {shownLabel} is worth as the chance moves. The
              dashed line is the {usd(held.cost)} you put in, so the gap between them is where you
              stand. Further back than the day you bought, it is what the same holding would have
              been worth.
            </p>
          )}
        </>
      )}

      {closed ? (
        <p className="mt-4 rounded-xl border border-hairline bg-card px-4 py-5 text-center text-[13.5px] text-ink-2">
          This market has closed. If you backed the right answer, the money arrives on its own.
        </p>
      ) : (
        <>
          <h2 className="mb-2.5 mt-5 text-[13px] font-semibold text-ink-2">
            {market.answers.length > 2 ? "Put your money on one" : "What do you think?"}
          </h2>
          <div className="space-y-2.5">
            {market.answers.map((a, i) => (
              <AnswerRow
                key={`${a.outcome}-${a.side.side}`}
                answer={a}
                hue={hueFor(market.answers, i)}
                held={positions.find((p) => p.outcome === a.outcome && p.side === a.side.side)?.size ?? 0}
                onPick={() => pick(a)}
              />
            ))}
          </div>
          <p className="mt-4 text-center text-[12px] leading-relaxed text-ink-3">
            You can only lose what you put in. Getting out before the result needs somebody
            buying, so some answers are easier to leave than others.
          </p>
        </>
      )}

      <BuySheet
        market={market}
        answer={picked}
        owner={owner}
        ready={!!tradingKey && !needsTerms(tradingKey) && !needsBackup(tradingKey)}
        onOpenAccount={toAccount}
        onAddMoney={() => setAdding(true)}
        onClose={() => setPicked(null)}
      />
      {/* Adding money happens here rather than a screen away: somebody
          mid-ticket who is short by a dollar should not have to leave
          the answer they were looking at to fix it. */}
      <AddMoneySheet owner={owner} open={adding} onClose={() => setAdding(false)} />
      <CashOutSheet owner={owner} position={leaving} onClose={() => setLeaving(null)} />
    </Page>
  );
}

export default function MarketRoute() {
  if (!marketsOpen()) return <Navigate to="/app" replace />;
  return <MarketScreen />;
}
