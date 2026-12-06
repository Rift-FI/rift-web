/**
 * Claim and show your Rift handle.
 *
 * Two states, and the unclaimed one is the whole design problem: an empty text
 * box asking a user to invent a unique name is where handle flows die. So the
 * server sends suggestions derived from what it already knows, shown as
 * one-tap chips, and the share link is previewed live as you type — the point
 * of a handle is the link, so you should see it before you commit.
 *
 * Availability is answered locally for shape errors and only hits the network
 * for names that could actually be free.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertCircle, AtSign, Check, Loader2 } from "lucide-react";
import { useClaimHandle, useHandleAvailability, useMyHandle } from "@/hooks/data/use-username";
import { HANDLE_MAX, PROBLEM_TEXT, handleLink, normalizeHandle } from "@/lib/username";
import { Button, Card, CopyButton, INPUT_CLASS } from "@/v2/ui";
import { HandleAvatar } from "@/v2/ui/handle";
import { cn } from "@/lib/utils";

export function HandleCard({ displayName }: { displayName?: string | null }) {
  const { data, isLoading } = useMyHandle();
  const claim = useClaimHandle();
  const [draft, setDraft] = useState("");
  const [touched, setTouched] = useState(false);
  const { checking, result, error } = useHandleAvailability(draft);
  const typed = normalizeHandle(draft);

  // Prefill with the first suggestion so the box is never empty on arrival.
  useEffect(() => {
    if (!data?.username && data?.suggestions?.length && !draft && !touched) setDraft(data.suggestions[0]);
  }, [data?.username, data?.suggestions]);

  const claimed = data?.username ?? null;
  // `error` means we could not reach the check, not that the name is taken.
  // Let the claim through and let the server be the authority, rather than
  // leaving a dead button with nothing to act on.
  const canClaim = !!typed && !checking && !claim.isPending && (result?.available === true || !!error);

  async function submit() {
    if (!canClaim) return;
    try {
      const u = await claim.mutateAsync(typed);
      toast.success(`@${u} is yours`);
    } catch (e: any) {
      toast.error(e?.message || "Couldn't save that username.");
    }
  }

  if (isLoading) {
    return (
      <Card className="p-5">
        <div className="h-20 animate-pulse rounded bg-surface-subtle" />
      </Card>
    );
  }

  if (claimed) {
    return (
      <Card className="p-5">
        <div className="flex items-start gap-3">
          <HandleAvatar username={claimed} displayName={displayName} size="lg" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-ink-2">Your Rift username</p>
            <p className="truncate text-[20px] font-semibold text-ink" data-testid="my-handle">
              @{claimed}
            </p>
            <p className="mt-1 text-[13px] text-ink-3">
              Anyone can pay you with this. Put the link in your bio.
            </p>
            <div className="mt-3 flex items-center gap-2 rounded-md border border-hairline bg-surface-subtle px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink">{handleLink(claimed)}</span>
              <CopyButton value={`https://${handleLink(claimed)}`} label="Copy link" />
            </div>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-5">
      <div className="flex items-center gap-2">
        <AtSign className="h-4 w-4 text-accent-primary" aria-hidden="true" />
        <p className="text-[15px] font-semibold text-ink">Pick your username</p>
      </div>
      <p className="mt-1 text-[13.5px] text-ink-3">
        People send you money with <strong className="text-ink">@yourname</strong> instead of a long wallet address.
      </p>

      {data?.suggestions?.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {data.suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setDraft(s);
                setTouched(true);
              }}
              className={cn(
                "rounded-full px-3 py-1.5 text-[13px] font-semibold transition-colors",
                typed === s
                  ? "bg-teal-50 text-accent-primary ring-2 ring-accent-primary"
                  : "bg-surface-subtle text-ink-2 ring-1 ring-hairline hover:ring-hairline-strong"
              )}
            >
              @{s}
            </button>
          ))}
        </div>
      ) : null}

      <div className="mt-3">
        <label htmlFor="handle-input" className="sr-only">
          Username
        </label>
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px] font-semibold text-ink-3">@</span>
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
            placeholder="yourname"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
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

      <div className="mt-3 flex gap-2">
        <Button disabled={!canClaim} onClick={submit} data-testid="handle-claim">
          {claim.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          Claim username
        </Button>
      </div>
    </Card>
  );
}

export default HandleCard;
