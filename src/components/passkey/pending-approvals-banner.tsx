import { useLocation, useNavigate } from "react-router";
import { ChevronRight, Inbox } from "lucide-react";
import { usePendingApprovals } from "@/hooks/data/use-approvals";

/**
 * Slim banner shown in the authenticated shells when partner / API /
 * automation requests are waiting for the user's passkey approval.
 */
export default function PendingApprovalsBanner() {
  const navigate = useNavigate();
  const location = useLocation();
  const { data } = usePendingApprovals();
  const count = data?.length ?? 0;
  if (count === 0 || location.pathname.startsWith("/app/approvals")) return null;

  return (
    <button
      onClick={() => navigate("/app/approvals")}
      className="flex w-full items-center gap-3 border-b border-hairline bg-tint-purple px-4 py-2.5 text-left transition-colors hover:bg-teal-100"
      data-testid="pending-approvals-banner"
    >
      <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-card ring-1 ring-hairline">
        <Inbox className="h-4 w-4 text-accent-primary" aria-hidden="true" />
      </span>
      <span className="flex-1 text-[13px] font-medium text-ink">
        {count === 1 ? "1 request is waiting for your approval" : `${count} requests are waiting for your approval`}
      </span>
      <span className="font-mono text-[10.5px] font-bold uppercase tracking-[0.12em] text-ink-3">Review</span>
      <ChevronRight className="h-4 w-4 text-ink-3" aria-hidden="true" />
    </button>
  );
}
