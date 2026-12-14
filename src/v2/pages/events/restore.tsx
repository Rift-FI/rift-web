/**
 * Restore an account from its twelve words.
 *
 * The whole reason the phrase exists. Someone arriving on a new phone
 * types their words, sets up a passkey on THIS device, and their balance
 * is back -- the words are the account, the passkey is only the lock on
 * this particular door.
 *
 * Validation happens before anything is sealed: BIP-39 carries a
 * checksum, so a mistyped word is caught here rather than silently
 * restoring a different, empty account and leaving someone convinced
 * their money is gone.
 */
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/v2/ui";
import { rpId } from "@/v2/lib/hyperliquid/submit";
import {
  addressFromPhrase,
  importTradingKey,
  isValidMnemonic,
  normalizePhrase,
  type SealedTradingKey,
} from "@/v2/lib/hyperliquid/trading-key";

export function RestoreCard({
  owner,
  existing,
  onRestored,
  openSignal,
}: {
  owner: string;
  existing: SealedTradingKey | null | undefined;
  onRestored: () => void;
  /**
   * Bumped by a caller that wants the card opened for somebody. The
   * sign-in screen opens it the moment the three risk ticks are done, so
   * the person lands straight on the words field they came for instead of
   * a collapsed row they have to find and tap. Matches the mobile prop.
   */
  openSignal?: number;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (openSignal) setOpen(true);
  }, [openSignal]);
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [replace, setReplace] = useState(false);

  const phrase = useMemo(() => normalizePhrase(raw), [raw]);
  const count = phrase ? phrase.split(" ").length : 0;
  const valid = count >= 12 && isValidMnemonic(phrase);

  // Shown before they commit: if these words belong to a different
  // account than the one already on this device, say so by address rather
  // than discovering it after the swap.
  const incoming = useMemo(() => {
    if (!valid) return null;
    try {
      return addressFromPhrase(phrase);
    } catch {
      return null;
    }
  }, [valid, phrase]);
  const differs =
    !!existing && !!incoming && existing.address.toLowerCase() !== incoming.toLowerCase();

  async function submit() {
    setErr(null);
    setBusy(true);
    try {
      await importTradingKey({ owner, rpId: rpId(), phrase, replace: replace || !differs });
      setRaw("");
      setOpen(false);
      setReplace(false);
      onRestored();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not restore that account.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="restore-open"
        className="flex w-full items-center gap-3 rounded-xl border border-hairline bg-card px-5 py-4 text-left transition-colors duration-150 hover:border-hairline-strong cursor-pointer"
      >
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-hue-violet-tint">
          <RotateCcw className="h-[18px] w-[18px] text-hue-violet" strokeWidth={1.9} aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block text-[14.5px] font-medium text-ink">
            {existing ? "Restore a different account" : "I already have a recovery phrase"}
          </span>
          <span className="mt-0.5 block text-[12.5px] text-ink-3">
            Twelve words from another device
          </span>
        </span>
      </button>
    );
  }

  return (
    <section className="rounded-xl border border-hairline bg-card px-5 py-5" data-testid="restore-card">
      <h2 className="text-[15px] font-semibold text-ink">Enter your recovery phrase</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
        Twelve words, in order, separated by spaces.
      </p>
      <textarea
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        rows={3}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        aria-label="Recovery phrase"
        placeholder="word word word…"
        data-testid="restore-input"
        className="mt-3 w-full resize-none rounded-xl border border-hairline bg-canvas px-3.5 py-3 text-[14px] text-ink placeholder:text-ink-3 focus:border-hairline-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
      />
      <p
        className={cn(
          "mt-1.5 text-[12.5px]",
          count === 0 ? "text-ink-3" : valid ? "text-success" : "text-ink-3",
        )}
        data-testid="restore-count"
      >
        {count === 0
          ? "Nothing entered yet"
          : valid
            ? `${count} words · checks out`
            : count < 12
              ? `${count} of 12 words`
              : "Those words do not check out. Look again at the spelling and the order."}
      </p>

      {differs && (
        <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-lg bg-tint-pending px-3.5 py-3">
          <input
            type="checkbox"
            checked={replace}
            onChange={(e) => setReplace(e.target.checked)}
            data-testid="restore-replace"
            className="mt-0.5 h-[18px] w-[18px] flex-shrink-0 cursor-pointer rounded border-hairline-strong accent-[var(--color-accent-solid)]"
          />
          <span className="text-[12.5px] leading-relaxed text-ink-2">
            This is a different account from the one on this device. Replace it. Anything the old
            one holds stays there, and you will need its own phrase to reach it again.
          </span>
        </label>
      )}

      {err && (
        <p
          className="mt-3 flex items-start gap-2 rounded-lg bg-tint-danger px-3 py-2.5 text-[13px] text-danger"
          data-testid="restore-error"
        >
          <AlertTriangle className="mt-px h-4 w-4 flex-shrink-0" aria-hidden="true" />
          {err}
        </p>
      )}

      <div className="mt-4 flex gap-2">
        <Button
          disabled={!valid || busy || (differs && !replace)}
          onClick={() => void submit()}
          data-testid="restore-submit"
        >
          {busy ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Restoring
            </>
          ) : (
            "Restore account"
          )}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setOpen(false);
            setRaw("");
            setErr(null);
          }}
        >
          Cancel
        </Button>
      </div>
      <p className="mt-3 text-[12.5px] leading-relaxed text-ink-3">
        This device will ask for a passkey to lock the account here. The words stay yours.
      </p>
    </section>
  );
}
