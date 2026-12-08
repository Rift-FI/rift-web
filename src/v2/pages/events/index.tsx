/**
 * Markets.
 *
 * A list of real-world questions with a live chance on each. The chance
 * IS the price, which is the whole reason this product can be explained
 * to someone who has never invested: what you put in buys a fixed amount
 * back if the thing happens, and nothing if it does not.
 *
 * Nothing here names the venue. To the person using it this is Rift,
 * their balance is dollars, and putting money on something is putting
 * money on something.
 *
 * Deliberately shallow: category, search, card, tap. No sorting menus, no
 * filters panel, no watchlist. Someone arriving with $10 and a hunch
 * should reach a confirm screen in two taps.
 */
import { useMemo, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronRight,
  Clock,
  Search,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, Page, PageHeader, Skeleton } from "@/v2/ui";
import { CATEGORIES, type Category, type Market } from "@/v2/lib/hyperliquid/outcomes";
import {
  hasTraded,
  useMarkets,
  useMarketsCash,
  usePositions,
  useHistory,
  useDeviceAccounts,
  useTraded,
} from "@/v2/lib/hyperliquid/use-markets";
import { useSafeAddress, useTradingKey } from "@/v2/lib/hyperliquid/use-hyperliquid";
import { marketsOpen } from "@/v2/lib/hyperliquid/flag";
import { chanceShort, deadline, isClosed, splitTitle, until, usd } from "./format";
import { ExitBadge, useExitRead, useSeen } from "./exit-badge";
import { MoneyNote } from "./money";
import { AddMoneySheet, TakeOutSheet } from "./transfer";
import { CATEGORY_LOOK, hueFor, logoFor, monogramOf, symbolOf, type Hue } from "./icons";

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

/**
 * Whether a market's answers are the question's own yes and no.
 *
 * The one case where a chance needs no name beside it. Everything else,
 * including a two-way fixture whose answers are two team names, gets the
 * named card.
 */
function isYesNo(m: Market): boolean {
  return m.answers.length === 2 && m.answers.every((a) => /^(yes|no)$/i.test(a.label.trim()));
}

/**
 * A chance bar. Width is the chance, so the row reads before the number.
 *
 * The hue is the answer's own, which is what makes a three-answer card
 * readable at a glance: the bar, the dot and the label are one colour,
 * so the eye pairs them without reading either.
 */
function Bar({ value, hue }: { value: number | undefined; hue: Hue }) {
  const w = Math.min(100, Math.max(0, (value ?? 0) * 100));
  return (
    <span aria-hidden="true" className="block h-1 w-full overflow-hidden rounded-full bg-surface-subtle">
      <span
        className={cn("block h-full rounded-full transition-[width] duration-300", hue.bar)}
        style={{ width: w + "%" }}
      />
    </span>
  );
}

/**
 * How long is left.
 *
 * The one place on a card where a colour is information rather than
 * separation: inside two hours the clock turns amber, because "42m" and
 * "42d" are the same shape on the page and the letter is the only thing
 * telling them apart. The word "Closes" stays, so the colour is never
 * carrying the meaning on its own.
 */
function Closes({ market }: { market: Market }) {
  const at = deadline(market);
  const text = until(at);
  if (!text) return null;
  const soon = at !== undefined && at > Date.now() && at - Date.now() < 2 * 60 * 60 * 1000;
  return (
    <span
      className={cn(
        "flex items-center gap-1 text-[12.5px]",
        soon ? "font-medium text-hue-amber" : "text-ink-3",
      )}
    >
      <Clock className="h-3 w-3 flex-shrink-0" strokeWidth={2} aria-hidden="true" />
      {text === "closed" ? "Closed" : `Closes in ${text}`}
    </span>
  );
}

/**
 * The tile at the left of a card.
 *
 * Three fallbacks deep, most specific first, because the thing a market
 * is about is more useful than the bucket it was sorted into:
 *
 *  1. The asset's logo, where we have one. Crypto only -- see LOGO.
 *  2. The symbol itself, set as a monogram. BTC, NVDA, SP500, GOLD. This
 *     is always right, because it is the feed's own name for the
 *     instrument rather than a picture someone chose for it.
 *  3. The category glyph, for everything with no symbol at all: a
 *     fixture, a rate decision, a tournament.
 *
 * Tinted to the category's hue in every case, so a column of tiles still
 * reads as Sports, Crypto, Stocks down the page.
 */
