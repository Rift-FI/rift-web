/**
 * The recovery phrase: twelve words that ARE the account.
 *
 * Three deliberate pieces of friction, each earning its place:
 *
 *   1. Consent before the words exist on screen. Not legal cover -- the
 *      questions are the first time most people learn that a self-custody
 *      account has no support line, and a checkbox they had to read is
 *      cheaper than a lost balance.
 *   2. A passkey prompt every single time. The unlocked trading session
 *      holds only the derived key, never the words, so having traded a
 *      minute ago does not hand a borrowed phone the backup.
 *   3. Blurred until held. A phrase that renders plainly gets screenshotted,
 *      shoulder-surfed, and screen-shared. Holding is a decision.
 *
 * The words auto-hide after a minute. Someone who walks away from an open
 * laptop should not come back to their seed on screen.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Eye, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/v2/ui";
import { rpId } from "@/v2/lib/hyperliquid/submit";
import {
  hasMnemonic,
  markBackedUp,
  revealMnemonic,
  type SealedTradingKey,
} from "@/v2/lib/hyperliquid/trading-key";

/** Hold this long before the words appear. Long enough to be a decision. */
const HOLD_MS = 500;

/** Then they go away on their own. */
const VISIBLE_MS = 60_000;

/**
 * How long a copied phrase is left on the clipboard.
 *
 * Copying twelve words that ARE the account is a real trade. Paper is
 * still the advice and still what the card asks for, but people use
 * password managers, and somebody who cannot copy will photograph the
 * screen instead -- which is worse, because a photo lasts forever and
 * syncs. So it is offered, with what it costs said plainly, and taken
 * back as soon as a paste would reasonably have happened. Clearing is
 * best effort: a browser can refuse it while the page is not focused,
 * which is exactly when it matters, so nothing here promises it worked.
 */
const CLIPBOARD_MS = 60_000;

/**
 * The three things someone has to actually understand. Worded as what is
 * true, not as what they promise -- "Rift cannot recover it" is a fact
 * about the system, and reading it is the point.
 */
const CONSENTS = [
  "If I lose these words and this device, nobody can recover my money. Not Rift, not anyone.",
  "Rift does not keep a copy. Support cannot reset this.",
  "Anyone who sees these words can take everything in this account.",
];

/* ── hold to reveal ───────────────────────────────────────────────── */

function useHoldToReveal() {
  const [shown, setShown] = useState(false);
  const [holding, setHolding] = useState(false);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = useCallback(() => {
    if (hold.current) clearTimeout(hold.current);
    hold.current = null;
    setHolding(false);
  }, []);

  const start = useCallback(() => {
    if (shown) return;
    setHolding(true);
    hold.current = setTimeout(() => {
      setShown(true);
      setHolding(false);
    }, HOLD_MS);
  }, [shown]);

  const conceal = useCallback(() => {
    if (hide.current) clearTimeout(hide.current);
    hide.current = null;
    setShown(false);
  }, []);

  useEffect(() => {
    if (!shown) return;
    hide.current = setTimeout(() => setShown(false), VISIBLE_MS);
    return () => {
      if (hide.current) clearTimeout(hide.current);
    };
  }, [shown]);

  useEffect(() => () => clear(), [clear]);

  return { shown, holding, start, stop: clear, conceal };
}

function WordGrid({ words, shown }: { words: string[]; shown: boolean }) {
  return (
    <ol
      className={cn(
        "grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl bg-surface-subtle p-4 transition-all duration-200 sm:grid-cols-3",
        !shown && "select-none blur-[7px]",
      )}
      data-testid="phrase-grid"
      data-revealed={shown ? "true" : "false"}
      aria-hidden={!shown}
    >
      {words.map((w, i) => (
        <li key={i} className="flex items-baseline gap-2">
          <span className="w-4 flex-shrink-0 text-right text-[11.5px] text-ink-3 tabular-numeric">
            {i + 1}
          </span>
          <span className="text-[14px] font-medium text-ink">{w}</span>
        </li>
      ))}
    </ol>
  );
}

/* ── the card ─────────────────────────────────────────────────────── */

