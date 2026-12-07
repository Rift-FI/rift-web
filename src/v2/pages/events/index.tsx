/**
 * Markets.
 *
 * A list of real-world questions with a live price on each. The price IS
 * the probability, which is the whole reason this product can be
 * explained to someone who has never traded: a share costs what the
 * market thinks the chance is, and pays one dollar if it happens.
 *
 * Nothing here names the venue. To the person using it this is Rift,
 * their balance is dollars, and a trade is "put $10 on yes".
 *
 * Deliberately shallow: category, search, card, tap. No sorting menus, no
 * filters panel, no watchlist. Someone arriving with $10 and a hunch
 * should reach a confirm screen in two taps.
 */
import { useMemo, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { ChevronRight, Search, Wallet, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Page, PageHeader, Skeleton } from "@/v2/ui";
import { CATEGORIES, type Category, type Market } from "@/v2/lib/hyperliquid/outcomes";
import { useMarkets, usePositions } from "@/v2/lib/hyperliquid/use-markets";
import { useSafeAddress, useTradingKey } from "@/v2/lib/hyperliquid/use-hyperliquid";
import { hyperliquidUnlocked } from "@/v2/lib/hyperliquid/flag";
import { chancePct, isClosed, signedUsd, until, usd } from "./format";
import { CATEGORY_ICON } from "./icons";

/* ── categories ───────────────────────────────────────────────────── */

/**
 * Categories the product offers.
 *
 * Sports sits behind its own constant because trading on sporting events
 * is regulated as gaming in several of the markets Rift operates in,
 * while trading on a rate decision or a crypto price is not. Flipping
 * this to false ships the identical build without that exposure -- it is
 * a licence switch, not a feature flag, so it lives next to the list it
 * controls rather than in a flags file nobody reads.
 */
const SPORTS_ENABLED = true;

const SHOWN: Category[] = CATEGORIES.filter((c) => c !== "Sports" || SPORTS_ENABLED);

/** Closing inside this window: real, tradeable, but not the front page. */
const IMMINENT_MS = 60 * 60 * 1000;

/* ── cards ────────────────────────────────────────────────────────── */

/** A chance bar. Width is the probability, so the row reads before the number. */
function Bar({ value }: { value: number | undefined }) {
  const w = Math.min(100, Math.max(0, (value ?? 0) * 100));
  return (
    <span aria-hidden="true" className="block h-1 w-full overflow-hidden rounded-full bg-surface-subtle">
      <span
        className="block h-full rounded-full bg-accent-solid transition-[width] duration-300"
        style={{ width: w + "%" }}
      />
    </span>
  );
}

function BinaryCard({ market }: { market: Market }) {
  const choice = market.choices[0];
  const closes = until(market.startsAt ?? market.closesAt);
  const Icon = CATEGORY_ICON[market.category];
  return (
    <Link
      to={`/app/events/${market.key}`}
      data-testid={`market-${market.key}`}
      className="group flex items-center gap-3 rounded-xl border border-hairline bg-card px-4 py-3.5 transition-colors duration-150 hover:border-hairline-strong sm:gap-4"
    >
      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-surface-subtle">
        <Icon className="h-[18px] w-[18px] text-ink-2" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="text-[14.5px] font-medium leading-snug text-ink line-clamp-2 sm:block sm:truncate">{market.title}</span>
        <span className="mt-1 flex items-center gap-2 text-[12.5px] text-ink-3">
          <span className="font-medium text-ink-2">{choice.label}</span>
          {closes && <span aria-hidden="true">·</span>}
          {closes && <span>{closes}</span>}
        </span>
      </span>
      <span className="flex flex-shrink-0 items-center gap-3">
        <span className="w-[52px] text-right">
          <span className="block text-[17px] font-semibold leading-none tracking-[-0.01em] text-ink tabular-numeric">
            {chancePct(choice.chance)}
          </span>
          <span className="mt-1 block text-[11.5px] text-ink-3">chance</span>
        </span>
        <ChevronRight
          className="h-4 w-4 text-ink-3 transition-transform duration-150 group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </span>
    </Link>
  );
}

function MultiCard({ market }: { market: Market }) {
  const closes = until(market.startsAt ?? market.closesAt);
  const Icon = CATEGORY_ICON[market.category];
  const top = useMemo(
    () =>
      [...market.choices]
        .sort((a, b) => (b.chance ?? -1) - (a.chance ?? -1))
        .slice(0, 3),
    [market.choices],
  );
  const rest = market.choices.length - top.length;
  return (
    <Link
      to={`/app/events/${market.key}`}
      data-testid={`market-${market.key}`}
      className="group block rounded-xl border border-hairline bg-card px-4 py-3.5 transition-colors duration-150 hover:border-hairline-strong"
    >
      <span className="flex items-center gap-3 sm:gap-4">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-surface-subtle">
          <Icon className="h-[18px] w-[18px] text-ink-2" strokeWidth={1.8} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="text-[14.5px] font-medium leading-snug text-ink line-clamp-2 sm:block sm:truncate">{market.title}</span>
          <span className="mt-1 flex items-center gap-2 text-[12.5px] text-ink-3">
            <span>{market.choices.length} options</span>
            {closes && <span aria-hidden="true">·</span>}
            {closes && <span>{closes}</span>}
          </span>
        </span>
        <ChevronRight
          className="h-4 w-4 flex-shrink-0 text-ink-3 transition-transform duration-150 group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </span>
      <span className="mt-3 block space-y-2 pl-0 sm:pl-[52px]">
        {top.map((c) => (
          <span key={c.outcome} className="block">
            <span className="flex items-baseline justify-between gap-3">
              <span className="truncate text-[13px] text-ink-2">{c.label}</span>
              <span className="flex-shrink-0 text-[13px] font-semibold text-ink tabular-numeric">
                {chancePct(c.chance)}
              </span>
            </span>
            <span className="mt-1 block">
              <Bar value={c.chance} />
            </span>
          </span>
        ))}
        {rest > 0 && <span className="block pt-0.5 text-[12px] text-ink-3">+{rest} more</span>}
      </span>
    </Link>
  );
}

/* ── your money ───────────────────────────────────────────────────── */

/**
 * The strip above the list.
 *
 * Shown only once there is an account, because an empty "$0.00 · +$0.00"
 * header is the single fastest way to make a product look broken. Before
 * that the list itself is the whole screen.
 */
function PortfolioStrip({ owner }: { owner: string }) {
  const { positions, total, isLoading } = usePositions(owner);
  if (isLoading && !positions.length) {
    return <Skeleton className="mb-5 h-[72px] w-full rounded-xl" />;
  }
  const open = positions.length;
  return (
    <Link
      to="/app/events/account"
      data-testid="events-portfolio-strip"
      className="group mb-5 flex items-center gap-4 rounded-xl border border-hairline bg-card px-4 py-3.5 transition-colors duration-150 hover:border-hairline-strong"
    >
      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-surface-subtle">
        <Wallet className="h-[18px] w-[18px] text-ink-2" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] font-medium text-ink-3">Your positions</span>
        <span className="mt-0.5 flex items-baseline gap-2">
          <span className="text-[19px] font-semibold leading-none tracking-[-0.01em] text-ink tabular-numeric">
            {usd(total.value)}
          </span>
          {open > 0 && total.marked && (
            <span
              className={cn(
                "text-[13px] font-semibold tabular-numeric",
                total.pnl >= 0 ? "text-success" : "text-danger",
              )}
            >
              {signedUsd(total.pnl)}
            </span>
          )}
        </span>
      </span>
      <span className="flex flex-shrink-0 items-center gap-2 text-[12.5px] text-ink-3">
        {open > 0 && <span>{open} open</span>}
        <ChevronRight
          className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </span>
    </Link>
  );
}

