/**
 * Price history for one outcome side, as a chance.
 *
 * The series is a probability, so the axis is a percentage and the scale
 * is pinned to the slice of 0–100% the data actually visits. Letting
 * lightweight-charts autoscale a 2–4% market filled the card with noise;
 * forcing the full 0–100% flattened every market into a straight line.
 *
 * Line by default, candles on request. A prediction market's intraday
 * high and low are real, so the candles are not decoration -- but most
 * people reading "will this happen" want the shape, not the wicks.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  LineType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";
import { cn } from "@/lib/utils";
import type { BookLevel, Candle } from "@/v2/lib/hyperliquid/outcomes";
import type { ChartRange } from "@/v2/lib/hyperliquid/use-markets";
import { cents, usd } from "./format";

const SERIES = { light: "#2a78d6", dark: "#3987e5" };

function palette() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fb: string) => css.getPropertyValue(name).trim() || fb;
  const dark = document.documentElement.classList.contains("dark");
  return {
    text: v("--color-ink-3", dark ? "#93a1a4" : "#566265"),
    grid: v("--color-hairline", dark ? "#263133" : "#e3e7e8"),
    // Polarity, not identity: up/down is the one place a status colour is
    // the right answer, because every trading chart already uses it.
    up: v("--color-success", dark ? "#4cc38a" : "#1d7a4c"),
    down: v("--color-danger", dark ? "#f07a6e" : "#b42318"),
    line: dark ? SERIES.dark : SERIES.light,
  };
}

function useDark() {
  const [dark, setDark] = useState(
    () => typeof document !== "undefined" && document.documentElement.classList.contains("dark"),
  );
  useEffect(() => {
    const el = document.documentElement;
    const obs = new MutationObserver(() => setDark(el.classList.contains("dark")));
    obs.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

/** Chances read as whole percents; a third decimal is book noise. */
const pct = (v: number) => (v * 100).toFixed(v < 0.1 || v > 0.9 ? 1 : 0) + "%";



function Plot({ rows, candles, range }: { rows: Candle[]; candles: boolean; range: ChartRange }) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Line" | "Candlestick"> | null>(null);
  const dark = useDark();
  // The chart is built once; the tick formatter closes over this rather
  // than over `range`, so switching range does not need a rebuild.
  const rangeRef = useRef(range);
  rangeRef.current = range;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const p = palette();
    const c = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: p.text,
        fontSize: 11,
        fontFamily: "inherit",
        attributionLogo: false,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: p.grid, style: LineStyle.Solid } },
      rightPriceScale: { borderVisible: false, entireTextOnly: true, scaleMargins: { top: 0.14, bottom: 0.12 } },
      leftPriceScale: { visible: false },
      timeScale: {
        borderVisible: false,
        fixLeftEdge: true,
        fixRightEdge: true,
        lockVisibleTimeRangeOnResize: true,
        timeVisible: true,
        secondsVisible: false,
        /**
         * One format per axis. Left to itself the library mixes them and
         * prints "2 · 4 · 6 · 18:44" -- three bare day numbers and a
         * clock, which nobody can read as a timeline. Intraday gets
         * clocks, everything longer gets dates, and never both.
         */
        tickMarkFormatter: (time: number) => {
          const d = new Date(time * 1000);
          return rangeRef.current === "1H" || rangeRef.current === "6H" || rangeRef.current === "1D"
            ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
            : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
        },
      },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: p.text, width: 1, style: LineStyle.Dotted, labelVisible: true },
        horzLine: { color: p.text, width: 1, style: LineStyle.Dotted, labelVisible: true },
      },
      localization: { priceFormatter: pct },
      handleScroll: false,
      handleScale: false,
    });
    chart.current = c;
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
    };
  }, []);

  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    const p = palette();
    if (series.current) {
      c.removeSeries(series.current);
      series.current = null;
    }
    if (!rows.length) return;

    const bars = [...rows].sort((a, z) => a.t - z.t);
    // Pad the visited band so a flat market is a line in the middle of the
    // card, not a line welded to the top edge.
    const vals = bars.flatMap((b) => [b.h, b.l]);
    const lo = Math.max(0, Math.min(...vals) - 0.02);
    const hi = Math.min(1, Math.max(...vals) + 0.02);
    const autoscale = () => ({ priceRange: { minValue: lo, maxValue: hi } });
    const fmt = { priceFormat: { type: "custom" as const, formatter: pct, minMove: 0.001 } };

    if (candles) {
      const s = c.addCandlestickSeries({
        upColor: p.up,
        downColor: p.down,
        borderUpColor: p.up,
        borderDownColor: p.down,
        wickUpColor: p.up,
        wickDownColor: p.down,
        autoscaleInfoProvider: autoscale,
        ...fmt,
      });
      s.setData(
        bars.map((b) => ({ time: (b.t / 1000) as Time, open: b.o, high: b.h, low: b.l, close: b.c })),
      );
      series.current = s;
    } else {
      const s = c.addLineSeries({
        color: p.line,
        lineWidth: 2,
        lineType: LineType.Curved,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerRadius: 3,
        autoscaleInfoProvider: autoscale,
        ...fmt,
      });
      s.setData(bars.map((b) => ({ time: (b.t / 1000) as Time, value: b.c })));
      series.current = s;
    }
    c.timeScale().fitContent();
  }, [rows, candles, dark]);

  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    const p = palette();
    c.applyOptions({
      layout: { textColor: p.text },
      grid: { horzLines: { color: p.grid, style: LineStyle.Solid } },
    });
  }, [dark]);

  return <div ref={host} className="absolute inset-0" data-testid="event-chart-plot" />;
}

