/**
 * Your money: what you have, how it is doing, and how to get it out.
 *
 * ONE BALANCE, ONE PAIR OF ACTIONS. The venue keeps money in two wallets
 * and a deposit lands in the one you cannot spend from, which this screen
 * used to show as a "Cash" figure, an "Arriving" figure and a button
 * between them. Nobody has an opinion about which of a venue's wallets
 * holds their money. Both are added up into one number now and the
 * shuffling happens inside whatever action needs it, for the same single
 * passkey prompt (see use-markets.ts).
 *
 * The account itself is a key held on this device, sealed under a
 * passkey. Rift never sees it, which is exactly why the recovery phrase
 * still gets a whole card: a self-custody account without a readable
 * backup story is a trap, however plain the rest of the screen is.
 */
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Copy,
  ChevronDown,
  ChevronLeft,
  ExternalLink,
  Hash,
  Minus,
  Plus,
  Sparkles,
  Trophy,
  Undo2,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, Page, PageHeader, Skeleton } from "@/v2/ui";
import { marketsOpen } from "@/v2/lib/hyperliquid/flag";
import { useSafeAddress, useTradingKey } from "@/v2/lib/hyperliquid/use-hyperliquid";
import {
  useMarketsCash,
  usePositions,
  useHistory,
  useDeviceAccounts,
  useMeasured,
  useAccountCurve,
  ACCOUNT_RANGES,
  type AccountRange,
  type Position,
  type Entry,
} from "@/v2/lib/hyperliquid/use-markets";
import { payoutOf, tradeSays, usd } from "./format";
import { MoneyNote, CashOutSheet, PositionRow } from "./money";
import { AddMoneySheet, TakeOutSheet } from "./transfer";
import {
  markTermsAccepted,
  needsBackup,
  needsTerms,
  type SealedTradingKey,
} from "@/v2/lib/hyperliquid/trading-key";
import { BackupFirst, RecoveryPhraseCard } from "./recovery-phrase";
import { RestoreCard } from "./restore";
import { AcceptRisks, allTicked, RiskChecklist, RISKS, TermsLink } from "./terms";
import { AccountsOnDevice, ReconnectAccount } from "./accounts-on-device";
import { OtherDeviceNote, useAccountsElsewhere } from "./other-device";
import { AccountChart, ResolutionChart, Segmented } from "./chart";

/* ── the balance ──────────────────────────────────────────────────── */

