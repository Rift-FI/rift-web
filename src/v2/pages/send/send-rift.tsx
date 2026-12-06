/**
 * Send to another Rift user by handle.
 *
 * Deliberately narrower than the wallet send beside it: always Base USDC, no
 * network or token picker. Choosing a chain is a question about plumbing, and
 * the person paying @cynthia does not have one — both wallets are Rift's, so
 * Rift already knows the answer. What is left is who, how much, and a note.
 *
 * Underneath it is the ordinary passkey-signed transfer: same preview, same
 * fees, same limits. The handle only resolves to an address.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { AlertTriangle, Check, Fingerprint, Loader2, Search, XCircle } from "lucide-react";
import useAggregateBalance from "@/hooks/data/use-aggregate-balance";
import useSendTranaction from "@/hooks/wallet/use-send-transaction";
import useAnalytics from "@/hooks/use-analytics";
import { useResolvedHandle } from "@/hooks/data/use-username";
import useRates from "@/hooks/data/use-rates";
import { TOKEN_CURRENCY, formatApprox, formatMoney, localCurrency, maxInCurrency, parseCurrencyParam, quotable, rateFor, redenominate, toUsdc } from "@/lib/rates";
import { NOTE_MAX, normalizeHandle } from "@/lib/username";
import { checkAndSetTransactionLock } from "@/utils/transaction-lock";
import { explorerTxUrl } from "@/v2/lib/payments";
import { Button, Card, CardHeader, Field, INPUT_CLASS, shortHash } from "@/v2/ui";
import { HandleAvatar, HandleCard, HandleEmpty } from "@/v2/ui/handle";
import { ReceiptCard } from "@/v2/ui/receipt";
import { cn } from "@/lib/utils";

const CHAIN = "BASE";
const TOKEN = "USDC";
/** Same 1% gas headroom the wallet send keeps. */
const MAX_FRACTION = 0.99;
const maxSendable = (b: number) => (b > 0 ? Math.floor(b * MAX_FRACTION * 1_000_000) / 1_000_000 : 0);
const fmt = (n: number | string) =>
  `${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 })} ${TOKEN}`;

type Stage = "form" | "review" | "processing" | "done" | "failed";

