/**
 * How the chance has moved.
 *
 * The series is a probability, so the axis is a percentage and the scale
 * is pinned to the slice of 0 to 100% the data actually visits. Letting
 * lightweight-charts autoscale a 2 to 4% market filled the card with
 * noise; forcing the full range flattened every market into a straight
 * line.
 *
 * ONE LINE BY DEFAULT. There used to be a line/candles switch and five
 * range buttons above this. Six controls, for an audience whose first
 * investment this is, existed because the venue publishes intervals. A
 * prediction market's intraday high and low are real, but nobody asking
 * "will this happen" wants wicks, and nobody picks a candle interval to
 * find out. So browsing still gets one line over a window chosen from
 * how long the market has left (see windowFor in use-markets.ts).
 *
 * Holding changes the question. Someone with money on a market asks what
 * it has done today and what their own money is worth, and neither is
 * answerable from a month of four hour bars labelled in percent. So two
 * controls appear once there is a position and not before: a range, and
 * a switch between the market's chance and the money. The money series
 * is the same bars read in dollars -- shares times the price at the time
 * -- against a flat line at what was paid, so the gap between them IS
 * the profit, drawn rather than stated.
 *
 * The caption always says what the line is and how far back it goes,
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

/** The money axis. Cents matter here: these are small positions. */
const money = (v: number) =>
  "$" + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * What the line is measuring.
 *
 * "chance" is the market's own number and the default. "money" re-reads
 * the same bars as what a holding was worth at the time -- shares times
 * the price -- and draws what was paid for them as a flat line under it,
 * so being up or down is the gap rather than a number to be trusted.
 */
export type ChartMode =
  | { kind: "chance" }
  | { kind: "money"; size: number; cost: number };

/**
 * What to draw, worked out by whoever knows what the line means.
 *
 * Plot does not derive a series any more. It used to read Candle[] and
 * a mode, which was fine while a chart could only ever be about one
 * market; the account's own curve is not bars and has no mode, and
 * teaching this one component about both would have given it two
 * reasons to change and a branch in every effect.
 */
export interface Series {
  points: { t: number; v: number }[];
  /** The band to pin the scale to, already padded by the caller. */
  band: { lo: number; hi: number };
  /** The CSS variable naming the line colour, resolved after mount. */
  colorVar: string;
  format: (v: number) => string;
  /** The smallest move the axis should distinguish. */
  step: number;
  /** A flat line to measure against, where there is one. */
  reference?: { price: number; title: string };
}

/** True when the window is short enough that the axis wants clocks. */
function Plot({
  series: spec,
  intraday,
}: {
  series: Series;
  intraday: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Line"> | null>(null);
  const dark = useDark();
  // The chart is built once; the tick formatter closes over this rather
  // than over the prop, so a new window does not need a rebuild.
  const intradayRef = useRef(intraday);
  intradayRef.current = intraday;
  // Same trick for the axis format: switching to money must not tear the
  // chart down and rebuild it, which would flash an empty card.
  const formatRef = useRef<(v: number) => string>(pct);
  formatRef.current = spec.format;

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
      localization: { priceFormatter: (v: number) => formatRef.current(v) },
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
    if (spec.points.length < 2) return;

    const s = c.addLineSeries({
      color: token(spec.colorVar, isDark() ? SERIES.dark : SERIES.light),
      lineWidth: 2,
      lineType: LineType.Curved,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerRadius: 3,
      autoscaleInfoProvider: () => ({
        priceRange: { minValue: spec.band.lo, maxValue: spec.band.hi },
      }),
      priceFormat: { type: "custom", formatter: spec.format, minMove: spec.step },
    });
    s.setData(spec.points.map((q) => ({ time: (q.t / 1000) as Time, value: q.v })));
    // A flat line to measure against, where the series has one. The
    // distance between the two IS the number being read, which is the
    // whole reason for drawing it rather than stating it.
    if (spec.reference) {
      s.createPriceLine({
        price: spec.reference.price,
        color: chrome().text,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: spec.reference.title,
      });
    }
    series.current = s;
    c.timeScale().fitContent();
  }, [spec, dark]);

  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    const p = chrome();
    c.applyOptions({
      layout: { textColor: p.text },
      grid: { horzLines: { color: p.grid, style: LineStyle.Solid } },
    });
  }, [dark]);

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

