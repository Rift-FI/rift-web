/**
 * How the chance has moved.
 *
 * The series is a probability, so the axis is a percentage and the scale
 * is pinned to the slice of 0 to 100% the data actually visits. Letting
 * lightweight-charts autoscale a 2 to 4% market filled the card with
 * noise; forcing the full range flattened every market into a straight
 * line.
 *
 * ONE LINE, NO CONTROLS. There used to be a line/candles switch and five
 * range buttons above this. Six controls, for an audience whose first
 * investment this is, existed because the venue publishes intervals. A
 * prediction market's intraday high and low are real, but nobody asking
 * "will this happen" wants wicks, and nobody picks a candle interval to
 * find out. The window is chosen from how long the market has left (see
 * windowFor in use-markets.ts) and the caption says which window it is,
 * because the single documented failure of this product's charts is
 * people not knowing what the number on screen is.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  LineType,
  TickMarkType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";
import { cn } from "@/lib/utils";
import type { Candle } from "@/v2/lib/hyperliquid/outcomes";

/** Used only if the hue variable is missing, which means the stylesheet
    did not load -- at which point one readable blue beats an invisible
    line. */
const SERIES = { light: "#2a78d6", dark: "#3987e5" };

/**
 * `hueVar` names the answer's own colour token, so the line is the same
 * colour as the dot on the row that was tapped to get here. It is read
 * from CSS rather than passed as a hex because the token changes with
 * the theme and the chart paints to a canvas, where a class is no use.
 */
function token(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function isDark(): boolean {
  return document.documentElement.classList.contains("dark");
}

/** Axis and gridline colours, which do not depend on the answer. */
function chrome() {
  const dark = isDark();
  return {
    text: token("--color-ink-3", dark ? "#93a1a4" : "#566265"),
    grid: token("--color-hairline", dark ? "#263133" : "#e3e7e8"),
  };
}

function lineColor(hueVar: string): string {
  return token(hueVar, isDark() ? SERIES.dark : SERIES.light);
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

/** True when the window is short enough that the axis wants clocks. */
function Plot({ rows, intraday, hueVar }: { rows: Candle[]; intraday: boolean; hueVar: string }) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Line"> | null>(null);
  const dark = useDark();
  // The chart is built once; the tick formatter closes over this rather
  // than over the prop, so a new window does not need a rebuild.
  const intradayRef = useRef(intraday);
  intradayRef.current = intraday;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const p = chrome();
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
      rightPriceScale: {
        borderVisible: false,
        entireTextOnly: true,
        scaleMargins: { top: 0.14, bottom: 0.12 },
      },
      leftPriceScale: { visible: false },
      timeScale: {
        borderVisible: false,
        fixLeftEdge: true,
        fixRightEdge: true,
        lockVisibleTimeRangeOnResize: true,
        timeVisible: true,
        secondsVisible: false,
        /**
         * A tick says either which day or which hour, never a bare number.
         *
         * Left to itself the library prints "2 · 4 · 6 · 18:44": three
         * bare day numbers and a clock, which nobody reads as a timeline.
         * Forcing one format instead printed "Dec 5 · Dec 6 · Dec 6 ·
         * Dec 7 · Dec 7 · Dec 7" on a two day window, which is worse,
         * because a repeated label looks like a broken chart. The library
         * already knows which ticks open a new day (tickMarkType 0 to 2)
         * and which sit inside one (3 and up), so each kind gets the
         * thing it is actually marking.
         */
        tickMarkFormatter: (time: number, tickMarkType: TickMarkType) => {
          const d = new Date(time * 1000);
          if (tickMarkType <= TickMarkType.DayOfMonth) {
            return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
          }
          return d.toLocaleTimeString(
            undefined,
            intradayRef.current ? { hour: "numeric", minute: "2-digit" } : { hour: "numeric" },
          );
        },
      },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: p.text, width: 1, style: LineStyle.Dotted, labelVisible: false },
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
    const s = c.addLineSeries({
      color: lineColor(hueVar),
      lineWidth: 2,
      lineType: LineType.Curved,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerRadius: 3,
      autoscaleInfoProvider: () => ({ priceRange: { minValue: lo, maxValue: hi } }),
      priceFormat: { type: "custom", formatter: pct, minMove: 0.001 },
    });
    s.setData(bars.map((b) => ({ time: (b.t / 1000) as Time, value: b.c })));
    series.current = s;
    c.timeScale().fitContent();
  }, [rows, dark, hueVar]);

  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    const p = chrome();
    c.applyOptions({
      layout: { textColor: p.text },
      grid: { horzLines: { color: p.grid, style: LineStyle.Solid } },
    });
  }, [dark, hueVar]);

  return <div ref={host} className="absolute inset-0" data-testid="event-chart-plot" />;
}

/**
 * How far back the line actually goes.
 *
 * Described from the data rather than from the window that was asked
 * for. A market minted this morning answers a request for a month with
 * four hours of bars, and a caption reading "over the last month" under
 * four hours of line is a small lie in the one place this product cannot
 * afford one.
 */
function spanOf(rows: Candle[]): string {
  if (rows.length < 2) return "";
  const ms = rows[rows.length - 1].t - rows[0].t;
  const hours = Math.round(ms / 3_600_000);
  if (hours < 2) return "over the last hour";
  if (hours < 36) return `over the last ${hours} hours`;
  const days = Math.round(hours / 24);
  if (days < 14) return `over the last ${days} days`;
  const weeks = Math.round(days / 7);
  if (weeks < 6) return `over the last ${weeks} weeks`;
  return `over the last ${Math.round(days / 30)} months`;
}

export function EventChart({
  rows,
  loading,
  subject,
  intraday,
  hueVar,
  className,
}: {
  rows: Candle[] | undefined;
  loading: boolean;
  /** Names what the line is. Never omitted: an unlabelled line is a riddle. */
  subject: string;
  intraday: boolean;
  /** The CSS variable naming the answer's hue, from `hueFor` in icons.ts. */
  hueVar: string;
  className?: string;
}) {
  const data = useMemo(() => rows ?? [], [rows]);
  const empty = !loading && data.length < 2;
  const caption = `${subject}, ${spanOf([...data].sort((a, z) => a.t - z.t))}.`;

  // A third of priced markets have a live book and no trades at all, so
  // "nothing to draw" is a normal state rather than an error. The reply
  // is the one thing the person needs to know: the chances on screen are
  // still real, they just have no history behind them. Phrased without
  // "above", because on a named-answer market the chances sit below this
  // card rather than over it.
  if (empty) {
    return (
      <div
        className={cn("rounded-xl border border-hairline bg-card px-5 py-6", className)}
        data-testid="event-chart-empty"
      >
        <p className="text-[13px] leading-relaxed text-ink-2">
          Nobody has traded this yet, so there is nothing to show over time. The chances you see
          are what the market thinks right now.
        </p>
      </div>
    );
  }

  return (
    <div
      className={cn("rounded-xl border border-hairline bg-card pt-3", className)}
      data-testid="event-chart"
    >
      <div className="relative h-[200px] w-full sm:h-[240px]">
        {loading && !data.length ? (
          <div className="absolute inset-3 animate-pulse rounded-lg bg-surface-subtle" />
        ) : (
          <Plot rows={data} intraday={intraday} hueVar={hueVar} />
        )}
      </div>
      <p className="px-5 pb-3.5 pt-1 text-[12px] text-ink-3" data-testid="event-chart-caption">
        {caption}
      </p>
    </div>
  );
}