export default function SendRift() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { logEvent } = useAnalytics();
  const { data: balance } = useAggregateBalance({ currency: "USD" });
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
   * form recomputes freely, this does not.
   */
  const [quote, setQuote] = useState<{ usdc: number; fiat: number; ccy: string } | null>(null);
  const [handle, setHandle] = useState("");
  const [amount, setAmount] = useState("");
  /**
   * What the amount box is denominated in. A Rift payment always MOVES USDC;
   * this is only what the sender types and what the receiver is told. Empty
   * until the rates land, then the currency for the country they are in - a
   * person in Nairobi should not have to convert shillings in their head.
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
  const options = useMemo(() => {
    const fiat = quotable(rates).map((c) => c.currency);
    return [TOKEN_CURRENCY, ...fiat];
  }, [rates]);

  const { looking, person, notFound, error: lookupError } = useResolvedHandle(handle);
  const typed = normalizeHandle(handle);

  const available = useMemo(
    () => balance?.breakdown.find((b) => b.token === TOKEN && b.chain === CHAIN)?.amount ?? 0,
    [balance]
  );
  const max = maxSendable(available);
  /** What the user typed, in `ccy`. */
  const typedNum = Number(amount);
  /** What will actually move. null when a fiat amount cannot be converted. */
  const usdc = toUsdc(amount, ccy, rates);
  const amountNum = usdc ?? 0;
  /** The USDC that will move: the frozen quote once reviewing, else live. */
  const sendUsdc = quote ? quote.usdc : amountNum;
  /** The fiat figure the sender meant, likewise frozen. */
  const sendFiat = quote ? quote.fiat : typedNum;
  const sendCcy = quote ? quote.ccy : ccy;
  const isFiat = ccy !== TOKEN_CURRENCY;
  const rate = rateFor(rates, ccy);
  /** The balance, expressed in the currency being typed, for "Max" and errors. */
  const maxInCcy = maxInCurrency(max, ccy, rates);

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
        ? `We can't convert ${ccy} right now. Pick USDC and enter the amount again.`
        : amountNum > max
          ? `You can send up to ${maxInCcy !== null ? formatMoney(maxInCcy, ccy) : fmt(max)}`
          : null;

  const ready = !!person && !amountError;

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
    const lockError = checkAndSetTransactionLock("send", sendUsdc, person.address, TOKEN);
    if (lockError) {
      setError(lockError);
      setStage("failed");
      return;
    }
    setStage("processing");
    logEvent("SEND_RIFT_SUBMIT", { hasNote: !!note.trim(), currency: ccy });
    try {
      const r = await sendTransactionMutation.mutateAsync({
        recipient: person.address,
        // Always the USDC that moves. The fiat figure below is what the
        // sender meant, and is display only on both sides.
        amount: String(sendUsdc),
        token: TOKEN,
        chain: CHAIN,
        note: note.trim() || null,
        displayCurrency: isFiat ? sendCcy : null,
        displayAmount: isFiat ? String(sendFiat) : null,
      });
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
    // Currency is a preference, not part of the payment: kept for the next one.
    setNote("");
    setTouched({ handle: false, amount: false });
    setResult(null);
    setError(null);
  }

  if (stage === "done" && result && person) {
    return (
      <div className="max-w-[560px]">
        <ReceiptCard
          title="Sent"
          amount={isFiat ? formatMoney(typedNum, ccy) : fmt(amountNum)}
          date={result.at}
          toText={`@${person.username}`}
          reference={result.hash}
          to={
            <span className="inline-flex items-center gap-2">
              <HandleAvatar username={person.username} displayName={person.displayName} size="sm" />
              <span className="font-semibold">@{person.username}</span>
            </span>
          }
          lines={[
            ...(person.displayName ? [{ label: "Name", value: person.displayName }] : []),
            ...(note.trim() ? [{ label: "Note", value: note.trim() }] : []),
            // Both numbers when a currency was chosen: the one they typed and
            // the one that moved. Either alone is a half answer months later.
            ...(isFiat ? [{ label: `Amount in ${ccy}`, value: formatMoney(typedNum, ccy) }] : []),
            { label: "Total", value: fmt(amountNum), strong: true },
            {
              label: "Transaction",
              value: result.hash ? (
                <a
                  href={explorerTxUrl(result.hash, CHAIN)}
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
          shareText={`Sent ${isFiat ? formatMoney(typedNum, ccy) : fmt(amountNum)} to @${person.username} on Rift${note.trim() ? `\n"${note.trim()}"` : ""}`}
        />
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" block onClick={() => navigate("/app/payments")}>
            View activity
          </Button>
          <Button block onClick={reset}>
            Send again
          </Button>
        </div>
      </div>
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
            Use Face ID, Touch ID or your device PIN to approve {fmt(amountNum)} to @{person?.username}.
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
    <div className="max-w-[560px] space-y-4">
      <Card>
        <CardHeader
          step={1}
          title="To"
          description={reviewing ? undefined : "Free and instant between Rift accounts."}
          action={reviewing && (
            <Button variant="ghost" size="sm" onClick={() => backToForm()}>
              Edit
            </Button>
          )}
        />
        <div className="space-y-3 p-5">
          {reviewing && person ? (
            <HandleCard username={person.username} displayName={person.displayName} />
          ) : (
            <>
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
                <HandleCard username={person.username} displayName={person.displayName} />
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
            </>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          step={2}
          title="Amount"
          action={reviewing && (
            <Button variant="ghost" size="sm" onClick={() => backToForm()}>
              Edit
            </Button>
          )}
        />
        <div className="space-y-3 p-5">
          {reviewing ? (
            <div>
              <p className="text-[22px] font-semibold text-ink" data-testid="rift-review-amount">
                {isFiat ? formatMoney(sendFiat, sendCcy) : fmt(sendUsdc)}
              </p>
              {isFiat ? (
                // Never only the fiat figure: USDC is what actually leaves the
                // wallet, and the sender should see it before they approve.
                <p className="mt-0.5 text-[13px] text-ink-3" data-testid="rift-review-usdc">
                  {fmt(sendUsdc)} will be sent
                </p>
              ) : null}
            </div>
          ) : (
            <Field
              label="Amount"
              hint={
                isFiat && maxInCcy !== null
                  ? `${formatMoney(maxInCcy, ccy)} available`
                  : `${fmt(available)} available`
              }
              error={touched.amount && amountError ? amountError : undefined}
              htmlFor="rift-amount"
            >
              <div className="relative">
                <input
                  id="rift-amount"
                  data-testid="rift-amount"
                  className={cn(INPUT_CLASS, "pr-[8.5rem]")}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                  onBlur={() => setTouched((t) => ({ ...t, amount: true }))}
                  placeholder="0.00"
                  inputMode="decimal"
                  aria-invalid={!!(touched.amount && amountError)}
                />
                <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setAmount(String(isFiat && maxInCcy !== null ? maxInCcy : max))}
                    disabled={!(max > 0)}
                    className="rounded px-1.5 py-1 text-[12px] font-semibold text-accent-primary hover:bg-teal-50 disabled:opacity-40"
                  >
                    Max
                  </button>
                  {/*
                    A native select, not a custom menu: it is one tap on a
                    phone, it is keyboard and screen-reader correct for free,
                    and the list is short. Styled down to a chip so it reads as
                    part of the field rather than a second control.
                  */}
                  <label htmlFor="rift-currency" className="sr-only">
                    Currency
                  </label>
                  <select
                    id="rift-currency"
                    data-testid="rift-currency"
                    value={ccy}
                    onChange={(e) => {
                      const next = e.target.value;
                      // The number must follow the unit. See redenominate:
                      // carrying "2000" from KES to USDC unchanged is a 129x
                      // overpay, and it used to be one tap away.
                      setAmount((prev) => redenominate(prev, ccy, next, rates));
                      setCurrency(next);
                      setCurrencyTouched(true);
                    }}
                    className="cursor-pointer rounded-full bg-surface-subtle px-2.5 py-1 text-[12px] font-semibold text-ink ring-1 ring-hairline hover:ring-hairline-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
                  >
                    {options.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {/*
                Shown the moment a fiat currency is picked, not only once an
                amount is typed: the rate is the thing a person wants to check
                before they commit to a number.
              */}
              {isFiat ? (
                <p className="mt-1.5 text-[12.5px] text-ink-3" data-testid="rift-conversion">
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
            </Field>
          )}

          {reviewing ? (
            note.trim() ? <p className="text-[13.5px] text-ink-3">“{note.trim()}”</p> : null
          ) : (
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
          )}
        </div>
      </Card>

      {reviewing ? (
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={() => backToForm()}>
            Back
          </Button>
          <Button block onClick={approve} data-testid="rift-confirm">
            Send {fmt(sendUsdc)}
          </Button>
        </div>
      ) : (
        <Button
          block
          size="lg"
          disabled={!ready}
          data-testid="rift-review"
          onClick={() => {
            setTouched({ handle: true, amount: true });
            if (!ready) return;
            // Freeze before the stage flips: everything the next screen shows
            // and sends comes from this snapshot.
            setQuote({ usdc: amountNum, fiat: typedNum, ccy });
            setStage("review");
          }}
        >
          Review
        </Button>
      )}
    </div>
  );
}
