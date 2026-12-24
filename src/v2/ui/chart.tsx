/**
 * Rift brand-v2 line chart.
 *
 * One lime line (3px, rounded) over a lime→transparent (20%) area fill, no
 * gridlines, at most three faint mono y-labels, a range-chip row
 * (24H · 1W · 1M · 1Y · ALL) below, and a cream tooltip pill on scrub.
 * Built on `recharts` (already a dependency — no new deps).
 *
 * Presentation only: it does not fetch. Pass `data` already prepared for the
 * active `range`; `onRangeChange` tells the parent to re-prepare it. Colors
 * come straight from the raw palette tokens (lime/cream/midnight), so the
 * line and tooltip read the same in light and dark mode.
 */
import { type CSSProperties, type ReactNode, useId, useMemo } from "react";
import { format } from "date-fns";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@/lib/utils";
import { usePrefersReducedMotion } from "@/v2/ui/brand";

const LIME = "var(--color-accent-solid)"; // brand v3: chart line is cyan
const CREAM = "var(--color-cream)";
const MIDNIGHT = "var(--color-midnight)";
const INK_3 = "var(--color-ink-3)";

/** A single point. `t` is a millisecond epoch; `v` is the plotted value. */
export type ChartPoint = { t: number; v: number };

export type ChartRange = "24H" | "1W" | "1M" | "1Y" | "ALL";

export const CHART_RANGES: readonly ChartRange[] = ["24H", "1W", "1M", "1Y", "ALL"] as const;

/** Compact money for the faint y-labels: $1.2K, $3.4M, $12. */
function compactValue(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `$${(n / 1_000).toFixed(1)}K`;
  if (abs > 0 && abs < 1) return `$${n.toFixed(2)}`;
  return `$${Math.round(n).toLocaleString("en-US")}`;
}
/** Full money for the tooltip: $1,234.50. */
function fullValue(n: number): string {
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function defaultDate(t: number): string {
  return format(new Date(t), "d MMM, HH:mm");
}

/* Narrow shapes for the recharts render props we read. */
type TickProps = { x?: number; y?: number; payload?: { value: number } };
type TipProps = { active?: boolean; payload?: Array<{ payload?: ChartPoint }> };

export function BrandLineChart({
  data,
  range,
  onRangeChange,
  ranges = CHART_RANGES,
  valueFormat = fullValue,
  axisFormat = compactValue,
  dateFormat = defaultDate,
  height = 200,
  loading = false,
  label,
  caption,
  className,
  ariaLabel = "Balance over time",
}: {
  /** Points for the active range, ordered oldest→newest. */
  data: ChartPoint[];
  range: ChartRange;
  onRangeChange: (range: ChartRange) => void;
  /** Range chips to show. Defaults to 24H · 1W · 1M · 1Y · ALL. */
  ranges?: readonly ChartRange[];
  /** Tooltip value formatter. Defaults to USD ($1,234.50). */
  valueFormat?: (v: number) => string;
  /** Y-label formatter (kept compact). Defaults to $1.2K-style. */
  axisFormat?: (v: number) => string;
  /** Tooltip date formatter. Defaults to "15 Dec, 12:06". */
  dateFormat?: (t: number) => string;
  /** Plot height in px (chips render below). */
  height?: number;
  loading?: boolean;
  /** Optional headline above the plot (e.g. the current value). */
  label?: ReactNode;
  /** Optional caption below the plot. */
  caption?: ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const gradientId = useId().replace(/:/g, "");

  // Pin the scale to the visited band with a little padding, so a flat
  // series sits mid-card instead of welded to an edge.
  const domain = useMemo<[number, number]>(() => {
    if (!data.length) return [0, 1];
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of data) {
      if (p.v < lo) lo = p.v;
      if (p.v > hi) hi = p.v;
    }
    if (lo === hi) return [lo - 1, hi + 1];
    const pad = (hi - lo) * 0.08;
    return [lo - pad, hi + pad];
  }, [data]);

  const YTick = (props: TickProps) => {
    const { x, y, payload } = props;
    // recharts' `tick` render prop requires a non-null SVG element; use an empty <g/> as the no-op.
    if (x == null || y == null || !payload) return <g />;
    return (
      <text x={x} y={y} dy={3} textAnchor="end" fill={INK_3} style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: "0.04em" }}>
        {axisFormat(payload.value)}
      </text>
    );
  };

  const TooltipPill = ({ active, payload }: TipProps) => {
    const point = active ? payload?.[0]?.payload : undefined;
    if (!point) return null;
    const tipStyle: CSSProperties = { background: CREAM, color: MIDNIGHT, border: `2px solid ${MIDNIGHT}` };
    return (
      <div className="rounded-2xl px-3 py-2 shadow-hard" style={tipStyle} data-testid="brand-chart-tooltip">
        <div className="text-[15px] font-extrabold leading-none tabular-numeric">{valueFormat(point.v)}</div>
        <div className="mt-1 text-[11px] font-medium leading-none tabular-numeric" style={{ opacity: 0.6 }}>
          {dateFormat(point.t)}
        </div>
      </div>
    );
  };

  const hasData = data.length >= 2;

  return (
    <section className={cn("flex flex-col gap-3", className)} data-testid="brand-chart">
      {label != null && (
        <div className="text-[18px] font-extrabold tabular-numeric text-ink" data-testid="brand-chart-label">
          {label}
        </div>
      )}

      <div className="relative w-full" style={{ height }} role="img" aria-label={ariaLabel}>
        {loading ? (
          <div className="absolute inset-0 animate-pulse rounded-2xl bg-surface-subtle" aria-hidden="true" />
        ) : hasData ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 6, right: 4, bottom: 0, left: 4 }}>
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={LIME} stopOpacity={0.2} />
                  <stop offset="100%" stopColor={LIME} stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="t" hide />
              <YAxis
                orientation="right"
                width={52}
                domain={domain}
                tickCount={3}
                axisLine={false}
                tickLine={false}
                tick={YTick}
                interval="preserveStartEnd"
              />
              <Tooltip
                content={TooltipPill}
                cursor={{ stroke: LIME, strokeWidth: 1.5, strokeDasharray: "2 3" }}
                isAnimationActive={false}
                wrapperStyle={{ outline: "none" }}
              />
              <Area
                type="monotone"
                dataKey="v"
                stroke={LIME}
                strokeWidth={3}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill={`url(#${gradientId})`}
                fillOpacity={1}
                dot={false}
                activeDot={{ r: 4, fill: LIME, stroke: CREAM, strokeWidth: 2 }}
                isAnimationActive={!reduced}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center rounded-2xl bg-surface-subtle/50" data-testid="brand-chart-empty">
            <span className="text-[13px] text-ink-3">Not enough history to draw yet.</span>
          </div>
        )}
      </div>

      {/* Range chips. */}
      <div role="group" aria-label="Time range" className="flex items-center gap-1.5">
        {ranges.map((r) => {
          const active = r === range;
          return (
            <button
              key={r}
              type="button"
              aria-pressed={active}
              onClick={() => onRangeChange(r)}
              data-testid={`brand-chart-range-${r}`}
              className={cn(
                "h-8 flex-1 rounded-pill text-[12px] font-bold tabular-numeric transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
                active ? "bg-accent-solid text-on-accent" : "bg-surface-subtle text-ink-3 hover:text-ink cursor-pointer",
              )}
            >
              {r}
            </button>
          );
        })}
      </div>

      {caption != null && <div className="text-[12px] text-ink-3" data-testid="brand-chart-caption">{caption}</div>}
    </section>
  );
}
