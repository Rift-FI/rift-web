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
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import { ArrowDownToLine, ArrowUpFromLine, Check, Copy, Hash, Sparkles } from "lucide-react";
import { Button, Page, PageHeader, Skeleton } from "@/v2/ui";
import { marketsOpen } from "@/v2/lib/hyperliquid/flag";
import { useSafeAddress, useTradingKey } from "@/v2/lib/hyperliquid/use-hyperliquid";
import {
  useMarketsCash,
  usePositions,
  useAccountCurve,
  ACCOUNT_RANGES,
  type AccountRange,
  type Position,
} from "@/v2/lib/hyperliquid/use-markets";
import { usd } from "./format";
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
import { AccountsOnDevice } from "./accounts-on-device";
import { OtherDeviceNote, useAccountsElsewhere } from "./other-device";
import { AccountChart, Segmented } from "./chart";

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

function OpenAccount({ owner, onOpened }: { owner: string; onOpened: () => void }) {
  const [adding, setAdding] = useState(false);
  const [risks, setRisks] = useState<boolean[]>(RISKS.map(() => false));
  const ready = allTicked(risks);
  // Looked up only on the screen that offers to make a new account,
  // which is the only place the answer changes what somebody should do.
  const { data: elsewhere } = useAccountsElsewhere(true);
  const risksRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLDivElement>(null);

  /**
   * Restoring is behind the same three ticks as opening, because it is
   * the same commitment, so this cannot jump straight to the words. It
   * takes you to whichever is actually in the way.
   */
  function toRestore() {
    const target = ready ? restoreRef.current : risksRef.current;
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  return (
    <>
      {/* First, before the pitch. Somebody who already has an account
          needs to know that before they read an offer to make one. */}
      <OtherDeviceNote found={elsewhere ?? []} onRestore={toRestore} />
      <section className="rounded-xl border border-hairline bg-card px-5 py-6" data-testid="account-open">
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">
          Put money on what you think will happen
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
        <div className="mt-5 border-t border-hairline pt-4" ref={risksRef}>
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
      {/* Restoring from a phrase creates the account without spending a
          cent, so it has to refresh this screen too -- not only the
          deposit path. Leaving it out stranded someone who had just typed
          twelve correct words on the signup screen. */}
      {ready && (
        <div ref={restoreRef}>
          <RestoreCard
            owner={owner}
            existing={null}
            onRestored={() => void markTermsAccepted(owner).then(onOpened)}
          />
        </div>
      )}
      <AddMoneySheet
        owner={owner}
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={() => {
          // The record does not exist until one of these paths makes it,
          // so the ticks are stamped on afterwards rather than passed in.
          void markTermsAccepted(owner).then(onOpened);
        }}
      />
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
  const qc = useQueryClient();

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
      <PageHeader title={gating ? "One thing first" : "Your money"} back="/app/events" />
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
          <OpenAccount
            owner={owner}
            onOpened={() => {
              void refetch();
              if (next) navigate(next);
            }}
          />
        ) : (
          <>
            <Balance
              owner={owner}
              onAdd={() => setAdding(true)}
              onTakeOut={() => setTakingOut(true)}
            />
            <AccountCurve owner={owner} />
            <Holdings positions={positions} onCashOut={setLeaving} />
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