/**
 * The one segmented control these screens use.
 *
 * Ranges, chance-or-money, worth-or-profit: three places, one thing, so
 * a person learns the control once. `block` is the difference between a
 * quiet range picker in a corner and a primary switch across the card.
 */
export function Segmented({
  options,
  value,
  onChange,
  block = false,
  testId,
  idPrefix,
}: {
  options: readonly { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
  block?: boolean;
  testId?: string;
  idPrefix?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-0.5 rounded-lg bg-surface-subtle p-0.5",
        block && "w-full",
      )}
      data-testid={testId}
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          aria-pressed={o.id === value}
          data-testid={idPrefix ? `${idPrefix}-${o.id}` : undefined}
          className={cn(
            "rounded-[6px] font-medium transition-colors",
            block ? "flex-1 px-3 py-1.5 text-[12.5px]" : "px-2.5 py-1 text-[12px]",
            o.id === value ? "bg-card text-ink shadow-sm" : "text-ink-3 hover:text-ink-2",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function EventChart({
  rows,
  loading,
  subject,
  intraday,
  hueVar,
  mode = { kind: "chance" },
  ranges,
  range,
  onRange,
  className,
}: {
  rows: Candle[] | undefined;
  loading: boolean;
  /** Names what the line is. Never omitted: an unlabelled line is a riddle. */
  subject: string;
  intraday: boolean;
  /** The CSS variable naming the answer's hue, from `hueFor` in icons.ts. */
  hueVar: string;
  /** Chance by default; money once there is a holding to measure. */
  mode?: ChartMode;
  /** Omitted entirely while browsing, so the card keeps no chrome. */
  ranges?: readonly { id: string; label: string }[];
  range?: string;
  onRange?: (id: string) => void;
  className?: string;
}) {
  const data = useMemo(() => rows ?? [], [rows]);
  const empty = !loading && data.length < 2;
  const picked = Boolean(ranges && range && onRange);
  const caption = `${subject}, ${spanOf([...data].sort((a, z) => a.t - z.t))}.`;

  /**
   * One multiplier does both readings: a chance IS the money line for a
   * single unit, so the points, the band and the axis all follow from
   * it and there is no second code path to drift out of step.
   */
  const series = useMemo<Series>(() => {
    const bars = [...data].sort((a, z) => a.t - z.t);
    const cash = mode.kind === "money";
    const per = cash ? mode.size : 1;
    const pts = bars.map((b) => ({ t: b.t, v: b.c * per }));

    // Pad the visited band so a flat market is a line in the middle of
    // the card, not one welded to the top edge. In money the band has to
    // reach what was paid too, or the line the whole picture is measured
    // against sits off the card.
    const vals = bars.flatMap((b) => [b.h * per, b.l * per]);
    if (cash) vals.push(mode.cost);
    const pad = cash ? Math.max(0.02 * per, 0.25) : 0.02;
    const lo = vals.length ? Math.max(0, Math.min(...vals) - pad) : 0;
    const hi = vals.length ? (cash ? Math.max(...vals) + pad : Math.min(1, Math.max(...vals) + pad)) : 1;

    // Up or down decides the colour, because on the money line that is
    // the thing being read. The chance line keeps the answer's own hue,
    // where green and rose would be a tip rather than a fact.
    const last = pts[pts.length - 1]?.v ?? 0;
    return {
      points: pts,
      band: { lo, hi },
      colorVar: cash
        ? last >= mode.cost
          ? "--color-hue-green"
          : "--color-hue-rose"
        : hueVar,
      format: cash ? money : pct,
      step: cash ? 0.01 : 0.001,
      reference: cash ? { price: mode.cost, title: "you paid" } : undefined,
    };
  }, [data, mode, hueVar]);

  // A third of priced markets have a live book and no trades at all, so
  // "nothing to draw" is a normal state rather than an error. The reply
  // is the one thing the person needs to know: the chances on screen are
  // still real, they just have no history behind them. Phrased without
  // "above", because on a named-answer market the chances sit below this
  // card rather than over it.
  if (empty) {
    return (
      <div
        className={cn("rounded-xl border border-hairline bg-card px-5 py-5", className)}
        data-testid="event-chart-empty"
      >
        {/* Two different nothings. Asking for today and getting nothing
            means nobody traded today, which says something; the chart
            saying nobody has ever traded it would be a lie, and on a
            market somebody is holding, an alarming one. */}
        <p className="text-[13px] leading-relaxed text-ink-2">
          {picked
            ? "Nothing changed hands in this stretch, so there is no line to draw. Try a longer one."
            : "Nobody has traded this yet, so there is nothing to show over time. The chances you see are what the market thinks right now."}
        </p>
        {picked && (
          <div className="mt-3.5">
            <Segmented
              options={ranges!}
              value={range!}
              onChange={onRange!}
              testId="chart-ranges"
              idPrefix="chart-range"
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn("rounded-xl border border-hairline bg-card pt-3", className)}
      data-testid="event-chart"
    >
      {picked && (
        <div className="flex justify-end px-3 pb-1">
          <Segmented
            options={ranges!}
            value={range!}
            onChange={onRange!}
            testId="chart-ranges"
            idPrefix="chart-range"
          />
        </div>
      )}
      <div className="relative h-[200px] w-full sm:h-[240px]">
        {loading && !data.length ? (
          <div className="absolute inset-3 animate-pulse rounded-lg bg-surface-subtle" />
        ) : (
          <Plot series={series} intraday={intraday} />
        )}
      </div>
      <p className="px-5 pb-3.5 pt-1 text-[12px] text-ink-3" data-testid="event-chart-caption">
        {caption}
      </p>
    </div>
  );
}

/* ── how a market resolved ────────────────────────────────────────── */

/**
 * The price the result turned on, with the level it had to beat.
 *
 * This is the whole proof in one picture: the underlying's own minutes
 * either side of the moment, the threshold as a flat line, and the
 * reader can see which side of it the price was. It draws the
 * UNDERLYING, not the market -- the market's own history is deleted
 * with it, and the instrument's is not.
 */
export function ResolutionChart({
  coin,
  level,
  at,
  path,
  className,
}: {
  /** The instrument, for the axis label only. */
  coin: string;
  /** The level to draw as a flat line. Omitted when the rule is a range. */
  level?: number;
  /** When it was measured, so the moment can be found on the axis. */
  at: number;
  path: { t: number; c: number }[];
  className?: string;
}) {
  const series = useMemo<Series>(() => {
    const pts = [...path].sort((a, z) => a.t - z.t).map((k) => ({ t: k.t, v: k.c }));
    // The band must reach the threshold, or the line the whole picture
    // is measured against sits off the card and proves nothing.
    const vals = level === undefined ? pts.map((p) => p.v) : [...pts.map((p) => p.v), level];
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    // A threshold far from where the price went would squash the price
    // into a flat smear, so the pad is a share of the whole span rather
    // than of the price.
    const pad = Math.max((hi - lo) * 0.12, Math.abs(hi) * 0.0005, 0.01);
    const dp = hi < 10 ? 3 : hi < 1000 ? 2 : 0;
    return {
      points: pts,
      band: { lo: lo - pad, hi: hi + pad },
      // Deliberately not green or rose: the colour must not editorialise
      // about whose side won.
      colorVar: "--color-hue-blue",
      format: (v) => "$" + v.toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp }),
      step: hi < 10 ? 0.001 : hi < 1000 ? 0.01 : 1,
      ...(level === undefined ? {} : { reference: { price: level, title: "had to beat" } }),
    };
  }, [path, level]);

  if (path.length < 2) return null;
  return (
    <div className={cn("rounded-lg border border-hairline bg-card pt-2", className)} data-testid="resolution-chart">
      <div className="relative h-[150px] w-full">
        <Plot series={series} intraday />
      </div>
      <p className="px-4 pb-2.5 pt-1 text-[11.5px] text-ink-3">
        {coin} around{" "}
        {new Date(at).toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })}
        .
      </p>
    </div>
  );
}

/* ── the account's own curve ──────────────────────────────────────── */

/**
 * Everything here, over time.
 *
 * The per-market chart answers "how is this one going". This answers
 * the question somebody actually opens the app to ask, which is how
 * they are doing -- across whatever they are in, money not on a market
 * included.
 *
 * Two readings of the same history. "Worth" is the balance, and starts
 * at zero before the account was funded, which is accurate: that is
 * what they had here. "Profit" is the gain alone, flat across a
 * deposit, with a dashed nought so being under it is visible rather
 * than inferred from a minus sign.
 */
export function AccountChart({
  value,
  profit,
  showProfit,
  loading,
  ranges,
  range,
  onRange,
  intraday,
  className,
}: {
  value: { t: number; v: number }[];
  profit: { t: number; v: number }[];
  showProfit: boolean;
  loading: boolean;
  ranges: readonly { id: string; label: string }[];
  range: string;
  onRange: (id: string) => void;
  intraday: boolean;
  className?: string;
}) {
  const pts = showProfit ? profit : value;
  const series = useMemo<Series>(() => {
    const vals = pts.map((p) => p.v);
    // Profit lives around zero and has to show both sides of it, so the
    // band always reaches nought; worth never goes below it.
    if (showProfit) vals.push(0);
    const span = vals.length ? Math.max(...vals) - Math.min(...vals) : 1;
    const pad = Math.max(span * 0.12, 0.25);
    const last = pts[pts.length - 1]?.v ?? 0;
    return {
      points: pts,
      band: {
        lo: showProfit ? Math.min(...vals) - pad : Math.max(0, Math.min(...vals) - pad),
        hi: (vals.length ? Math.max(...vals) : 1) + pad,
      },
      colorVar: showProfit
        ? last >= 0
          ? "--color-hue-green"
          : "--color-hue-rose"
        : "--color-hue-teal",
      format: money,
      step: 0.01,
      reference: showProfit ? { price: 0, title: "even" } : undefined,
    };
  }, [pts, showProfit]);

  const empty = !loading && pts.length < 2;

  return (
    <div
      className={cn("rounded-xl border border-hairline bg-card pt-3", className)}
      data-testid="account-chart"
    >
      <div className="flex justify-end px-3 pb-1">
        <Segmented
          options={ranges}
          value={range}
          onChange={onRange}
          testId="account-ranges"
          idPrefix="account-range"
        />
      </div>
      {empty ? (
        <p
          className="px-5 pb-5 pt-2 text-[13px] leading-relaxed text-ink-2"
          data-testid="account-chart-empty"
        >
          Nothing has moved in this stretch yet. Once your money has been here a while there will
          be a line to draw.
        </p>
      ) : (
        <>
          <div className="relative h-[180px] w-full sm:h-[220px]">
            {loading && pts.length < 2 ? (
              <div className="absolute inset-3 animate-pulse rounded-lg bg-surface-subtle" />
            ) : (
              <Plot series={series} intraday={intraday} />
            )}
          </div>
          <p className="px-5 pb-3.5 pt-1 text-[12px] text-ink-3" data-testid="account-chart-caption">
            {showProfit
              ? "What you have made or lost here"
              : "Everything you have here, on a market or not"}
            {spanOf(pts.map((p) => ({ t: p.t, o: p.v, h: p.v, l: p.v, c: p.v, v: 0 }))) &&
              ", " + spanOf(pts.map((p) => ({ t: p.t, o: p.v, h: p.v, l: p.v, c: p.v, v: 0 })))}
            .
          </p>
        </>
      )}
    </div>
  );
}