function MarketTile({ market }: { market: Market }) {
  const { Icon, fg, bg } = CATEGORY_LOOK[market.category];
  const symbol = symbolOf(market.fields);
  const logo = logoFor(symbol);
  const [broken, setBroken] = useState(false);

  return (
    <span
      className={cn(
        "flex h-9 w-9 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg",
        bg,
      )}
    >
      {logo && !broken ? (
        // alt is empty: the market's title names the asset one line away,
        // so a screen reader announcing "Bitcoin" here would read it twice.
        <img
          src={logo}
          alt=""
          loading="lazy"
          onError={() => setBroken(true)}
          className="h-[22px] w-[22px] rounded-full"
        />
      ) : symbol ? (
        <span
          aria-hidden="true"
          className={cn(
            "px-0.5 text-center font-semibold leading-none tracking-[-0.02em]",
            fg,
            monogramOf(symbol).length > 3 ? "text-[9px]" : "text-[11px]",
          )}
        >
          {monogramOf(symbol)}
        </span>
      ) : (
        <Icon className={cn("h-[18px] w-[18px]", fg)} strokeWidth={1.9} aria-hidden="true" />
      )}
    </span>
  );
}

/**
 * The top line of a card.
 *
 * The live feed's titles run to seventy characters, and the shape is
 * always "framing: the thing itself" -- "UEFA Champions League Matchday
 * 6: Slovan Bratislava v Shakhtar Donetsk". Unsplit, the competition
 * takes the whole first line and the fixture, the only part anyone scans
 * for, truncates off the end.
 */
function Title({ market }: { market: Market }) {
  const { eyebrow, headline } = splitTitle(market.title);
  return (
    <>
      {eyebrow && (
        // Sentence case, not caps: "UEFA CHAMPIONS LEAGUE MATCHDAY 6"
        // with letter spacing ran off the end of a phone and truncated
        // the one word that distinguishes one matchday from another.
        <span className="block truncate text-[12px] font-medium text-ink-3">{eyebrow}</span>
      )}
      <span className="mt-0.5 block text-[14.5px] font-medium leading-snug text-ink line-clamp-2">
        {headline}
      </span>
    </>
  );
}

/**
 * A market whose two answers are the question's own Yes and No.
 *
 * Here, and only here, one number needs no name beside it: the title is
 * the question and the chance is the chance of it. Everything else goes
 * through the named card, because a bare percent against "Toronto Raptors
 * v Charlotte Hornets" could belong to either team.
 */