/**
 * What the chart shows when there is nothing to chart.
 *
 * A third of priced markets on the venue have a live book and no trades
 * at all, so "no price history yet" is the most common thing this card
 * would ever say -- a shrug, in the largest element on the screen, about
 * a market someone can buy right now.
 *
 * The book is the answer. It always exists for a priced market, it is
 * what the person is about to transact against, and two prices with the
 * money behind them beat an empty rectangle.
 */
function LiveBook({ book }: { book?: { bids: BookLevel[]; asks: BookLevel[] } }) {
  const ask = book?.asks[0];
  const bid = book?.bids[0];
  const depth = (ls?: BookLevel[]) => (ls ?? []).reduce((n, l) => n + l.px * l.sz, 0);
  if (!ask && !bid) {
    return (
      <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-[13px] text-ink-3">
        No trades yet, and nothing on offer right now.
      </p>
    );
  }
  return (
    <div className="absolute inset-0 flex flex-col justify-center px-5" data-testid="event-book">
      <p className="text-[12.5px] text-ink-3">Not traded yet. This is the market right now.</p>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-tint-success px-4 py-3">
          <p className="text-[12px] font-medium text-success/80">Buy at</p>
          <p className="mt-0.5 text-[22px] font-semibold leading-none text-success tabular-numeric">
            {cents(ask?.px)}
          </p>
          <p className="mt-1.5 text-[11.5px] text-success/80">{usd(depth(book?.asks), 0)} on offer</p>
        </div>
        <div className="rounded-lg bg-tint-danger px-4 py-3">
          <p className="text-[12px] font-medium text-danger/80">Sell at</p>
          <p className="mt-0.5 text-[22px] font-semibold leading-none text-danger tabular-numeric">
            {cents(bid?.px)}
          </p>
          <p className="mt-1.5 text-[11.5px] text-danger/80">{usd(depth(book?.bids), 0)} wanted</p>
        </div>
      </div>
    </div>
  );
}

export function EventChart({
  rows,
  loading,
  range,
  ranges,
  onRange,
  book,
  className,
}: {
  rows: Candle[] | undefined;
  loading: boolean;
  range: ChartRange;
  ranges: ChartRange[];
  onRange: (r: ChartRange) => void;
  book?: { bids: BookLevel[]; asks: BookLevel[] };
  className?: string;
}) {
  const [candles, setCandles] = useState(false);
  const data = useMemo(() => rows ?? [], [rows]);
  const empty = !loading && data.length < 2;

  return (
    <div className={cn("rounded-xl border border-hairline bg-card", className)} data-testid="event-chart">
      {/* Range and style pick how to draw a line. With no line to draw
          they are four dead controls above an explanation, so they go. */}
      <div className={cn("items-center justify-between gap-2 px-3 pt-3", empty ? "hidden" : "flex")}>
        <div className="inline-flex rounded-lg p-0.5 ring-1 ring-hairline" role="group" aria-label="Range">
          {ranges.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => onRange(r)}
              aria-pressed={range === r}
              data-testid={`event-range-${r}`}
              className={cn(
                "cursor-pointer rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors duration-150",
                range === r ? "bg-surface-subtle text-ink" : "text-ink-3 hover:text-ink",
              )}
            >
              {r}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-lg p-0.5 ring-1 ring-hairline" role="group" aria-label="Chart style">
          {([["line", false], ["candles", true]] as const).map(([k, on]) => (
            <button
              key={k}
              type="button"
              onClick={() => setCandles(on)}
              aria-pressed={candles === on}
              aria-label={on ? "Candles" : "Line"}
              data-testid={`event-style-${k}`}
              className={cn(
                "cursor-pointer rounded-md px-2.5 py-1 text-[12px] font-medium capitalize transition-colors duration-150",
                candles === on ? "bg-surface-subtle text-ink" : "text-ink-3 hover:text-ink",
              )}
            >
              {k}
            </button>
          ))}
        </div>
      </div>
      <div className={cn("relative w-full", empty ? "h-[170px]" : "mt-1 h-[220px] sm:h-[260px]")}>
        {empty ? (
          <LiveBook book={book} />
        ) : loading && !data.length ? (
          <div className="absolute inset-3 animate-pulse rounded-lg bg-surface-subtle" />
        ) : (
          <Plot rows={data} candles={candles} range={range} />
        )}
      </div>
    </div>
  );
}
