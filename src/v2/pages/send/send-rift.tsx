/**
 * Send to another Rift user by handle.
 *
 * Narrower than the wallet send beside it in exactly one way: the recipient is
 * a handle rather than an address. It funds the transfer from the same
 * balances, through the same picker, because the alternative turned out worse
 * than the question about plumbing it was meant to spare people. This screen
 * used to pin itself to Base USDC and read only that one row of the balance,
 * so a sender holding USDT on Base, or USDC on Polygon, was told "0.00
 * available" and could not pay anybody - with the money sitting right there on
 * the home screen. Base USDC is still what gets chosen FOR them whenever it
 * covers the amount; it is no longer the only thing that can.
 *
 * Underneath it is the ordinary passkey-signed transfer: same preview, same
 * fee estimate, same limits. A handle resolves to a smart-account address, and
 * an ERC-4337 account has the same address on every EVM chain, so every one of
 * these balances reaches the same person.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { AlertTriangle, Check, Fingerprint, Loader2, Search, XCircle } from "lucide-react";
import useAggregateBalance from "@/hooks/data/use-aggregate-balance";
import { useTransactionFee } from "@/hooks/data/use-transaction-fee";
import useSendTranaction from "@/hooks/wallet/use-send-transaction";
import useAccountDeployed, { markAccountDeployed } from "@/hooks/wallet/use-account-deployed";
import useAnalytics from "@/hooks/use-analytics";
import { useResolvedHandle } from "@/hooks/data/use-username";
import useRates from "@/hooks/data/use-rates";
import { TOKEN_CURRENCY, formatApprox, formatMoney, localCurrency, maxInCurrency, parseCurrencyParam, quotable, rateFor, redenominate, toUsdc } from "@/lib/rates";
import { NOTE_MAX, normalizeHandle } from "@/lib/username";
import { checkAndSetTransactionLock } from "@/utils/transaction-lock";
import { explorerTxUrl } from "@/v2/lib/payments";
import { Button, Card, CardHeader, Field, INPUT_CLASS, Row, Rows, SideSheet, shortHash } from "@/v2/ui";
import { Keypad, MicroLabel, TYPE } from "@/v2/ui/brand";
import { CurrencyPicker } from "@/v2/ui/currency-picker";
import { HandleAvatar, HandleCard, HandleEmpty } from "@/v2/ui/handle";
import { ReceiptCard } from "@/v2/ui/receipt";
import { SuccessTakeover } from "./offramp";
import { CHAIN_IDS, CHAIN_LABELS, SmartSourcePicker, sourceKey, useSources, type StableToken } from "./source-picker";
import { cn } from "@/lib/utils";

/** Same 1% gas headroom the wallet send keeps. */
const MAX_FRACTION = 0.99;
/**
 * The first transfer on a new chain also deploys the smart account there, and
 * that deployment is paid out of the same token balance. Below this the
 * paymaster takes the whole amount and the transfer fails, so the wallet send
 * refuses it up front and so does this one.
 */
const MIN_FIRST_SEND_USD = 3;
const maxSendable = (b: number) => (b > 0 ? Math.floor(b * MAX_FRACTION * 1_000_000) / 1_000_000 : 0);
const fmt = (n: number | string, token: string) =>
  `${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 })} ${token}`;
const chainLabel = (chain: string) => CHAIN_LABELS[chain] ?? chain;

type Stage = "form" | "review" | "processing" | "done" | "failed";

