/**
 * Claim and show your Rift handle, on Settings.
 *
 * Two states, and the unclaimed one is the whole design problem: an empty text
 * box asking a user to invent a unique name is where handle flows die. So the
 * server sends suggestions derived from what it already knows, shown as
 * one-tap chips, and the share link is previewed live as you type — the point
 * of a handle is the link, so you should see it before you commit.
 *
 * The claim form itself lives in handle-claim-form so the first-run prompt
 * shares it rather than copying it.
 */
import { useMyHandle } from "@/hooks/data/use-username";
import { handleLink } from "@/lib/username";
import { Card, CopyButton, Skeleton } from "@/v2/ui";
import { MicroLabel } from "@/v2/ui/brand";
import { HandleAvatar } from "@/v2/ui/handle";
import HandleClaimForm from "./handle-claim-form";

/** A violet "@" chip — the handle motif, reused across both states. */
function AtChip({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const dim = size === "lg" ? "h-12 w-12 text-[24px]" : size === "sm" ? "h-9 w-9 text-[17px]" : "h-10 w-10 text-[19px]";
  return (
    <span
      aria-hidden="true"
      className={`flex flex-shrink-0 items-center justify-center rounded-2xl bg-teal-50 font-display font-extrabold text-accent-primary ${dim}`}
    >
      @
    </span>
  );
}

export function HandleCard({ displayName }: { displayName?: string | null }) {
  const { data, isLoading } = useMyHandle();
  const claimed = data?.username ?? null;

  if (isLoading) {
    return (
      <Card className="p-5">
        <div className="flex items-start gap-4">
          <Skeleton className="h-12 w-12 rounded-2xl" />
          <div className="flex-1 space-y-2.5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-6 w-44" />
            <Skeleton className="h-9 w-full rounded-pill" />
          </div>
        </div>
      </Card>
    );
  }

  if (claimed) {
    return (
      <Card className="p-5">
        <div className="flex items-start gap-4">
          <HandleAvatar username={claimed} displayName={displayName} size="lg" />
          <div className="min-w-0 flex-1">
            <MicroLabel className="text-ink-3">YOUR RIFT USERNAME</MicroLabel>
            <p className="mt-0.5 truncate font-display text-[26px] font-extrabold leading-tight tracking-[-0.02em] text-ink" data-testid="my-handle">
              <span className="text-accent-primary">@</span>
              {claimed}
            </p>
            <p className="mt-1 text-[13px] text-ink-3">
              Anyone can pay you with this. Put the link in your bio.
            </p>
            <div className="mt-3 flex items-center gap-2 rounded-pill border border-hairline bg-surface-subtle px-3.5 py-2">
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
      <div className="flex items-center gap-3">
        <AtChip />
        <div className="min-w-0">
          <MicroLabel className="text-ink-3">USERNAME</MicroLabel>
          <p className="text-[16px] font-semibold text-ink">Pick your username</p>
        </div>
      </div>
      <p className="mt-2 mb-4 text-[13.5px] text-ink-3">People send you money with your username.</p>
      <HandleClaimForm suggestions={data?.suggestions} />
    </Card>
  );
}

export default HandleCard;