/* ── the screen ───────────────────────────────────────────────────── */

function EventsScreen() {
  const owner = useSafeAddress();
  const { data: key } = useTradingKey(owner);
  const { data, isLoading, isError, refetch } = useMarkets();
  const [cat, setCat] = useState<Category | "All">("All");
  const [q, setQ] = useState("");
  const navigate = useNavigate();

  const markets = useMemo(() => {
    const all = (data ?? []).filter((m) => SHOWN.includes(m.category) && !isClosed(m));
    const needle = q.trim().toLowerCase();
    const matched = needle
      ? all.filter(
          (m) =>
            m.title.toLowerCase().includes(needle) ||
            m.choices.some((c) => c.label.toLowerCase().includes(needle)),
        )
      : all;
    // Search looks across every category: typing "arsenal" while Crypto is
    // selected and seeing nothing is a bug, not a filter.
    const scoped = needle || cat === "All" ? matched : matched.filter((m) => m.category === cat);
    // Soonest first, EXCEPT the ones about to expire.
    //
    // The venue mints fifteen-minute price markets continuously, so a
    // plain soonest-first sort filled the top of the screen with
    // questions closing in four minutes: no history to chart, nothing a
    // person who still has to fund an account can act on, and the real
    // markets pushed below the fold. Those go last now, still reachable,
    // just not the front page.
    const soon = Date.now() + IMMINENT_MS;
    const when = (m: Market) => m.startsAt ?? m.closesAt ?? Infinity;
    return [...scoped].sort((a, b) => {
      const ia = when(a) < soon ? 1 : 0;
      const ib = when(b) < soon ? 1 : 0;
      if (ia !== ib) return ia - ib;
      if (when(a) !== when(b)) return when(a) - when(b);
      return a.title.localeCompare(b.title);
    });
  }, [data, cat, q]);

  const counts = useMemo(() => {
    const m = new Map<Category, number>();
    for (const x of data ?? []) {
      if (isClosed(x)) continue;
      m.set(x.category, (m.get(x.category) ?? 0) + 1);
    }
    return m;
  }, [data]);

  const tabs: (Category | "All")[] = ["All", ...SHOWN.filter((c) => (counts.get(c) ?? 0) > 0)];

  return (
    <Page>
      <PageHeader title="Markets" />

      {key && <PortfolioStrip owner={owner} />}

      {/* Search first on a phone: it is the only control that reaches the
          whole list, and the category row scrolls away under the thumb. */}
      <div className="relative mb-3">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
          aria-hidden="true"
        />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search markets"
          aria-label="Search markets"
          data-testid="events-search"
          className="h-11 w-full rounded-xl border border-hairline bg-card pl-9 pr-9 text-[14.5px] text-ink placeholder:text-ink-3 focus:border-hairline-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
        />
        {q && (
          <button
            type="button"
            onClick={() => setQ("")}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded-md p-1 text-ink-3 hover:bg-surface-subtle hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <div
        className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="tablist"
        aria-label="Category"
      >
        {tabs.map((t) => {
          const Icon = t === "All" ? null : CATEGORY_ICON[t];
          const on = cat === t;
          return (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setCat(t)}
              data-testid={`events-cat-${t}`}
              className={cn(
                "inline-flex h-9 flex-shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-medium transition-colors duration-150",
                on
                  ? "bg-accent-solid text-white"
                  : "border border-hairline bg-card text-ink-2 hover:text-ink",
              )}
            >
              {Icon && <Icon className="h-[15px] w-[15px]" strokeWidth={1.9} aria-hidden="true" />}
              {t}
            </button>
          );
        })}
      </div>

      {isError ? (
        <div className="rounded-xl border border-hairline bg-card px-5 py-10 text-center">
          <p className="text-[14px] text-ink-2">Markets are unavailable right now.</p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="mt-3 cursor-pointer text-[13.5px] font-semibold text-accent-primary hover:underline"
          >
            Try again
          </button>
        </div>
      ) : isLoading && !data ? (
        <div className="space-y-2.5">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-[74px] w-full rounded-xl" />
          ))}
        </div>
      ) : !markets.length ? (
        <div className="rounded-xl border border-hairline bg-card px-5 py-12 text-center">
          <p className="text-[14px] text-ink-2">
            {q ? `Nothing matches "${q.trim()}".` : "No open markets here yet."}
          </p>
          {q && (
            <button
              type="button"
              onClick={() => {
                setQ("");
                setCat("All");
              }}
              className="mt-3 cursor-pointer text-[13.5px] font-semibold text-accent-primary hover:underline"
            >
              Clear search
            </button>
          )}
        </div>
      ) : (
        <ul className="space-y-2.5" data-testid="events-list">
          {markets.map((m) => (
            <li key={m.key}>{m.kind === "multi" ? <MultiCard market={m} /> : <BinaryCard market={m} />}</li>
          ))}
        </ul>
      )}

      {/* The only words on the screen explaining the mechanic, and the one
          sentence someone needs: price is chance, a win pays a dollar. */}
      {!!markets.length && (
        <p className="mt-6 text-center text-[12.5px] leading-relaxed text-ink-3">
          A share costs what the market thinks the chance is and pays $1 if it happens.{" "}
          <button
            type="button"
            onClick={() => navigate("/app/events/account")}
            className="cursor-pointer font-medium text-ink-2 hover:underline"
          >
            How it works
          </button>
        </p>
      )}
    </Page>
  );
}

export default function EventsPage() {
  if (!hyperliquidUnlocked()) return <Navigate to="/app" replace />;
  return <EventsScreen />;
}
