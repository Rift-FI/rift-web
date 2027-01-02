import { useEffect, useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { chainLabel } from "@/lib/passkeyUtils";
import { Button, Card } from "@/v2/ui";
import { MicroLabel } from "@/v2/ui/brand";
import {
  OPEN_CASE,
  cancelRecoveryCase,
  cancelRecoveryWithPasskey,
  recoveryErrorMessage,
  type RecoveryCase,
} from "@/v2/lib/walletRecovery";

export function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export const whenText = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : "";

export function leftText(iso: string | null | undefined, now: number) {
  if (!iso) return "";
  const ms = Math.max(0, new Date(iso).getTime() - now);
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export const networkList = (ids: number[]) => ids.map((id) => chainLabel(id)).join(", ");

/** One network's state in plain words. */
export function networkState(status: string): string {
  switch (status) {
    case "proposed":
      return "Waiting";
    case "grace":
      return "Final wait";
    case "done":
      return "Recovered";
    case "vetoed":
    case "cancelled":
      return "Stopped";
    case "failed":
      return "Not started";
    default:
      return "Not covered";
  }
}

/** Home banner for an open recovery: for the person recovering, and the owner who didn't start it. */
export function recoveryBanner(c: RecoveryCase): { title: string; body: string } {
  if (c.stopping) return { title: "Stopping a wallet recovery", body: "Open to check on it" };
  return c.status === "kyc_required" || c.status === "passkey_required"
    ? { title: "A wallet recovery was started", body: "Continue it, or stop it if it wasn't you" }
    : { title: "Wallet recovery in progress", body: "See how long is left, or stop it" };
}

/** Plain-words state of an open case, for both the owner and the person recovering. */
export function caseHeadline(c: RecoveryCase): { title: string; body: string } {
  if (c.stopping && c.status !== "grace" && OPEN_CASE.includes(c.status)) {
    return { title: "Stopping this recovery", body: "Some networks haven't confirmed yet. We keep trying every few minutes, and the recovery won't go ahead in the meantime." };
  }
  switch (c.status) {
    case "kyc_required":
      return { title: "Waiting for an ID check", body: "Someone started recovering this wallet. Nothing changes until they pass an identity check." };
    case "passkey_required":
      return { title: "Waiting for a new passkey", body: "The identity check passed. Nothing changes until a new passkey is set up." };
    case "proposed":
      return {
        title: "Recovery in progress",
        body: `Your old passkeys stop working after the waiting period. Until ${whenText(c.nextStepAt)} this can be stopped from here or from the email link.`,
      };
    case "grace":
      return {
        title: "Final waiting period",
        body: `The new passkey takes over on ${whenText(c.nextStepAt)}. Until then, a current passkey can still stop it.`,
      };
    case "completed":
      return {
        title: "Wallet recovered",
        body: c.unrecoveredChains?.length
          ? `Your new passkey now controls this wallet, except on ${networkList(c.unrecoveredChains)}.`
          : "Your new passkey now controls this wallet. Your old passkeys no longer work.",
      };
    case "cancelled":
      return { title: "Recovery stopped", body: "Nothing changed in the wallet." };
    default:
      return { title: "Recovery failed", body: "Nothing changed in the wallet. Contact support if you need help." };
  }
}

/** Where each network stands. Hidden until there is something to show. */
export function NetworkStates({ c }: { c: RecoveryCase }) {
  if (!c.chains.length) return null;
  return (
    <ul className="mt-4 divide-y divide-hairline rounded-2xl border border-hairline text-[14px]" data-testid="recovery-networks">
      {c.chains.map((n) => (
        <li key={n.chainId} className="flex items-center justify-between px-4 py-3">
          <span className="text-ink">{chainLabel(n.chainId)}</span>
          <span className={n.status === "failed" || n.status === "unprotected" ? "text-ink-3" : "text-ink"}>{networkState(n.status)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Not you? Stop it." Shown on the recovery card. Before the veto window
 * ends we stop it for you; after it, only a current passkey can.
 */
export function StopRecoveryCard({ c, onDone }: { c: RecoveryCase; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const grace = c.status === "grace";
  const stop = async () => {
    setBusy(true);
    try {
      if (grace) await cancelRecoveryWithPasskey(c.id);
      else await cancelRecoveryCase(c.id);
      toast.success("Recovery stopped");
      onDone();
    } catch (e: any) {
      toast.error(recoveryErrorMessage(e));
      onDone(); // part of it may have been stopped: show where it stands
    } finally {
      setBusy(false);
    }
  };
  const h = caseHeadline(c);
  return (
    <Card className="p-5" data-testid="recovery-case-card">
      <div className="flex gap-3">
        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-tint-pending text-pending">
          <ShieldAlert className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <MicroLabel>Wallet recovery</MicroLabel>
          <p className="mt-1 text-[16px] font-semibold text-ink">{h.title}</p>
          <p className="mt-1 text-[14px] leading-relaxed text-ink-2">{h.body}</p>
        </div>
      </div>
      <NetworkStates c={c} />
      {!c.stopping && (
        <Button variant="secondary" block className="mt-4" onClick={() => navigate("/app/recovery")} data-testid="recovery-resume">
          {c.status === "kyc_required" || c.status === "passkey_required" ? "This is me, continue" : "See progress"}
        </Button>
      )}
      <p className="mt-4 text-[13px] text-ink-3">Didn't start this? Stop it now.</p>
      <Button variant="danger" block className="mt-2" onClick={stop} disabled={busy} data-testid="recovery-stop">
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {grace ? "Stop with my passkey" : "Stop this recovery"}
      </Button>
    </Card>
  );
}
