/**
 * The three risks, ticked once before the first buy.
 *
 * Not a wall of terms with one "I accept" at the bottom. The audience
 * research behind these screens found the opposite of what a single box
 * assumes: people do not skim a long agreement and absorb it, they skim
 * it and tick. So there are three boxes, each one sentence, each naming
 * a specific thing that can happen to their money -- and the button stays
 * dead until all three are ticked, which takes three deliberate taps.
 *
 * The full Terms of Service are linked for anyone who wants them. They
 * are not a substitute for these three lines; they are the long version
 * of a product someone has already understood.
 *
 * Written in the first person because a sentence that starts "I" is read
 * as a statement about yourself, and one that starts "You may" is read as
 * boilerplate.
 */
import { useState } from "react";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/v2/ui";
import { markTermsAccepted } from "@/v2/lib/hyperliquid/trading-key";

export const TERMS_URL = "https://riftfi.com/terms";

export const RISKS: readonly string[] = [
  "If I am wrong, I lose the money I put in. Not some of it, all of it.",
  "Some markets have nobody buying. When that happens I cannot take my money out early, and I have to wait for the result.",
  "Rift does not decide the result, and nobody can reverse it once it is in.",
];

/** The ticks on their own, for a screen that already has its own button. */
export function RiskChecklist({
  checked,
  onChange,
  idPrefix = "risk",
}: {
  checked: readonly boolean[];
  onChange: (next: boolean[]) => void;
  idPrefix?: string;
}) {
  return (
    <ul className="space-y-2.5">
      {RISKS.map((text, i) => (
        <li key={i}>
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={checked[i] ?? false}
              onChange={(e) =>
                onChange(RISKS.map((_, j) => (j === i ? e.target.checked : (checked[j] ?? false))))
              }
              data-testid={`${idPrefix}-${i}`}
              className="mt-0.5 h-[18px] w-[18px] flex-shrink-0 cursor-pointer rounded border-hairline-strong accent-[var(--color-accent-solid)] focus-visible:ring-2 focus-visible:ring-accent-primary"
            />
            <span className="text-[13px] leading-relaxed text-ink-2">{text}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/** A line pointing at the long version, for under a checklist. */
export function TermsLink({ className }: { className?: string }) {
  return (
    <p className={className}>
      <a
        href={TERMS_URL}
        target="_blank"
        rel="noreferrer"
        data-testid="terms-link"
        className="text-[12.5px] font-medium text-accent-primary hover:underline"
      >
        Read the full terms
      </a>
    </p>
  );
}

export function allTicked(checked: readonly boolean[]): boolean {
  return RISKS.every((_, i) => checked[i]);
}

/**
 * The gate for an account that already exists and has never seen the
 * risks. New accounts tick the same three boxes on the way in, so this
 * screen is only ever reached by someone who opened one before the ticks
 * existed.
 */
export function AcceptRisks({ owner, onAccepted }: { owner: string; onAccepted: () => void }) {
  const [checked, setChecked] = useState<boolean[]>(RISKS.map(() => false));
  const [busy, setBusy] = useState(false);

  async function accept() {
    setBusy(true);
    // The write is to this device's own IndexedDB, so there is no failure
    // worth a retry button: either it is there or storage is blocked, and
    // a blocked store asks again next time, which is the safe direction.
    await markTermsAccepted(owner);
    setBusy(false);
    onAccepted();
  }

  return (
    <section className="rounded-xl border border-hairline bg-card px-5 py-6" data-testid="accept-risks">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-hue-amber-tint">
          <ShieldAlert className="h-[18px] w-[18px] text-hue-amber" strokeWidth={1.9} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="mt-1.5 text-[15px] font-semibold text-ink">Before you put money on anything</h2>
        </div>
      </div>
      <p className="mt-3 text-[13.5px] leading-relaxed text-ink-2">
        Three things that can happen to your money here. Tick each one.
      </p>
      <div className="mt-4">
        <RiskChecklist checked={checked} onChange={setChecked} idPrefix="accept-risk" />
      </div>
      <Button
        block
        size="lg"
        className="mt-5"
        disabled={!allTicked(checked) || busy}
        onClick={() => void accept()}
        data-testid="accept-risks-submit"
      >
        I understand
      </Button>
      <TermsLink className="mt-3 text-center" />
    </section>
  );
}