function YesNoCard({ market }: { market: Market }) {
  const lead = market.answers[0];
  // The card leads with one answer's chance, so it labels that answer's
  // exit and no other. Nothing is fetched until the card has been seen.
  const { ref, seen } = useSeen<HTMLAnchorElement>();
  const exit = useExitRead(lead?.side.coin, seen);
  return (
    <Link
      ref={ref}
      to={`/app/events/${market.key}`}
      data-testid={`market-${market.key}`}
      className="group flex items-center gap-3 rounded-xl border border-hairline bg-card px-4 py-3.5 transition-colors duration-150 hover:border-hairline-strong sm:gap-4"
    >
      <MarketTile market={market} />
      <span className="min-w-0 flex-1">
        <Title market={market} />
        <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <Closes market={market} />
          <ExitBadge read={exit} quiet />
        </span>
      </span>
      <span className="flex flex-shrink-0 items-center gap-3">
        <span className="w-[56px] text-right">
          <span className="block text-[17px] font-semibold leading-none tracking-[-0.01em] text-ink tabular-numeric">
            {chanceShort(lead?.chance)}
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

/** Every answer the card has room for, each one next to its own number. */
function NamedCard({ market }: { market: Market }) {
  const { ref, seen } = useSeen<HTMLAnchorElement>();
  // Ranked by chance for a field of contenders, so the favourite is one
  // of the three the card has room for. A ladder keeps its own order:
  // there the sequence of levels IS the question.
  const top = useMemo(
    () =>
      (market.ladder
        ? market.answers
        : [...market.answers].sort((a, b) => (b.chance ?? -1) - (a.chance ?? -1))
      ).slice(0, 3),
    [market.answers, market.ladder],
  );
  const rest = market.answers.length - top.length;
  // The favourite, which is the row a reader's eye lands on first and
  // the one most likely to be bought. A field of ten is not labelled ten
  // times on a card; the detail screen does that, per answer.
  const exit = useExitRead(top[0]?.side.coin, seen);
  return (
    <Link
      ref={ref}
      to={`/app/events/${market.key}`}
      data-testid={`market-${market.key}`}
      className="group block rounded-xl border border-hairline bg-card px-4 py-3.5 transition-colors duration-150 hover:border-hairline-strong"
    >
      <span className="flex items-center gap-3 sm:gap-4">
        <MarketTile market={market} />
        <span className="min-w-0 flex-1">
          <Title market={market} />
          {/* No "3 answers" count: all three are printed directly below,
              and anything past three already says "and N more". A bare
              "5mo" was the only unlabelled number left on the screen. */}
          <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Closes market={market} />
            <ExitBadge read={exit} quiet />
          </span>
        </span>
        <ChevronRight
          className="h-4 w-4 flex-shrink-0 text-ink-3 transition-transform duration-150 group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </span>
      <span className="mt-3 block space-y-2 pl-0 sm:pl-[52px]">
        {top.map((a, i) => {
          const hue = hueFor(top, i);
          return (
            <span key={`${a.outcome}-${a.side.side}`} className="block">
              <span className="flex items-baseline justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={cn("h-2 w-2 flex-shrink-0 rounded-full", hue.dot)}
                  />
                  <span className="truncate text-[13px] text-ink-2">{a.label}</span>
                </span>
                <span className="flex-shrink-0 text-[13px] font-semibold text-ink tabular-numeric">
                  {chanceShort(a.chance)}
                </span>
              </span>
              <span className="mt-1 block">
                <Bar value={a.chance} hue={hue} />
              </span>
            </span>
          );
        })}
        {rest > 0 && <span className="block pt-0.5 text-[12px] text-ink-3">and {rest} more</span>}
      </span>
    </Link>
  );
}

/* ── your money ───────────────────────────────────────────────────── */

/**
 * Everything about your own money, above the fold.
 *
 * This used to be a one line strip: a total, and a sentence under it if
 * you held anything. Adding money, taking it out, and seeing what you
 * had open all lived on a second screen you had to scroll to find, which
 * is exactly backwards -- those are the things a person opens the app to
 * do, and the market list is what they browse once they are done.
 *
 * So the five answers are here, in the order they get asked: what have I
 * got, am I up or down, what is still running, and the two buttons. The
 * sheets open over the list rather than navigating, because leaving the
 * markets to put money in and then having to find your way back is the
 * same scroll in a different direction.
 *
 * The total still leads in money and the up or down is still a sentence
 * rather than a signed number against a coloured arrow. The amount is
 * coloured, which is as far as that goes: the word "up" or "down" is
 * always next to it, so the colour is never the only thing saying which.
 */
function MoneyHeader({ owner }: { owner: string }) {
  const { data: key, isLoading: keyLoading } = useTradingKey(owner);
  const { positions, total, isLoading } = usePositions(owner);
  const { data: cash } = useMarketsCash(owner);
  // Only once nothing is running: with a position on screen the strip
  // already has a subject, and a result from last week under a live
  // market reads as a figure about that market.
  const { results } = useHistory(owner);
  const latest = positions.length === 0 ? results[0] : undefined;
  // Local, owner-independent: what this browser actually holds.
  const { data: onDevice } = useDeviceAccounts();
  const stranded = (onDevice?.length ?? 0) > 0;
  const [adding, setAdding] = useState(false);
  const [takingOut, setTakingOut] = useState(false);

  const spare = cash?.cash ?? 0;
  const worth = total.value + spare;

  if (keyLoading && key === undefined) {
    return <Skeleton className="mb-5 h-[112px] w-full rounded-xl" />;
  }
  /**
   * The device holds an account this sign-in cannot see.
   *
   * `loadSealed` returning null means one of two very different things:
   * nobody here has a markets account, or this browser cannot tell which
   * of the Safe's spellings the account was filed under. Both used to
   * take this branch, so somebody with money on a market opened Markets
   * and found the balance simply absent -- no figure, no row, no link to
   * their own account. Absent is the one thing it must never be.
   */
  if (!key && stranded) {
    return (
      <Link
        to="/app/events/account"
        data-testid="events-reconnect"
        className="mb-5 flex items-center gap-3.5 rounded-xl border border-hairline bg-card px-4 py-4"
      >
        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-hue-amber-tint">
          <Wallet className="h-[19px] w-[19px] text-hue-amber" strokeWidth={1.9} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-semibold text-ink">
            Your account is on this device
          </span>
          <span className="mt-0.5 block text-[12.5px] leading-relaxed text-ink-2">
            Rift lost track of which one is yours. Nothing has moved. Tap to bring it back.
          </span>
        </span>
        <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
      </Link>
    );
  }
  // No account anywhere: no header. An empty $0.00 above a list someone
  // is still deciding whether to care about is the fastest way to look
  // broken, and the invitation to open one belongs on the answer they
  // tap, not above a list they have not read.
  if (!key) return null;
  if (isLoading && !positions.length && cash === undefined) {
    return <Skeleton className="mb-5 h-[112px] w-full rounded-xl" />;
  }

  return (
    <section
      data-testid="events-money-strip"
      className="mb-5 rounded-xl border border-hairline bg-card px-4 py-4"
    >
      {/* Wrapping, not a breakpoint on each piece.

          At 390px the one row layout put a 9px tile, a label, a 26px
          number and two buttons across 350 usable pixels: "Your money
          here" broke over two lines, the buttons squeezed it, and the
          amount ended up somewhere under the label rather than reading
          as the headline. The button group is full width below sm and
          auto above it, so on a phone it wraps to its own row and the
          balance gets the whole line it needs. */}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-4">
        {/* The balance is the way in to the account screen, and it has to
            be, because the link that used to do it only appears once
            something is running. Replacing the old all-over Link with
            buttons left someone with no positions no route to their own
            account except a "How it works" line under the whole list. */}
        <Link
          to="/app/events/account"
          data-testid="events-account-link"
          className="group flex min-w-0 flex-1 items-center gap-3.5"
        >
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-hue-teal-tint">
            <Wallet
              className="h-[19px] w-[19px] text-hue-teal"
              strokeWidth={1.9}
              aria-hidden="true"
            />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12px] font-medium text-ink-3">
              Your money here
            </span>
            <span className="mt-1 flex items-center gap-1">
              <span
                data-testid="events-money-total"
                className="text-[28px] font-semibold leading-none tracking-[-0.025em] text-ink tabular-numeric"
              >
                {usd(worth)}
              </span>
              <ChevronRight
                className="h-4 w-4 flex-shrink-0 text-ink-3 transition-transform duration-150 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </span>
          </span>
        </Link>
        <div className="flex w-full gap-2 sm:w-auto">
          <Button
            size="sm"
            className="flex-1 sm:flex-none"
            onClick={() => setAdding(true)}
            data-testid="events-add-money"
          >
            <ArrowDownToLine className="h-4 w-4" aria-hidden="true" />
            Add
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="flex-1 sm:flex-none"
            onClick={() => setTakingOut(true)}
            data-testid="events-take-out"
            disabled={worth < 0.01}
          >
            <ArrowUpFromLine className="h-4 w-4" aria-hidden="true" />
            Take out
          </Button>
        </div>
      </div>

      {positions.length > 0 ? (
        <div className="mt-3.5 border-t border-hairline pt-3">
          {/* `value` names the subject, because the headline above also
              counts money that is not on a market. */}
          <MoneyNote
            cost={total.cost}
            pnl={total.pnl}
            value={total.value}
            testId="events-money-note"
          />
          {/* One market running goes to that market, which is what the
              words say. It used to go to the money screen for any
              number, and with exactly one position that is a stop on
              the way to the page somebody actually meant. */}
          <Link
            to={
              positions.length === 1 && positions[0].market
                ? `/app/events/${positions[0].market.key}`
                : "/app/events/account"
            }
            data-testid="events-open-trades"
            className="mt-2 inline-flex items-center gap-1 text-[13px] font-semibold text-accent-primary hover:underline"
          >
            {positions.length === 1 ? "1 market running" : `${positions.length} markets running`}
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      ) : (
        <div className="mt-3.5 border-t border-hairline pt-3">
          {/* The case this used to read wrong. A market that resolves is
              deleted at the venue: the position leaves the list, the
              payout turns up as cash, and this strip went from "1 market
              running" to "Nothing running yet" with a different number
              above it and no word about why. */}
          {latest ? (
            <>
              <p className="text-[13px] leading-relaxed text-ink-2" data-testid="events-latest-result">
                {latest.won ? (
                  <>
                    <span className="font-semibold text-ink">
                      {latest.label ?? latest.title ?? "A market you were on"}
                    </span>{" "}
                    happened. You were paid{" "}
                    <span className="font-semibold text-ink tabular-numeric">
                      {usd(latest.amount)}
                    </span>
                    , and it is in the total above.
                  </>
                ) : (
                  <>
                    <span className="font-semibold text-ink">
                      {latest.label ?? latest.title ?? "A market you were on"}
                    </span>{" "}
                    got its result and did not happen, so it paid nothing.
                  </>
                )}
              </p>
              <Link
                to="/app/events/account"
                data-testid="events-see-results"
                className="mt-2 inline-flex items-center gap-1 text-[13px] font-semibold text-accent-primary hover:underline"
              >
                See results
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </>
          ) : (
            <p className="text-[13px] text-ink-2">
              {spare >= 0.01
                ? "Nothing running yet. Pick something below."
                : "Add money and pick something below."}
            </p>
          )}
        </div>
      )}

      <AddMoneySheet owner={owner} open={adding} onClose={() => setAdding(false)} />
      <TakeOutSheet owner={owner} open={takingOut} onClose={() => setTakingOut(false)} />
    </section>
  );
}

/* ── the screen ───────────────────────────────────────────────────── */

function EventsScreen() {
  const owner = useSafeAddress();
  const { data, isLoading, isError, refetch } = useMarkets();
  const [cat, setCat] = useState<Category | "All">("All");
  const [q, setQ] = useState("");
  const navigate = useNavigate();

  // Read from the venue's own day summary, not inferred from the
  // listing. See useTraded: it quotes 660 outcome sides and trades
  // fewer than 400 of them, and the difference is one-way doors.
  const { data: traded, isLoading: checking } = useTraded();

  const markets = useMemo(() => {
    const all = (data ?? []).filter(
      (m) => SHOWN.includes(m.category) && !isClosed(m) && hasTraded(m, traded),
    );
    const needle = q.trim().toLowerCase();
    const matched = needle
      ? all.filter(
          (m) =>
            m.title.toLowerCase().includes(needle) ||
            m.answers.some((a) => a.label.toLowerCase().includes(needle)),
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
    const when = (m: Market) => deadline(m) ?? Infinity;
    return [...scoped].sort((a, b) => {
      const ia = when(a) < soon ? 1 : 0;
      const ib = when(b) < soon ? 1 : 0;
      if (ia !== ib) return ia - ib;
      if (when(a) !== when(b)) return when(a) - when(b);
      return a.title.localeCompare(b.title);
    });
  }, [data, cat, q, traded]);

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

      {/* Always mounted. This used to be gated on the key, which meant
          a browser that could not resolve which account was its own
          rendered no balance at all -- the one state it must never be
          in. The header decides for itself what to show, including
          nothing, and including the way back. */}
      <MoneyHeader owner={owner} />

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
          const look = t === "All" ? null : CATEGORY_LOOK[t];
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
              {/* The glyph keeps its category's hue when the pill is off,
                  which is what makes the row scannable; on the selected
                  pill it goes white, because there the fill is the
                  signal and a second colour would compete with it. */}
              {look && (
                <look.Icon
                  className={cn("h-[15px] w-[15px]", on ? "text-white" : look.fg)}
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
              )}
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
      ) : (isLoading && !data) || (checking && !traded) ? (
        // Waiting on the volume read too -- one request, under a second.
        // Showing the full list and then removing a third of it would
        // rearrange the page under somebody's thumb. If that read fails
        // this does not wait for it: the list arrives unfiltered rather
        // than not at all.
        <div className="space-y-2.5" data-testid="events-loading">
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
            <li key={m.key}>{isYesNo(m) ? <YesNoCard market={m} /> : <NamedCard market={m} />}</li>
          ))}
        </ul>
      )}

      {/* The only words on the screen explaining the mechanic, and the one
          sentence someone needs: the chance is the price, and a win pays a
          fixed amount back. */}
      {/* Said once, at the bottom, because a shorter list than the venue
          has is a decision somebody should know was made for them --
          and NOT said when the volume read failed, because then no such
          decision was made and the list is everything. */}
      {!!markets.length && !!traded && (
        <p
          className="mt-5 text-center text-[12px] leading-relaxed text-ink-3"
          data-testid="events-only-traded"
        >
          Only markets people are trading today are listed, so there is somebody to sell back
          to.
        </p>
      )}

      {!!markets.length && (
        <p className="mt-4 text-center text-[12.5px] leading-relaxed text-ink-3">
          The less likely something is, the more you get back if it happens.{" "}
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
  if (!marketsOpen()) return <Navigate to="/app" replace />;
  return <EventsScreen />;
}
