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
import { AtSign } from "lucide-react";
import { useMyHandle } from "@/hooks/data/use-username";
import { handleLink } from "@/lib/username";
import { Card, CopyButton } from "@/v2/ui";
import { HandleAvatar } from "@/v2/ui/handle";
import HandleClaimForm from "./handle-claim-form";

export function HandleCard({ displayName }: { displayName?: string | null }) {
  const { data, isLoading } = useMyHandle();
  const claimed = data?.username ?? null;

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
      <p className="mt-1 mb-3 text-[13.5px] text-ink-3">People send you money with your username.</p>
      <HandleClaimForm suggestions={data?.suggestions} />
    </Card>
  );
}

export default HandleCard;