export function RecoveryPhraseCard({
  owner,
  record,
  onSaved,
}: {
  owner: string;
  record: SealedTradingKey | null | undefined;
  /** Called once they confirm, so a caller gating on it can move on. */
  onSaved?: () => void;
}) {
  const [agreed, setAgreed] = useState<boolean[]>(() => CONSENTS.map(() => false));
  const [phrase, setPhrase] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const reveal = useHoldToReveal();
  const wipe = useRef<number | null>(null);

  // Wipe the words from React state the moment the card unmounts or the
  // reveal is dismissed. The browser may still hold the string, but there
  // is no reason for us to keep a reference to it.
  useEffect(() => () => setPhrase(null), []);

  /** Take the clipboard back, and stop trying if we leave. */
  const forget = useCallback(() => {
    if (wipe.current) window.clearTimeout(wipe.current);
    wipe.current = null;
    setCopied(false);
    void navigator.clipboard?.writeText("").catch(() => {});
  }, []);
  useEffect(() => () => void forget(), [forget]);
  // Hiding the words should take back the copy of them too: a card that
  // has visibly closed should not still be holding the account open on
  // the clipboard.
  useEffect(() => {
    if (!reveal.shown && copied) forget();
  }, [reveal.shown, copied, forget]);

  const all = agreed.every(Boolean);
  const words = phrase ? phrase.split(/\s+/) : [];

  async function show() {
    setErr(null);
    setBusy(true);
    try {
      setPhrase(await revealMnemonic({ owner, rpId: rpId() }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not open your phrase.");
    } finally {
      setBusy(false);
    }
  }

  async function copyAll() {
    try {
      await navigator.clipboard.writeText(words.join(" "));
      setCopied(true);
      if (wipe.current) window.clearTimeout(wipe.current);
      wipe.current = window.setTimeout(forget, CLIPBOARD_MS);
    } catch {
      // Some browsers refuse the clipboard outright. The words are on
      // screen either way, which is what the card is really for.
      setErr("This browser would not let Rift copy. Write the words down instead.");
    }
  }

  function done() {
    forget();
    reveal.conceal();
    setPhrase(null);
    setSaved(true);
    setAgreed(CONSENTS.map(() => false));
    // Persisted on the record, so this is the last time we ask.
    void markBackedUp(owner).then(() => onSaved?.());
  }

  if (!hasMnemonic(record)) {
    return (
      <section className="rounded-xl border border-hairline bg-card px-5 py-5" data-testid="phrase-card">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-hue-amber-tint">
            <KeyRound className="h-[18px] w-[18px] text-hue-amber" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-ink">Recovery phrase</h2>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
              {record
                ? "This account was opened before recovery phrases existed, so it does not have one. Move your money out and open a new account to get a backup."
                : "You will get twelve words to write down when you open your account."}
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-hairline bg-card px-5 py-5" data-testid="phrase-card">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-hue-amber-tint">
          <KeyRound className="h-[18px] w-[18px] text-hue-amber" strokeWidth={1.9} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold text-ink">Recovery phrase</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
            Twelve words that restore this account on any device.
          </p>
        </div>
        {saved && !phrase && (
          <span className="flex flex-shrink-0 items-center gap-1 text-[12.5px] font-medium text-success">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            Saved
          </span>
        )}
      </div>

      {!phrase ? (
        <>
          <ul className="mt-4 space-y-2.5">
            {CONSENTS.map((text, i) => (
              <li key={i}>
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={agreed[i]}
                    onChange={(e) =>
                      setAgreed((prev) => prev.map((v, j) => (j === i ? e.target.checked : v)))
                    }
                    data-testid={`phrase-consent-${i}`}
                    className="mt-0.5 h-[18px] w-[18px] flex-shrink-0 cursor-pointer rounded border-hairline-strong text-accent-solid accent-[var(--color-accent-solid)] focus-visible:ring-2 focus-visible:ring-accent-primary"
                  />
                  <span className="text-[13px] leading-relaxed text-ink-2">{text}</span>
                </label>
              </li>
            ))}
          </ul>
          {err && (
            <p
              className="mt-3 flex items-start gap-2 rounded-lg bg-tint-danger px-3 py-2.5 text-[13px] text-danger"
              data-testid="phrase-error"
            >
              <AlertTriangle className="mt-px h-4 w-4 flex-shrink-0" aria-hidden="true" />
              {err}
            </p>
          )}
          <Button
            className="mt-4"
            variant="secondary"
            disabled={!all || busy}
            onClick={() => void show()}
            data-testid="phrase-reveal"
          >
            {busy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Checking it is you
              </>
            ) : (
              <>
                <Eye className="h-4 w-4" aria-hidden="true" />
                Show my phrase
              </>
            )}
          </Button>
        </>
      ) : (
        <>
          <div className="mt-4">
            <WordGrid words={words} shown={reveal.shown} />
            {!reveal.shown && (
              <button
                type="button"
                onPointerDown={reveal.start}
                onPointerUp={reveal.stop}
                onPointerLeave={reveal.stop}
                onPointerCancel={reveal.stop}
                onContextMenu={(e) => e.preventDefault()}
                data-testid="phrase-hold"
                className="mt-2.5 flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-hairline-strong bg-card text-[13.5px] font-semibold text-ink-2 transition-colors duration-150 hover:text-ink"
              >
                {reveal.holding ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Keep holding
                  </>
                ) : (
                  <>
                    <Eye className="h-4 w-4" aria-hidden="true" />
                    Press and hold to reveal
                  </>
                )}
              </button>
            )}
          </div>
          {reveal.shown && (
            <button
              type="button"
              onClick={() => void copyAll()}
              data-testid="phrase-copy"
              className="mt-2.5 flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-hairline-strong bg-card text-[13.5px] font-semibold text-ink-2 transition-colors duration-150 hover:text-ink"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-success" aria-hidden="true" />
                  Copied all twelve
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  Copy all twelve words
                </>
              )}
            </button>
          )}
          <p className="mt-3 text-[12.5px] leading-relaxed text-ink-3">
            Write them down on paper in this order. They hide again in a minute. Never type them
            into anything but Rift.
          </p>
          {copied && (
            <p
              className="mt-2.5 flex items-start gap-2 rounded-lg bg-hue-amber-tint px-3 py-2.5 text-[12.5px] leading-relaxed text-ink-2"
              data-testid="phrase-copied-warning"
            >
              <AlertTriangle
                className="mt-px h-4 w-4 flex-shrink-0 text-hue-amber"
                aria-hidden="true"
              />
              <span>
                Paste it straight into a password manager and nowhere else. Anything else on this
                device can read what you copy. Rift tries to wipe it again after a minute, which is
                not a guarantee.
              </span>
            </p>
          )}
          <div className="mt-4 flex gap-2">
            <Button onClick={done} data-testid="phrase-written-down">
              <Check className="h-4 w-4" aria-hidden="true" />
              I wrote them down
            </Button>
            {reveal.shown && (
              <Button variant="ghost" onClick={reveal.conceal}>
                Hide
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/* ── the gate ─────────────────────────────────────────────────────── */

/**
 * Shown instead of the market when somebody tries their first buy without
 * having written the twelve words down.
 *
 * This interrupts a person who is trying to spend money, which is the most
 * expensive moment to interrupt anyone, and it earns that: without the
 * words, losing the phone loses the balance, and nobody can give it back.
 * Asking afterwards does not work, because the card that asks has been
 * sitting on the money screen the whole time and gets scrolled past.
 *
 * It is asked once per device and never again, because the answer is
 * recorded on the key record rather than in localStorage.
 */
export function BackupFirst({
  owner,
  record,
  onSaved,
}: {
  owner: string;
  record: SealedTradingKey | null | undefined;
  onSaved: () => void;
}) {
  return (
    <div className="space-y-4" data-testid="backup-first">
      <section className="rounded-xl border border-hairline bg-card px-5 py-6">
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">
          Write these twelve words down first
        </h2>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
          They are the only way back to your money if you lose this phone. Nobody can send them
          to you later, so this is the one time we stop and ask.
        </p>
      </section>
      <RecoveryPhraseCard owner={owner} record={record} onSaved={onSaved} />
    </div>
  );
}
