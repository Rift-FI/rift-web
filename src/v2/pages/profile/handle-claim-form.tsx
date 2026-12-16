/**
 * The username claim form: suggestions, input, live availability, claim button.
 *
 * Shared by the Settings card and the first-run prompt, deliberately. The
 * interesting behaviour here — a failed check must not disable the button, a
 * locally invalid shape must not hit the network — is the kind that drifts the
 * moment it exists in two places. It did once already.
 *
 * The caller owns the surrounding chrome (card vs modal) and the heading.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import { useClaimHandle, useHandleAvailability } from "@/hooks/data/use-username";
import { HANDLE_MAX, PROBLEM_TEXT, handleLink, normalizeHandle } from "@/lib/username";
import { Button, INPUT_CLASS } from "@/v2/ui";
import { cn } from "@/lib/utils";

export function HandleClaimForm({
  suggestions,
  onClaimed,
  cta = "Claim username",
  autoFocus = false,
  footer,
}: {
  suggestions?: string[] | null;
  onClaimed?: (username: string) => void;
  cta?: string;
  autoFocus?: boolean;
  footer?: React.ReactNode;
}) {
  const claim = useClaimHandle();
  const [draft, setDraft] = useState("");
  const [touched, setTouched] = useState(false);
  const { checking, result, error } = useHandleAvailability(draft);
  const typed = normalizeHandle(draft);

  // Prefill with the first suggestion so the box is never empty on arrival.
  // An empty box asking someone to invent a unique name is where handle flows die.
  useEffect(() => {
    if (suggestions?.length && !draft && !touched) setDraft(suggestions[0]);
  }, [suggestions]);

  // `error` means we could not reach the check, not that the name is taken.
  // Let the claim through and let the server be the authority, rather than
  // leaving a dead button with nothing to act on.
  const canClaim = !!typed && !checking && !claim.isPending && (result?.available === true || !!error);

  async function submit() {
    if (!canClaim) return;
    try {
      const u = await claim.mutateAsync(typed);
      toast.success(`@${u} is yours`);
      onClaimed?.(u);
    } catch (e: any) {
      toast.error(e?.message || "Couldn't save that username.");
    }
  }

  return (
    <div>
      {suggestions?.length ? (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setDraft(s);
                setTouched(true);
              }}
              className={cn(
                "inline-flex items-center rounded-full px-3 py-1.5 text-[13px] font-semibold transition-colors cursor-pointer",
                typed === s
                  ? "bg-teal-50 text-ink ring-2 ring-accent-primary"
                  : "bg-surface-subtle text-ink-2 ring-1 ring-hairline hover:ring-hairline-strong"
              )}
            >
              <span className="text-accent-primary">@</span>
              {s}
            </button>
          ))}
        </div>
      ) : null}

      <div className={suggestions?.length ? "mt-3" : undefined}>
        <label htmlFor="handle-input" className="sr-only">
          Username
        </label>
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[16px] font-bold text-accent-primary">@</span>
          <input
            id="handle-input"
            data-testid="handle-input"
            className={cn(INPUT_CLASS, "pl-8 pr-10")}
            value={draft}
            maxLength={HANDLE_MAX + 1}
            onChange={(e) => {
              setDraft(e.target.value.replace(/^@+/, ""));
              setTouched(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canClaim) void submit();
            }}
            placeholder="yourname"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus={autoFocus}
            aria-invalid={result ? !result.available : undefined}
            aria-describedby="handle-status"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2">
            {checking ? (
              <Loader2 className="h-4 w-4 animate-spin text-ink-3" aria-label="Checking" />
            ) : result?.available ? (
              <Check className="h-4 w-4 text-accent-primary" aria-label="Available" />
            ) : result && !result.available ? (
              <AlertCircle className="h-4 w-4 text-danger" aria-label="Unavailable" />
            ) : null}
          </span>
        </div>

        <p id="handle-status" role="status" className="mt-1.5 min-h-[18px] text-[12.5px]">
          {checking ? (
            <span className="text-ink-3">Checking…</span>
          ) : result?.available ? (
            <span className="font-medium text-accent-primary">
              @{result.username} is free — your link will be {handleLink(result.username)}
            </span>
          ) : result && !result.available ? (
            <span className="font-medium text-danger">
              {result.message || (result.reason ? PROBLEM_TEXT[result.reason] : "Not available.")}
            </span>
          ) : error ? (
            <span className="font-medium text-warning" data-testid="handle-check-failed">
              Couldn’t check that one just now — you can still try to claim it.
            </span>
          ) : (
            <span className="text-ink-3">3 to {HANDLE_MAX} characters. Letters, numbers and underscores.</span>
          )}
        </p>
      </div>

      {/* Said before the tap, not after: the server will not rename it. */}
      <p className="mt-3 text-[12.5px] text-ink-3">You can’t change this later, so pick one you’ll keep.</p>

      <div className="mt-3 flex items-center gap-2">
        <Button disabled={!canClaim} onClick={submit} data-testid="handle-claim">
          {claim.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {cta}
        </Button>
        {footer}
      </div>
    </div>
  );
}

export default HandleClaimForm;