export default function SendRift() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { logEvent } = useAnalytics();
  const { data: balance } = useAggregateBalance({ currency: "USD" });
  const { sources, isLoading: sourcesLoading, refetch: refetchSources } = useSources("USD");
  const { data: rates } = useRates();
  const { sendTransactionMutation } = useSendTranaction();

  const [stage, setStage] = useState<Stage>("form");
  /**
   * The conversion, frozen at the moment Review was tapped.
   *
   * Rates are a react-query read with a 5 minute staleTime and the default
   * refetchOnWindowFocus, so a sender who opened Review, switched app and came
   * back got a QUIETLY DIFFERENT figure to approve than the one they had read.
   * What leaves the wallet is now what was on screen when they said yes; the
   * form recomputes freely, this does not. The balance it comes out of is
   * frozen with it, for the same reason: the picker re-selects on its own when
   * balances refresh, and it must not re-aim a transfer under review.
   */
  const [quote, setQuote] = useState<{ usdc: number; fiat: number; ccy: string; token: StableToken; chain: string } | null>(null);
  const [handle, setHandle] = useState("");
  const [amount, setAmount] = useState("");
  /** Which balance pays. Base USDC unless the picker moves it. */
  const [token, setToken] = useState<StableToken>("USDC");
  const [network, setNetwork] = useState("BASE");
  /**
   * What the amount box is denominated in. A Rift payment always MOVES a
   * stablecoin; this is only what the sender types and what the receiver is
   * told. Empty until the rates land, then the currency for the country they
   * are in - a person in Nairobi should not have to convert shillings in
   * their head.
   */
  const [currency, setCurrency] = useState("");
  const [currencyTouched, setCurrencyTouched] = useState(false);
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState({ handle: false, amount: false });
  const [result, setResult] = useState<{ hash: string; at: Date } | null>(null);
  const [error, setError] = useState<string | null>(null);

  /**
   * Prefill from riftfi.com/@name[?amount=]. Runs once per set of params so a
   * user who edits the fields is not fought by the URL on every render.
   */
  const toParam = params.get("to");
  const amountParam = params.get("amount");
  const currencyParam = params.get("currency");
  useEffect(() => {
    if (toParam) setHandle(normalizeHandle(toParam));
    if (amountParam && Number(amountParam) > 0) setAmount(String(Number(amountParam)));
    // A closed link carries its own currency. Without one the amount is USDC,
    // which is what every link minted before this existed meant - reading it
    // as the local currency would quietly change what those links ask for.
    if (amountParam && Number(amountParam) > 0) {
      setCurrency(parseCurrencyParam(currencyParam) ?? TOKEN_CURRENCY);
      setCurrencyTouched(true);
    }
  }, [toParam, amountParam, currencyParam]);

  // Default to the local currency once the rates arrive, unless a link or the
  // user already decided.
  useEffect(() => {
    if (currencyTouched || currency || !rates) return;
    setCurrency(localCurrency(rates));
  }, [rates, currency, currencyTouched]);

  const ccy = currency || TOKEN_CURRENCY;
  const isFiat = ccy !== TOKEN_CURRENCY;
  /**
   * The currency list. The stablecoin option is labelled with the token that
   * will actually move, so a USDT send does not say "USDC" above the number.
   * Both are dollar-pegged, which is why the rates layer keeps one unit for
   * the pair (TOKEN_CURRENCY) and only the label changes - switching token
   * must never move the amount.
   */
  const options = useMemo(() => [token, ...quotable(rates).map((c) => c.currency)], [rates, token]);

  const { looking, person, notFound, error: lookupError } = useResolvedHandle(handle);
  const typed = normalizeHandle(handle);

  const available = useMemo(
    () => balance?.breakdown.find((b) => b.token === token && b.chain === network)?.amount ?? 0,
    [balance, token, network]
  );
  const max = maxSendable(available);
  /**
   * The most this person can send from any ONE balance. "Max" means that, not
   * "the most out of whichever row happens to be selected" - the picker below
   * moves the selection to the balance that covers it.
   */
  const largestMax = maxSendable(sources.filter((s) => CHAIN_LABELS[s.chain])[0]?.balance ?? 0);
  /** What the user typed, in `ccy`. */
  const typedNum = Number(amount);
  /** What will actually move. null when a fiat amount cannot be converted. */
  const usdc = toUsdc(amount, ccy, rates);
  const amountNum = usdc ?? 0;
  /** The stablecoin that will move: the frozen quote once reviewing, else live. */
  const sendUsdc = quote ? quote.usdc : amountNum;
  /** The fiat figure the sender meant, likewise frozen. */
  const sendFiat = quote ? quote.fiat : typedNum;
  const sendCcy = quote ? quote.ccy : ccy;
  const sendToken = quote ? quote.token : token;
  const sendChain = quote ? quote.chain : network;
  const rate = rateFor(rates, ccy);
  /** The balance, expressed in the currency being typed, for "Max" and errors. */
  const maxInCcy = maxInCurrency(largestMax, ccy, rates);

  /**
   * Whether this is the first transfer on this chain, and so carries the
   * account-deployment cost. Gated on a definite `false`, not on "not yet
   * true": the check is a live read of public RPCs, and treating "still
   * loading" or "every endpoint refused us" as undeployed would put a 3 USDC
   * floor on a Base send for someone whose account was deployed months ago.
   */
  const { isDeployed } = useAccountDeployed(CHAIN_IDS[network]);
  const needsFirstMin = isDeployed === false;

  const handleError = !typed
    ? "Enter a Rift username"
    : notFound
      ? `No Rift account uses @${typed}`
      : lookupError
        ? lookupError.message
        : null;
  const amountError = !amount
    ? "Enter an amount"
    : !(typedNum > 0)
      ? "Amount must be greater than zero"
      : isFiat && usdc === null
        ? `We can't convert ${ccy} right now. Pick ${token} and enter the amount again.`
        : amountNum > max
          ? `Not enough ${token} on ${chainLabel(network)}. Pick another balance below.`
          : needsFirstMin && amountNum < MIN_FIRST_SEND_USD
            ? `Your first transfer on ${chainLabel(network)} must be at least ${MIN_FIRST_SEND_USD} ${token} (it activates your account there)`
            : null;

  /**
   * "Not enough on this balance" belongs to the picker, which can also offer
   * the one move that fixes it. Repeating it under the amount box would read
   * as a dead end next to a panel that has a button.
   */
  const fieldError = amountNum > max && amountError?.startsWith("Not enough") ? null : amountError;

  const ready = !!person && !amountError;

  /**
   * The gas the sender pays on top of the amount, in the token being sent.
   * Quoted at review, not while typing: it is a live backend estimate, and
   * nothing here is "free" - an ERC-20 transfer through the paymaster takes
   * its gas out of this balance.
   */
  const feeArgs = person && ready && stage !== "form" ? { recipient: person.address, amount: String(sendUsdc), chain: sendChain, token: sendToken } : null;
  const feeQuery = useTransactionFee(feeArgs, !!feeArgs);
  const fee = feeQuery.data ?? null;
  const insufficient = fee?.sufficient === false;
  const total = fee ? Number(fee.totalNeeded) : sendUsdc;

  async function approve() {
    if (!person) return;
    /*
      Nothing reaches a passkey prompt for a zero. The Review button is
      disabled while the amount is unusable, but the review screen itself is a
      live React tree: a rate that went away after Review was tapped used to
      leave the confirm button offering "Send 0.00 USDC", and tapping it spent
      a passkey ceremony on a transfer the backend would refuse. The frozen
      quote makes this nearly unreachable; this makes it unreachable.
    */
    if (!(sendUsdc > 0)) return;
    setError(null);
    // The same duplicate-send guard the other rails use: an accidental
    // second tap inside the lock window is refused, with the wait it needs.
    const lockError = checkAndSetTransactionLock("send", sendUsdc, person.address, sendToken);
    if (lockError) {
      setError(lockError);
      setStage("failed");
      return;
    }
    setStage("processing");
    logEvent("SEND_RIFT_SUBMIT", { hasNote: !!note.trim(), currency: ccy, chain: sendChain, token: sendToken });
    try {
      const r = await sendTransactionMutation.mutateAsync({
        recipient: person.address,
        // Always the stablecoin that moves. The fiat figure below is what the
        // sender meant, and is display only on both sides.
        amount: String(sendUsdc),
        token: sendToken,
        chain: sendChain,
        note: note.trim() || null,
        displayCurrency: isFiat ? sendCcy : null,
        displayAmount: isFiat ? String(sendFiat) : null,
      });
      // A signed and bundled UserOp means the account exists on this chain
      // now, so the deployment minimum does not apply to the next one.
      markAccountDeployed(CHAIN_IDS[sendChain]);
      setResult({ hash: r.hash, at: new Date() });
      setStage("done");
      logEvent("SEND_RIFT_COMPLETED", { hasNote: !!note.trim() });
    } catch (e: any) {
      setError(e?.message || "Transfer not sent.");
      setStage("failed");
      logEvent("SEND_RIFT_FAILED", { reason: String(e?.message || "unknown").slice(0, 80) });
    }
  }

  /** Back to editing: the frozen quote must not outlive the review screen. */
  function backToForm() {
    setQuote(null);
    setStage("form");
  }

  function reset() {
    setQuote(null);
    setStage("form");
    setHandle("");
    setAmount("");
    // Currency and the balance it comes from are preferences, not part of the
    // payment: both kept for the next one.
    setNote("");
    setTouched({ handle: false, amount: false });
    setResult(null);
    setError(null);
  }

  if (stage === "done" && result && person) {
    return (
      <SuccessTakeover
        title="Sent."
        amount={isFiat ? formatMoney(sendFiat, sendCcy) : fmt(sendUsdc, sendToken)}
        detail={<>to @{person.username}</>}
        receipt={
          <ReceiptCard
            title="Sent"
            amount={isFiat ? formatMoney(sendFiat, sendCcy) : fmt(sendUsdc, sendToken)}
            date={result.at}
            toText={`@${person.username}`}
            reference={result.hash}
            to={
              <span className="inline-flex items-center gap-2">
                <HandleAvatar username={person.username} displayName={person.displayName} avatarConfig={person.avatarConfig} size="sm" />
                <span className="font-semibold">@{person.username}</span>
              </span>
            }
            lines={[
              ...(person.displayName ? [{ label: "Name", value: person.displayName }] : []),
              ...(note.trim() ? [{ label: "Note", value: note.trim() }] : []),
              // Both numbers when a currency was chosen: the one they typed and
              // the one that moved. Either alone is a half answer months later.
              ...(isFiat ? [{ label: `Amount in ${sendCcy}`, value: formatMoney(sendFiat, sendCcy) }] : []),
              // Which balance it left. Months later "where did my Polygon USDC
              // go" is answerable from the receipt alone.
              { label: "Paid from", value: `${sendToken} on ${chainLabel(sendChain)}` },
              ...(fee ? [{ label: "Network fee", value: fmt(fee.gasFeeInToken, sendToken) }] : []),
              { label: "Total", value: fmt(total, sendToken), strong: true },
              {
                label: "Transaction",
                value: result.hash ? (
                  <a
                    href={explorerTxUrl(result.hash, sendChain)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-[13px] text-accent-primary hover:underline"
                  >
                    {shortHash(result.hash, 8, 6)}
                  </a>
                ) : (
                  "Submitted"
                ),
                text: result.hash || "Submitted",
              },
            ]}
            shareText={`Sent ${isFiat ? formatMoney(sendFiat, sendCcy) : fmt(sendUsdc, sendToken)} to @${person.username} on Rift${note.trim() ? `\n"${note.trim()}"` : ""}`}
          />
        }
        secondary={{ label: "View activity", onClick: () => navigate("/app/payments") }}
        primary={{ label: "Send again", onClick: reset }}
      />
    );
  }

  if (stage === "processing") {
    return (
      <Card className="max-w-[560px] flex-col items-center px-6 py-14 text-center" aria-live="polite">
        <div className="flex flex-col items-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-accent-primary">
            <Fingerprint className="h-6 w-6" aria-hidden="true" />
          </span>
          <p className="mt-4 text-[16px] font-semibold text-ink">Confirm with your passkey</p>
          <p className="mt-1 max-w-sm text-[13.5px] text-ink-3">
            Use Face ID, Touch ID or your device PIN to approve {fmt(sendUsdc, sendToken)} to @{person?.username}.
          </p>
          <Loader2 className="mt-5 h-5 w-5 animate-spin text-ink-3" aria-label="Sending" />
        </div>
      </Card>
    );
  }

  if (stage === "failed") {
    return (
      <Card className="max-w-[560px] px-6 py-12 text-center" role="alert">
        <div className="flex flex-col items-center">
          <XCircle className="h-10 w-10 text-danger" aria-hidden="true" />
          <p className="mt-3 text-[16px] font-semibold text-ink">Transfer not sent</p>
          <p className="mt-1 max-w-sm text-[13.5px] text-ink-3">{error}</p>
          <div className="mt-5 flex gap-2">
            <Button variant="secondary" onClick={() => backToForm()}>
              Edit details
            </Button>
            <Button onClick={approve}>Try again</Button>
          </div>
        </div>
      </Card>
    );
  }

  const reviewing = stage === "review";

  return (
    <div className="mx-auto max-w-[560px] space-y-5">
      {/* Step 1 · To */}
      <div>
        <MicroLabel className="mb-2 ml-1 text-ink-3">STEP 1 / 2</MicroLabel>
        <Card>
          <CardHeader
            title="To"
            /*
              Not "Free and instant". Rift takes no cut of a Rift-to-Rift
              transfer, but the network does: an ERC-20 transfer through the
              paymaster pays its gas out of the same balance, which is why the
              review screen quotes a fee and a total. Calling it free was the
              kind of claim a person discovers is untrue by reading their
              balance afterwards.
            */
            description="Instant between Rift accounts. No Rift fee — the network fee comes out of your balance."
          />
          <div className="space-y-3 p-5">
            <Field label="Rift username" error={touched.handle && handleError ? handleError : undefined} htmlFor="rift-handle">
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px] font-semibold text-ink-3">@</span>
                <input
                  id="rift-handle"
                  data-testid="rift-handle"
                  className={cn(INPUT_CLASS, "pl-8 pr-10")}
                  value={handle}
                  onChange={(e) => setHandle(e.target.value.replace(/^@+/, ""))}
                  onBlur={() => setTouched((t) => ({ ...t, handle: true }))}
                  placeholder="cynthia"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-invalid={!!(touched.handle && handleError)}
                  inputMode="text"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2">
                  {looking ? (
                    <Loader2 className="h-4 w-4 animate-spin text-ink-3" aria-label="Looking up" />
                  ) : person ? (
                    <Check className="h-4 w-4 text-accent-primary" aria-label="Found" />
                  ) : (
                    <Search className="h-4 w-4 text-ink-3" aria-hidden="true" />
                  )}
                </span>
              </div>
            </Field>
            {person ? (
              <HandleCard username={person.username} displayName={person.displayName} avatarConfig={person.avatarConfig} />
            ) : notFound && typed ? (
              <div className="flex items-start gap-2 rounded-lg border border-hairline bg-surface-subtle p-3 text-[13px] text-ink-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
                <span>
                  No Rift account uses <strong className="text-ink">@{typed}</strong>. Check the spelling, or send to a
                  wallet address instead.
                </span>
              </div>
            ) : (
              <HandleEmpty text={looking ? "Looking up…" : "Type a username to see who you're paying."} />
            )}
          </div>
        </Card>
      </div>

      {/* Step 2 · Amount — keypad-forward (brand §5): big figure + currency
          toggle + Max/balance + a Keypad writing the same amount state. */}
      <div>
        <MicroLabel className="mb-2 ml-1 text-ink-3">STEP 2 / 2</MicroLabel>
        <Card>
          <CardHeader title="Amount" />
          <div className="space-y-4 p-5">
            <div className="flex flex-col items-center">
              <input
                id="rift-amount"
                data-testid="rift-amount"
                aria-label="Amount"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                onBlur={() => setTouched((t) => ({ ...t, amount: true }))}
                placeholder="0"
                inputMode="decimal"
                aria-invalid={!!(touched.amount && fieldError)}
                className={cn(
                  "w-full min-w-0 bg-transparent text-center tabular-numeric outline-none placeholder:text-ink-3/40",
                  touched.amount && fieldError ? "text-danger" : "text-ink",
                )}
                style={{ ...TYPE["amount-xl"] }}
              />
              <div className="mt-3 flex items-center gap-2">
                {/*
                  The shared picker, not a native <select>. rift-ui.spec.ts enforces
                  "no native control on a main screen" and /app/send is on the list.
                */}
                <CurrencyPicker
                  value={isFiat ? ccy : token}
                  codes={options}
                  variant="chip"
                  compact
                  testId="rift-currency"
                  onChange={(next) => {
                    // The stablecoin row is labelled with the token being
                    // sent; the rates layer knows it as one dollar unit.
                    const code = next === token ? TOKEN_CURRENCY : next;
                    // The number must follow the unit -- see redenominate.
                    setAmount((prev) => redenominate(prev, ccy, code, rates));
                    setCurrency(code);
                    setCurrencyTouched(true);
                  }}
                />
                <button
                  type="button"
                  onClick={() => setAmount(String(isFiat && maxInCcy !== null ? maxInCcy : largestMax))}
                  disabled={!(largestMax > 0)}
                  className="rounded-full bg-surface-subtle px-3 py-1 text-[12px] font-bold text-accent-primary hover:bg-surface disabled:opacity-40 cursor-pointer"
                >
                  Max
                </button>
              </div>
              <p className="mt-2 text-[13px] text-ink-3 tabular-numeric">
                {isFiat && maxInCcy !== null ? `${formatMoney(maxInCcy, ccy)} available` : `${fmt(largestMax, token)} available`}
              </p>
              {/*
                Shown the moment a fiat currency is picked, not only once an
                amount is typed: the rate is the thing a person wants to check
                before they commit to a number.
              */}
              {isFiat ? (
                <p className="mt-1 text-[12.5px] text-ink-3" data-testid="rift-conversion">
                  {usdc !== null ? (
                    <>
                      <span className="font-medium text-ink-2">≈ {formatApprox(usdc)}</span>
                      {rate ? ` · 1 ${TOKEN_CURRENCY} = ${formatMoney(rate, ccy)}` : null}
                    </>
                  ) : rate ? (
                    `1 ${TOKEN_CURRENCY} = ${formatMoney(rate, ccy)}`
                  ) : (
                    `We can't convert ${ccy} right now.`
                  )}
                </p>
              ) : null}
              {touched.amount && fieldError ? (
                <p role="alert" className="mt-1 text-[13px] font-medium text-danger">
                  {fieldError}
                </p>
              ) : null}
            </div>

            <Keypad value={amount} onChange={setAmount} className="mx-auto max-w-[320px]" testId="rift-keypad" />

            {/*
              Pay from. The same picker the wallet send uses, and the reason this
              screen is no longer blind to four fifths of some people's money: it
              lists every stablecoin balance, selects one that covers the amount
              on its own (Base USDC first), and when none does but the total
              would, offers the single bridge or swap that fixes it.
            */}
            <div>
              <p className="mb-2 text-[13px] font-medium text-ink-2">Pay from</p>
              <SmartSourcePicker
                needed={amountNum > 0 ? amountNum / MAX_FRACTION : 0}
                neededLabel={isFiat && typedNum > 0 ? formatMoney(typedNum, ccy) : fmt(amountNum, token)}
                value={sourceKey(network, token)}
                onChange={(key) => {
                  const [c, t] = key.split(":");
                  setNetwork(c);
                  setToken(t as StableToken);
                }}
                allowed={(src) => !!CHAIN_LABELS[src.chain]}
                sources={sources}
                isLoading={sourcesLoading}
                onRefresh={() => refetchSources()}
              />
            </div>

            <Field label="Note (optional)" hint={`${note.length}/${NOTE_MAX}`} htmlFor="rift-note">
              <input
                id="rift-note"
                data-testid="rift-note"
                className={INPUT_CLASS}
                value={note}
                onChange={(e) => setNote(e.target.value.slice(0, NOTE_MAX))}
                placeholder="rent 🏠, thanks!"
                maxLength={NOTE_MAX}
              />
            </Field>
          </div>
        </Card>
      </div>

      <Button
        block
        size="lg"
        disabled={!ready}
        data-testid="rift-review"
        onClick={() => {
          setTouched({ handle: true, amount: true });
          if (!ready) return;
          // Freeze before the stage flips: everything the review sheet shows
          // and sends comes from this snapshot.
          setQuote({ usdc: amountNum, fiat: typedNum, ccy, token, chain: network });
          setStage("review");
        }}
      >
        Review
      </Button>

      {/* Review = bottom sheet (brand §5). The confirm is the existing passkey
          ceremony — tapping it opens the device biometric; no PIN, no retry. */}
      <SideSheet
        open={reviewing}
        onClose={backToForm}
        title="Review and confirm"
        testId="rift-review-sheet"
        footer={
          <div className="space-y-2">
            <Button block size="lg" onClick={approve} disabled={insufficient} data-testid="rift-confirm">
              Send {fmt(sendUsdc, sendToken)}
            </Button>
            <Button variant="secondary" block onClick={backToForm}>
              Edit
            </Button>
          </div>
        }
      >
        {person && <HandleCard username={person.username} displayName={person.displayName} avatarConfig={person.avatarConfig} />}
        <div className="mt-4 text-center">
          <p className="font-extrabold tabular-numeric text-ink" data-testid="rift-review-amount" style={{ ...TYPE["display-m"] }}>
            {isFiat ? formatMoney(sendFiat, sendCcy) : fmt(sendUsdc, sendToken)}
          </p>
          {isFiat ? (
            // Never only the fiat figure: a stablecoin is what actually
            // leaves the wallet, and the sender should see it before approving.
            <p className="mt-0.5 text-[13px] text-ink-3" data-testid="rift-review-usdc">
              {fmt(sendUsdc, sendToken)} will be sent
            </p>
          ) : null}
          <p className="mt-0.5 text-[13px] text-ink-3" data-testid="rift-review-source">
            from your {sendToken} on {chainLabel(sendChain)}
          </p>
        </div>
        <Rows className="mt-4">
          <Row label="To">@{person?.username}</Row>
          <Row label="Network">{chainLabel(sendChain)}</Row>
          {isFiat && rate ? (
            <Row label="Rate">
              1 {TOKEN_CURRENCY} = {formatMoney(rate, sendCcy)}
            </Row>
          ) : null}
          <Row label="Network fee">
            {feeQuery.isLoading ? (
              <Loader2 className="ml-auto h-4 w-4 animate-spin text-ink-3" aria-label="Calculating fee" />
            ) : fee ? (
              `${fmt(fee.gasFeeInToken, sendToken)}${fee.degraded ? " (approx.)" : ""}`
            ) : (
              <span className="text-ink-3">Unavailable</span>
            )}
          </Row>
          <Row label="Total" strong>
            {fmt(total, sendToken)}
          </Row>
        </Rows>
        {insufficient && (
          <p role="alert" className="mt-3 flex gap-2 text-[13px] text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
            You need {fmt(fee!.deficit, sendToken)} more on {chainLabel(sendChain)} to cover the network fee.
          </p>
        )}
        {note.trim() ? <p className="mt-3 text-[13.5px] text-ink-3">“{note.trim()}”</p> : null}
        <p className="mt-3 text-[12.5px] text-ink-3">Sent on-chain — it can’t be reversed. Check the username.</p>
      </SideSheet>
    </div>
  );
}
