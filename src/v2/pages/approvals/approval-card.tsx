import { useState } from "react";
import { Check, Clock, Fingerprint, Loader2, X, XCircle } from "lucide-react";
import { Button } from "@/v2/ui";
import { HoldToConfirm, MicroLabel } from "@/v2/ui/brand";
import { useApproval, useApprovalActions } from "@/hooks/data/use-approvals";
import {
  chainLabel,
  isApprovalActionable,
  summaryRows,
  summaryTitle,
} from "@/lib/passkeyUtils";
import { shortenString } from "@/lib/utils";

/**
 * One approval request (spec §2d): summary of the stored intent, then
 * passkey approve (preview → sign → approve) or reject.
 */
export default function ApprovalCard({ id, onFinished }: { id: string; onFinished?: () => void }) {
  const { data: approval, isLoading, error } = useApproval(id);
  const { approve, reject } = useApprovalActions(id);
  const [outcome, setOutcome] = useState<
    { kind: "approved"; hash: string } | { kind: "rejected" } | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);

  if (isLoading) {
    return (
      <Shell>
        <div className="flex items-center justify-center gap-2 py-10 text-[14px] text-ink-3">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading request…
        </div>
      </Shell>
    );
  }
  if (error || !approval) {
    return (
      <Shell>
        <Header icon={<XCircle className="h-6 w-6 text-danger" />} tone="danger" title="Request not found" />
        <p className="mt-2 text-[14px] text-ink-3">
          This approval link is invalid, or it belongs to a different account.
        </p>
      </Shell>
    );
  }

  const rows = summaryRows(approval.summary);
  const title = summaryTitle(approval.summary);
  const status = outcome?.kind ?? approval.status;
  const actionable = !outcome && isApprovalActionable(approval.status, approval.expiresAt);
  const busy = approve.isPending || reject.isPending;
  const txHash = outcome?.kind === "approved" ? outcome.hash : approval.result?.transactionHash;

  const onApprove = async () => {
    setActionError(null);
    try {
      const r = await approve.mutateAsync();
      setOutcome({ kind: "approved", hash: r.transactionHash || r.hash });
      onFinished?.();
    } catch (e: any) {
      setActionError(e?.message || "Approval failed");
    }
  };
  const onReject = async () => {
    setActionError(null);
    try {
      await reject.mutateAsync();
      setOutcome({ kind: "rejected" });
      onFinished?.();
    } catch (e: any) {
      setActionError(e?.message || "Couldn't reject the request");
    }
  };

  return (
    <Shell>
      <MicroLabel className="mb-4 block">Approval request</MicroLabel>
      {status === "approved" ? (
        <Header icon={<Check className="h-6 w-6 text-success" />} tone="success" title="Approved" />
      ) : status === "rejected" ? (
        <Header icon={<X className="h-6 w-6 text-ink-3" />} tone="muted" title="Rejected" />
      ) : actionable ? (
        <Header icon={<Fingerprint className="h-6 w-6 text-accent-primary" />} tone="accent" title={title} />
      ) : (
        <Header
          icon={<Clock className="h-6 w-6 text-ink-3" />}
          tone="muted"
          title={status === "failed" ? "This request failed" : "This request has expired"}
        />
      )}

      <p className="mt-2 text-[13.5px] leading-relaxed text-ink-3">
        {status === "approved"
          ? "Your passkey approved this request."
          : status === "rejected"
            ? "Nothing was sent. The requester has been told you declined."
            : actionable
              ? "Review the details. Approving asks for your passkey — Rift can't approve this for you."
              : "No funds moved. Ask the requester to send a new request."}
      </p>

      <dl className="mt-5 divide-y divide-hairline rounded-2xl border border-hairline text-[13.5px]" data-testid="approval-summary">
        {rows.map((r) => (
          <div key={r.label + r.value} className="flex items-start justify-between gap-4 px-3.5 py-2.5">
            <dt className="text-ink-3">{r.label}</dt>
            <dd className="break-all text-right font-medium text-ink tabular-numeric">{r.value}</dd>
          </div>
        ))}
        {approval.chainId && !rows.some((r) => r.label === "Network") ? (
          <div className="flex justify-between px-3.5 py-2.5">
            <dt className="text-ink-3">Network</dt>
            <dd className="font-medium text-ink">{chainLabel(approval.chainId)}</dd>
          </div>
        ) : null}
        {approval.expiresAt && actionable && (
          <div className="flex justify-between px-3.5 py-2.5">
            <dt className="text-ink-3">Expires</dt>
            <dd className="text-ink">{new Date(approval.expiresAt).toLocaleString()}</dd>
          </div>
        )}
      </dl>

      {txHash && (
        <p className="mt-3 text-[12px] text-ink-3">
          Transaction <span className="font-mono text-ink">{shortenString(txHash)}</span>
        </p>
      )}

      {actionError && (
        <div className="mt-4 rounded-2xl bg-tint-danger px-3.5 py-2.5 text-[13px] text-danger" role="alert">
          {actionError}
        </div>
      )}

      {actionable && (
        <div className="mt-6 space-y-2.5">
          <HoldToConfirm
            testId="approval-approve"
            disabled={busy}
            onConfirm={onApprove}
            label={
              <span className="inline-flex items-center gap-2">
                {approve.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Fingerprint className="h-4 w-4" />}
                {approve.isPending ? "Approving…" : "Hold to approve with passkey"}
              </span>
            }
          />
          <Button variant="ghost" block onClick={onReject} disabled={busy}>
            {reject.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Reject
          </Button>
        </div>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[480px] rounded-3xl border border-hairline bg-card p-6 md:p-8">
      {children}
    </div>
  );
}

function Header({
  icon,
  title,
  tone,
}: {
  icon: React.ReactNode;
  title: string;
  tone: "accent" | "success" | "danger" | "muted";
}) {
  const bg =
    tone === "accent"
      ? "bg-violet-soft"
      : tone === "success"
        ? "bg-lime-soft"
        : tone === "danger"
          ? "bg-tint-danger"
          : "bg-surface-subtle";
  return (
    <>
      <div className={`mb-4 flex h-12 w-12 items-center justify-center rounded-2xl ${bg}`}>{icon}</div>
      <h2 className="font-display text-[22px] font-bold leading-tight tracking-[-0.02em] text-ink">{title}</h2>
    </>
  );
}