function Balance({
  owner,
  onAdd,
  onTakeOut,
}: {
  owner: string;
  onAdd: () => void;
  onTakeOut: () => void;
}) {
  const { data: cash, isLoading } = useMarketsCash(owner);
  const { positions, total } = usePositions(owner);
  const spare = cash?.cash ?? 0;
  const worth = spare + total.value;

  return (
    <section className="rounded-xl border border-hairline bg-card px-5 py-5" data-testid="account-balance">
      <p className="text-[12px] font-medium text-ink-3">Your money here</p>
      {isLoading && cash === undefined ? (
        <Skeleton className="mt-1.5 h-9 w-36 rounded-md" />
      ) : (
        <p className="mt-1 text-[34px] font-semibold leading-none tracking-[-0.02em] text-ink tabular-numeric">
          {usd(worth)}
        </p>
      )}

      {positions.length > 0 && (
        <MoneyNote
          cost={total.cost}
          pnl={total.pnl}
          value={total.value}
          className="mt-2.5"
          testId="account-money-note"
        />
      )}

      {/* Only once there is something to split. With nothing on a market
          the two rows restate the headline and then say "In 0 markets
          $0.00", which is three figures for one number. */}
      {positions.length > 0 && (
        <dl className="mt-4 space-y-2 border-t border-hairline pt-3.5">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[13px] text-ink-3">Ready to use</dt>
            <dd className="text-[13.5px] font-semibold text-ink tabular-numeric">{usd(spare)}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[13px] text-ink-3">
              {positions.length === 1 ? "In 1 market" : `In ${positions.length} markets`}
            </dt>
            <dd className="text-[13.5px] font-semibold text-ink tabular-numeric">
              {usd(total.value)}
            </dd>
          </div>
        </dl>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button size="lg" onClick={onAdd} data-testid="account-add">
          <ArrowDownToLine className="h-4 w-4" aria-hidden="true" />
          Add money
        </Button>
        <Button size="lg" variant="secondary" onClick={onTakeOut} data-testid="account-take-out">
          <ArrowUpFromLine className="h-4 w-4" aria-hidden="true" />
          Take out
        </Button>
      </div>
    </section>
  );
}

/* ── what you are holding ─────────────────────────────────────────── */

function Holdings({
  positions,
  onCashOut,
}: {
  positions: Position[];
  onCashOut: (p: Position) => void;
}) {
  if (!positions.length) return null;
  return (
    <section data-testid="account-holdings">
      <h2 className="mb-2.5 text-[13px] font-semibold text-ink-2">What your money is on</h2>
      <div className="space-y-2.5">
        {positions.map((p) => (
          <PositionRow
            key={`${p.outcome}-${p.side}`}
            position={p}
            onCashOut={() => onCashOut(p)}
          />
        ))}
      </div>
    </section>
  );
}

/* ── history ──────────────────────────────────────────────────────── */

/** Dec 8 · 14:32, in the reader's own timezone. */
function when(t: number): string {
  return new Date(t).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** The icon and tint for each kind of line, so the list reads at a glance. */
function look(e: Entry) {
  if (e.kind === "settle") {
    // Whether it PAID, not whether it "won" -- see payoutOf.
    return payoutOf(e.amount, e.px) === "none"
      ? { Icon: XCircle, fg: "text-ink-3", bg: "bg-surface-subtle" }
      : { Icon: Trophy, fg: "text-success", bg: "bg-tint-success" };
  }
  if (e.kind === "buy") return { Icon: Plus, fg: "text-hue-blue", bg: "bg-hue-blue-tint" };
  if (e.kind === "merge") return { Icon: Undo2, fg: "text-ink-2", bg: "bg-surface-subtle" };
  return { Icon: Minus, fg: "text-hue-violet", bg: "bg-hue-violet-tint" };
}

/**
 * Where to go and check the price yourself.
 *
 * The one place in Markets that points off Rift. It earns that: a
 * result somebody can only take our word for is not a result, and the
 * price feed a market settles on is public. The link text names no
 * venue -- the address does, which is unavoidable and is the point.
 */
function sourceUrl(coin: string): string | null {
  // Only a plain instrument has a page at a predictable address. The
  // venue's own prefixed symbols do not, and a link that 404s is worse
  // than no link.
  if (!/^[A-Z0-9]{2,12}$/.test(coin)) return null;
  return `https://app.hyperliquid.xyz/trade/${coin}`;
}

/** $47,419 / $59.572 -- the precision the instrument actually trades in. */
function price(v: number): string {
  const dp = v < 10 ? 3 : v < 1000 ? 2 : 0;
  return "$" + v.toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

/**
 * How a result was reached, shown rather than asserted.
 *
 * A price market settles on a named instrument at a named time against
 * a named level -- nothing about it is a judgement call, which means it
 * can be proved. Both halves of the proof are read back from the venue
 * and neither is Rift's word for it: the rule comes from the
 * specification the venue keeps permanently for every settled market,
 * and the price it points at is the underlying instrument's own
 * history, which outlives the market by design.
 *
 * Folded by default. Somebody who accepts the result should not have to
 * scroll past the arithmetic, and somebody who does not should not have
 * to ask anyone for it.
 */
function HowItSettled({ entry }: { entry: Entry }) {
  const [open, setOpen] = useState(false);
  const rule = entry.rule;
  const { data: measured, isLoading } = useMeasured(open ? rule : undefined);
  // Some markets are settled with the number stated outright. That is
  // the venue's own figure rather than a minute of history read back,
  // so it is shown even where there is no rule to measure against.
  const stated = entry.settled?.price;
  if (!rule) {
    if (stated === undefined) return null;
    return (
      <div className="mt-2.5 border-t border-hairline pt-2.5">
        <p className="text-[12.5px] leading-relaxed text-ink-2" data-testid="how-settled-stated">
          It was settled at{" "}
          <span className="font-semibold text-ink tabular-numeric">{price(stated)}</span>. Nothing
          about it is anyone's opinion.
        </p>
      </div>
    );
  }

  const url = sourceUrl(rule.coin);
  const got = measured?.at;
  const at = new Date(rule.at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  // What the rule required of the side that was HELD. Side 1 is the
  // negation of side 0, so the requirement flips with it.
  const yes = entry.side === 0;

  return (
    <div className="mt-2.5 border-t border-hairline pt-2.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        data-testid="how-settled-toggle"
        className="flex cursor-pointer items-center gap-1 text-[12.5px] font-semibold text-accent-primary hover:underline"
      >
        {open ? "Hide the detail" : "How this settled"}
        <ChevronDown
          className={cn("h-3.5 w-3.5 transition-transform duration-150", open && "rotate-180")}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div className="mt-2.5" data-testid="how-settled">
          {/* A proportional market is not a yes-or-no about a range, so
              it does not get the "had to" frame. Saying somebody "had to
              finish between" two numbers describes a bet they did not
              make, and makes a partial payout look like a mistake. */}
          {rule.test === "band" ? (
            <p className="text-[12.5px] leading-relaxed text-ink-2" data-testid="how-settled-rule">
              This one paid by degree rather than yes or no.{" "}
              <span className="font-semibold text-ink">{rule.coin}</span> at {at}{" "}
              decided it: your side was paid more the {yes ? "higher" : "lower"} it finished
              between{" "}
              <span className="font-semibold text-ink tabular-numeric">{price(rule.level)}</span>
              {" and "}
              <span className="font-semibold text-ink tabular-numeric">
                {price(rule.upper ?? rule.level)}
              </span>
              {" — all of it at "}
              <span className="font-semibold text-ink tabular-numeric">
                {price(yes ? (rule.upper ?? rule.level) : rule.level)}
              </span>
              {yes ? " or above, and nothing at " : " or below, and nothing at "}
              <span className="font-semibold text-ink tabular-numeric">
                {price(yes ? rule.level : (rule.upper ?? rule.level))}
              </span>
              {yes ? " or below." : " or above."}
            </p>
          ) : (
            <p className="text-[12.5px] leading-relaxed text-ink-2" data-testid="how-settled-rule">
              <span className="font-semibold text-ink">{rule.coin}</span> had to{" "}
              {rule.test === "touch" ? (
                <>
                  {yes ? "reach " : "never reach "}
                  <span className="font-semibold text-ink tabular-numeric">{price(rule.level)}</span>
                </>
              ) : (
                <>
                  {yes ? "be above " : "be at or below "}
                  <span className="font-semibold text-ink tabular-numeric">{price(rule.level)}</span>
                </>
              )}
              {rule.test === "touch" ? " at any point before " : " at "}
              {at}.
            </p>
          )}
          {stated !== undefined ? (
            /* The venue stated the settling number itself, which beats
               reading a minute of history back and calling it the same
               thing. */
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2" data-testid="how-settled-stated">
              It settled at{" "}
              <span className="font-semibold text-ink tabular-numeric">{price(stated)}</span>.
            </p>
          ) : isLoading && !measured ? (
            <Skeleton className="mt-2 h-4 w-40 rounded" />
          ) : got === undefined ? (
            /* The feed did not serve that minute. Saying nothing beats
               quoting a neighbouring minute as though it were the one
               the rule names. */
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-3" data-testid="how-settled-unknown">
              The price for that exact minute is not being served right now. The link below is the
              same history the result was taken from.
            </p>
          ) : (
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2" data-testid="how-settled-measured">
              It was <span className="font-semibold text-ink tabular-numeric">{price(got)}</span>.
            </p>
          )}
          {!!measured?.path.length && (
            <ResolutionChart
              coin={rule.coin}
              /* A range has two bounds and the plot draws one line, so
                 it gets none: the sentence above carries both numbers
                 and a single bound drawn alone would read as the rule. */
              level={rule.test === "band" ? undefined : rule.level}
              at={rule.at}
              path={measured.path}
              className="mt-2.5"
            />
          )}
          {/* Which number is on screen changes what the caveat is
              about. The venue's own settling figure needs no hedging --
              only the CHART beside it can sit off, because that is a
              single minute against an average. A figure we measured
              ourselves is the thing that might be slightly off. */}
          <p className="mt-2 text-[11.5px] leading-relaxed text-ink-3">
            {stated !== undefined
              ? rule.seconds
                ? `That figure is the venue's own, taken as the ${rule.seconds}-second average ending at that moment, so the single minute drawn here can sit slightly off it.`
                : "That figure is the venue's own."
              : rule.seconds
                ? `Settled on the ${rule.seconds}-second average around that moment, so it can sit slightly off the single minute drawn here.`
                : "Settled on the price at that moment."}{" "}
            Nothing about it is anyone's opinion.
          </p>
          {url && (
            <a
              href={url}
              target="_blank"
              rel="noreferrer noopener"
              data-testid="how-settled-source"
              className="mt-2 inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent-primary hover:underline"
            >
              Check the price yourself
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

function HistoryRow({ entry }: { entry: Entry }) {
  const { Icon, fg, bg } = look(entry);
  // A buy realises nothing, so it gets no figure rather than a zero that
  // reads as breaking even.
  const shows = entry.kind !== "buy" && Math.abs(entry.pnl) >= 0.005;
  return (
    <li
      className="rounded-lg border border-hairline bg-card px-3.5 py-3"
      data-testid={`history-${entry.kind}-${entry.coin.replace(/^#/, "")}`}
    >
      <div className="flex items-start gap-3">
        <span className={cn("flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg", bg)}>
          <Icon className={cn("h-4 w-4", fg)} strokeWidth={1.9} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-medium leading-snug text-ink">
            {entry.label ?? entry.title ?? "A market you were on"}
          </p>
          {!!entry.title && !!entry.label && entry.title !== entry.label && (
            <p className="mt-0.5 truncate text-[12px] text-ink-3">{entry.title}</p>
          )}
          <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">{tradeSays(entry)}</p>
          <p className="mt-1 text-[11.5px] text-ink-3">{when(entry.time)}</p>
          {entry.kind === "settle" && <HowItSettled entry={entry} />}
        </div>
        {shows && (
          <p
            className={cn(
              "flex-shrink-0 text-[13.5px] font-semibold tabular-numeric",
              entry.pnl > 0 ? "text-success" : "text-danger",
            )}
          >
            {entry.pnl > 0 ? "+" : "−"}
            {usd(Math.abs(entry.pnl))}
          </p>
        )}
      </div>
    </li>
  );
}

/** How many lines before the list folds. A month of trading is long. */
const FIRST_PAGE = 8;

/**
 * Everything this account has done.
 *
 * This section exists because of a real question: "the market closed and
 * I cannot see my money". Nothing was wrong with the money -- a resolved
 * market is deleted at the venue, the position leaves the balance and
 * the payout arrives as cash, so the position silently disappeared and
 * the headline silently went up. Correct, and unreadable. Fills are the
 * only place any of it is written down, and nothing used to read them.
 */
function HistorySection({ owner }: { owner: string }) {
  const { entries, realised, isLoading } = useHistory(owner);
  const [all, setAll] = useState(false);
  if (isLoading && !entries.length) {
    return <Skeleton className="h-[120px] w-full rounded-xl" data-testid="history-loading" />;
  }
  if (!entries.length) return null;
  const shown = all ? entries : entries.slice(0, FIRST_PAGE);
  const up = realised > 0;
  return (
    <section data-testid="account-history">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h2 className="text-[13px] font-semibold text-ink-2">Your trades</h2>
        {Math.abs(realised) >= 0.005 && (
          <p className="text-[12.5px] text-ink-3" data-testid="history-realised">
            Finished markets:{" "}
            <span className={cn("font-semibold tabular-numeric", up ? "text-success" : "text-danger")}>
              {up ? "up" : "down"} {usd(Math.abs(realised))}
            </span>
          </p>
        )}
      </div>
      <ul className="space-y-2.5">
        {shown.map((e) => (
          <HistoryRow key={`${e.coin}-${e.time}-${e.kind}`} entry={e} />
        ))}
      </ul>
      {!all && entries.length > FIRST_PAGE && (
        <button
          type="button"
          onClick={() => setAll(true)}
          data-testid="history-more"
          className="mt-2.5 cursor-pointer text-[13px] font-semibold text-accent-primary hover:underline"
        >
          Show all {entries.length}
        </button>
      )}
      <p className="mt-2.5 text-[12px] leading-relaxed text-ink-3" data-testid="history-note">
        Money for the right answer is added here as soon as a market gets its result. Nothing to
        claim. Anything still running is above.
      </p>
    </section>
  );
}

/* ── how it works ─────────────────────────────────────────────────── */

/**
 * Four things, in the order they matter to someone who has never done
 * this. The first one is the mechanic, stated in money rather than as a
 * price and a probability, because a chance and a price being the same
 * number is the thing people get wrong about this product.
 */
const RULES: [string, string][] = [
  [
    "The less likely it is, the more you get back",
    "Put $10 on something the market thinks is very likely and you get a little more than $10 back if it happens. Put $10 on a long shot and you could get several times that. Either way you get nothing back if it does not happen.",
  ],
  [
    "You can only lose what you put in",
    "There is no borrowing here, and a market can never ask you for more. The worst case is that the thing does not happen and you lose the amount you put in.",
  ],
  [
    "You can usually change your mind",
    "Cashing out means selling to somebody else, so it needs a buyer. Most markets have them and you can leave whenever you like. A quiet one may have none, and then you wait for the result. Every market says which it is before you put money in.",
  ],
  [
    "You get paid without asking",
    "When a market gets its result, money for the right answer turns up here on its own. A small amount goes to the market when you cash out or when it pays out.",
  ],
];

function HowItWorks() {
  return (
    <section className="rounded-xl border border-hairline bg-card px-5 py-5" data-testid="how-it-works">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-hue-blue-tint">
          <Sparkles className="h-[18px] w-[18px] text-hue-blue" strokeWidth={1.9} aria-hidden="true" />
        </span>
        <h2 className="mt-1.5 text-[15px] font-semibold text-ink">How it works</h2>
      </div>
      <dl className="mt-4 space-y-3.5">
        {RULES.map(([t, d]) => (
          <div key={t}>
            <dt className="text-[13.5px] font-semibold text-ink">{t}</dt>
            <dd className="mt-0.5 text-[13px] leading-relaxed text-ink-2">{d}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/* ── opening it ───────────────────────────────────────────────────── */

type AuthMode = "choose" | "create" | "signin";

/**
 * The front door, framed the way the question actually arrives in
 * someone's head: do you have a markets account, or do you need one.
 *
 * This used to be a create screen with the "I already have one" path
 * folded underneath three risk ticks, so a person restoring on a new
 * device had to read an offer to open a second account and then hunt
 * below it for the words field. Now the choice is the whole screen.
 * Each path still carries the same three ticks it always did -- opening
 * and restoring are the same commitment to the same money -- they are
 * simply no longer standing in front of the choice.
 */
function OpenAccount({ owner, onOpened }: { owner: string; onOpened: () => void }) {
  const [mode, setMode] = useState<AuthMode>("choose");
  const [adding, setAdding] = useState(false);
  const [risks, setRisks] = useState<boolean[]>(RISKS.map(() => false));
  const ready = allTicked(risks);
  // Looked up only on this screen, the one place the answer changes what
  // somebody should do.
  const { data: elsewhere } = useAccountsElsewhere(true);

  if (mode === "choose") {
    return (
      <>
        {/* First, before the choice. Somebody who already has an account
            needs to know that before they are offered a new one. */}
        <OtherDeviceNote found={elsewhere ?? []} onRestore={() => setMode("signin")} />
        <section
          className="rounded-xl border border-hairline bg-card px-5 py-7"
          data-testid="account-auth"
        >
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">
            Put money on what you think will happen
          </h2>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
            A markets account lives on this device and holds only what you move into it from your
            Rift wallet. The smallest amount is {usd(5)}, and you can only ever lose what you put in.
          </p>
          <Button
            block
            size="lg"
            className="mt-6"
            onClick={() => setMode("create")}
            data-testid="auth-create"
          >
            Create a markets account
          </Button>
          <button
            type="button"
            onClick={() => setMode("signin")}
            data-testid="auth-signin"
            className="mt-3.5 w-full cursor-pointer text-center text-[13.5px] font-medium text-accent-primary hover:underline"
          >
            I already have a markets account
          </button>
          <TermsLink className="mt-5 text-center" />
        </section>
      </>
    );
  }

  const back = (
    <button
      type="button"
      onClick={() => setMode("choose")}
      data-testid="auth-back"
      className="-ml-1 flex cursor-pointer items-center gap-1 text-[13px] font-medium text-ink-3 transition-colors hover:text-ink"
    >
      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      Back
    </button>
  );

  if (mode === "create") {
    return (
      <>
        {back}
        <section
          className="rounded-xl border border-hairline bg-card px-5 py-6"
          data-testid="account-open"
        >
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">
            Create a markets account
          </h2>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
            Move some money across from your Rift wallet and you are in. The smallest amount is{" "}
            {usd(5)}, and you can only ever lose what you put in. Money you have not put on a market
            comes back to your wallet whenever you want it.
          </p>
          <p className="mt-2.5 text-[13px] leading-relaxed text-ink-2">
            You get twelve recovery words to write down, and this device locks the account with your
            passkey.
          </p>
          {/* The ticks sit between the pitch and the button on purpose. On
              their own screen they are a hurdle to clear before the real
              thing; here they are part of reading what this is. */}
          <div className="mt-5 border-t border-hairline pt-4">
            <p className="text-[13px] font-semibold text-ink">
              Three things that can happen to your money
            </p>
            <div className="mt-3">
              <RiskChecklist checked={risks} onChange={setRisks} idPrefix="open-risk" />
            </div>
          </div>
          <Button
            block
            size="lg"
            className="mt-5"
            disabled={!ready}
            onClick={() => setAdding(true)}
            data-testid="account-open-add"
          >
            <ArrowDownToLine className="h-4 w-4" aria-hidden="true" />
            Add money to start
          </Button>
          <TermsLink className="mt-3 text-center" />
        </section>
        <HowItWorks />
        <AddMoneySheet
          owner={owner}
          open={adding}
          onClose={() => setAdding(false)}
          onAdded={() => {
            // The record does not exist until the deposit makes it, so the
            // ticks are stamped on afterwards rather than passed in.
            void markTermsAccepted(owner).then(onOpened);
          }}
        />
      </>
    );
  }

  // signin: the same three ticks as opening -- reaching an account that
  // already holds money is the same commitment as making one -- then the
  // words. The restore card opens itself the instant the ticks are done
  // (openSignal), so nobody has to find a second control for the thing
  // they came here for.
  return (
    <>
      {back}
      <section
        className="rounded-xl border border-hairline bg-card px-5 py-6"
        data-testid="account-signin"
      >
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">
          I have a markets account
        </h2>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
          Your twelve recovery words bring it back on this device. First, the same three things
          everyone ticks before using a market.
        </p>
        <div className="mt-5 border-t border-hairline pt-4">
          <RiskChecklist checked={risks} onChange={setRisks} idPrefix="open-risk" />
        </div>
        <TermsLink className="mt-4" />
      </section>
      {ready ? (
        <RestoreCard
          owner={owner}
          existing={null}
          openSignal={1}
          onRestored={() => void markTermsAccepted(owner).then(onOpened)}
        />
      ) : null}
    </>
  );
}

/**
 * The address this account's money is held under.
 *
 * It was shown nowhere, and that turned an ordinary question -- "my
 * balance says zero, where did my deposit go" -- into something only
 * a block explorer and the source could answer. A deposit lands at this
 * address and nowhere else, so a person should be able to read it off
 * the screen and check it themselves.
 *
 * Deliberately not called a wallet or a key. It is the account number,
 * it is safe to show anyone, and the twelve words are the secret.
 */
function AccountAddress({ record }: { record: SealedTradingKey }) {
  const [copied, setCopied] = useState(false);
  const address = record.address;

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // A denied clipboard is not worth an error state: the address is
      // on the screen in full and can be read off it.
    }
  }

  return (
    <section
      className="rounded-xl border border-hairline bg-card px-5 py-5"
      data-testid="account-address"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-hue-teal-tint">
          <Hash className="h-[18px] w-[18px] text-hue-teal" strokeWidth={1.9} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold text-ink">Your account number</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
            Money you add is held here. Safe to show anyone.
          </p>
        </div>
      </div>
      <p
        data-testid="account-address-value"
        className="mt-3.5 break-all rounded-lg bg-surface-subtle px-3 py-2.5 font-mono text-[12.5px] leading-relaxed text-ink-2"
      >
        {address}
      </p>
      <button
        type="button"
        onClick={() => void copy()}
        data-testid="account-address-copy"
        className="mt-2.5 inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-semibold text-accent-primary hover:underline"
      >
        {copied ? (
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        {copied ? "Copied" : "Copy"}
      </button>
    </section>
  );
}

/**
 * How this account has gone, drawn.
 *
 * The balance above says where it stands this second. That is the only
 * number the screen had, and it cannot answer the question people
 * actually come back to check: is this going up or down, and since
 * when. A person who was up a dollar at noon and is down two by four
 * learns nothing from "down two".
 *
 * The venue keeps the history per account, every window in one answer,
 * so the range buttons cost nothing. Worth is the default, because it
 * is the number on the card above it; Profit is the one being asked
 * about, with a dashed nought so being under water is seen rather than
 * worked out from a minus sign.
 */
function AccountCurve({ owner }: { owner: string }) {
  const [range, setRange] = useState<AccountRange>("day");
  const [profit, setProfit] = useState(false);
  const { data, isLoading } = useAccountCurve(owner);
  const curve = data?.[range];
  // Nothing at all, on any window, means an account too new to have a
  // history. A card explaining that it has no line is worse than no
  // card: the balance above already says what they have.
  const anything = Object.values(data ?? {}).some((c) => (c?.value.length ?? 0) >= 2);
  if (!isLoading && !anything) return null;

  return (
    <section className="space-y-2.5" data-testid="account-curve">
      <Segmented
        block
        options={[
          { id: "worth", label: "Worth" },
          { id: "profit", label: "Profit" },
        ]}
        value={profit ? "profit" : "worth"}
        onChange={(id) => setProfit(id === "profit")}
        testId="curve-modes"
        idPrefix="curve-mode"
      />
      <AccountChart
        value={curve?.value ?? []}
        profit={curve?.profit ?? []}
        showProfit={profit}
        loading={isLoading}
        ranges={ACCOUNT_RANGES}
        range={range}
        onRange={(id) => setRange(id as AccountRange)}
        intraday={range === "day"}
      />
    </section>
  );
}

/* ── the screen ───────────────────────────────────────────────────── */

function AccountScreen() {
  const owner = useSafeAddress();
  const { data: key, isLoading, refetch } = useTradingKey(owner);
  const { positions } = usePositions(owner);
  const [params] = useSearchParams();
  const next = params.get("next");
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [takingOut, setTakingOut] = useState(false);
  const [leaving, setLeaving] = useState<Position | null>(null);
  const [opening, setOpening] = useState(false);
  const qc = useQueryClient();
  // Asked of the device, not of the venue and not of the user record:
  // this is the one answer that cannot flip with the owner string.
  const { data: onDevice } = useDeviceAccounts();
  const stranded = !key && (onDevice?.length ?? 0) > 0;

  // Arriving from a market with ?next=: once the account exists, go back to
  // the thing they were trying to do rather than leaving them here. Unless
  // the phrase has never been written down, in which case that is the one
  // thing standing between them and a loss nobody can reverse, and it goes
  // first. Depends on backedUpAt too, so confirming it releases them.
  useEffect(() => {
    if (key && next && !needsTerms(key) && !needsBackup(key)) navigate(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key?.address, key?.backedUpAt, key?.acceptedTermsAt]);

  if (isLoading && key === undefined) {
    return (
      <Page width="narrow">
        <PageHeader title="Your money" back="/app/events" />
        <Skeleton className="h-[140px] w-full rounded-xl" />
      </Page>
    );
  }

  // Two gates, in the order a person needs them: understand what can
  // happen to the money, then protect the account holding it. Both only
  // stand in the way of someone on their way to a buy; opening this
  // screen directly shows the account, not a wall.
  const gateTerms = !!key && !!next && needsTerms(key);
  const gateBackup = !!key && !!next && !gateTerms && needsBackup(key);
  // The gate replaces the whole screen, so the title has to follow it:
  // "Your money" over "write these words down" reads like two screens.
  const gating = gateTerms || gateBackup;

  return (
    <Page width="narrow">
      <PageHeader
        title={gating ? "One thing first" : !key ? "Markets account" : "Your money"}
        back="/app/events"
      />
      <div className="space-y-4">
        {gateTerms ? (
          <AcceptRisks owner={owner} onAccepted={() => void refetch()} />
        ) : gateBackup ? (
          <BackupFirst
            owner={owner}
            record={key}
            onSaved={() => {
              void refetch();
              navigate(next);
            }}
          />
        ) : !key ? (
          /* The device holds an account this sign-in cannot see. Offering
             to open a second one here is how money gets stranded, so the
             way back comes first and opening a new one is the thing you
             have to ask for. */
          stranded ? (
            <>
              <ReconnectAccount
                owner={owner}
                onPinned={() => {
                  void qc.invalidateQueries({ queryKey: ["hl"] });
                  void refetch();
                }}
              />
              {opening ? (
                <OpenAccount
                  owner={owner}
                  onOpened={() => {
                    void refetch();
                    if (next) navigate(next);
                  }}
                />
              ) : (
                /* This was grey text, which is not a control a person
                   finds when they are looking for one: the screen read
                   as "you already have an account" and nothing else.
                   The deliberate part stays -- bringing the existing
                   account back is the primary action, because opening a
                   second one while the first holds money is how money
                   gets stranded -- but "none of these are mine" has to
                   be a button you can see. */
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setOpening(true)}
                  data-testid="open-another-anyway"
                  className="self-start"
                >
                  None of these are mine. Open a new account
                </Button>
              )}
            </>
          ) : (
            <OpenAccount
              owner={owner}
              onOpened={() => {
                void refetch();
                if (next) navigate(next);
              }}
            />
          )
        ) : (
          <>
            <Balance
              owner={owner}
              onAdd={() => setAdding(true)}
              onTakeOut={() => setTakingOut(true)}
            />
            <AccountCurve owner={owner} />
            <Holdings positions={positions} onCashOut={setLeaving} />
            <HistorySection owner={owner} />
            <HowItWorks />
            <AccountAddress record={key} />
            <AccountsOnDevice
              owner={owner}
              current={key}
              onSwitched={() => {
                void qc.invalidateQueries({ queryKey: ["hl"] });
                void refetch();
              }}
            />
            <RecoveryPhraseCard owner={owner} record={key} />
            <RestoreCard owner={owner} existing={key} onRestored={() => void refetch()} />
          </>
        )}
      </div>

      <AddMoneySheet owner={owner} open={adding} onClose={() => setAdding(false)} />
      <TakeOutSheet owner={owner} open={takingOut} onClose={() => setTakingOut(false)} />
      <CashOutSheet owner={owner} position={leaving} onClose={() => setLeaving(null)} />
    </Page>
  );
}

export default function AccountRoute() {
  if (!marketsOpen()) return <Navigate to="/app" replace />;
  return <AccountScreen />;
}
