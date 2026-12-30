import { useState } from "react";
import { Button, Card, Page, PageHeader, SkeletonRows, StatusPill } from "@/v2/ui";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { AlertTriangle, ChevronRight, KeyRound, Loader2, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { addPasskey, listPasskeys, removePasskey, resumeAddPasskey, type PasskeyRecord } from "@/lib/passkeyWallet";
import { WALLET_STATUS_KEY } from "@/hooks/wallet/use-wallet-status";
import { ConfirmPasskeyPrompt, useGestureConfirm } from "@/components/passkey/confirm-passkey";

const PASSKEYS_KEY = ["wallet", "passkeys"] as const;

/**
 * Settings → Security → Passkeys (spec §4 recovery screen).
 *
 * Every passkey here is an owner of the user's Safe. Adding one registers
 * the new credential (this device, another device via the browser's
 * cross-device QR, or a security key) and then approves the add-owner op
 * on each deployed chain with a passkey the wallet already has. Removing
 * one is approved by a remaining passkey; the last one can't be removed.
 */
export default function Passkeys() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: PASSKEYS_KEY,
    queryFn: listPasskeys,
    retry: false,
  });
  const passkeys = (data ?? []).filter((p) => !p.status || p.status === "active");
  const pending = (data ?? []).filter((p) => p.status === "pending");
  const [adding, setAdding] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<PasskeyRecord | null>(null);
  const onlyOne = passkeys.length <= 1;
  const gesture = useGestureConfirm();

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: PASSKEYS_KEY });
    queryClient.invalidateQueries({ queryKey: WALLET_STATUS_KEY });
  };

  const onAdd = async () => {
    if (adding) return;
    setAdding("Waiting for the new passkey…");
    try {
      const r = await addPasskey({
        existing: passkeys,
        confirmGesture: gesture.confirmGesture,
        onStep: (step, d) =>
          setAdding(
            step === "register"
              ? "Waiting for the new passkey…"
              : step === "approve"
                ? `Approve with an existing passkey${d && d.total > 1 ? ` (${d.index + 1}/${d.total})` : ""}…`
                : "Finishing…"
          ),
      });
      // Adding runs one operation per network and any of them can fail. Until
      // all of them confirm the passkey cannot sign at all, so saying
      // "Passkey added" on a partial result was simply untrue.
      if (r.complete) {
        toast.success("Passkey added");
      } else {
        const names = r.failed.map((c) => c.chainId).join(", ");
        toast.error(
          names
            ? `Passkey not finished on ${names}. Open it again to retry — it can't be used until every network confirms.`
            : "Passkey not finished on every network. Open it again to retry."
        );
      }
      refresh();
    } catch (e: any) {
      toast.error(e?.message || "Couldn't add passkey");
      refresh();
    } finally {
      setAdding(null);
    }
  };

  const onResume = async (p: PasskeyRecord) => {
    if (adding) return;
    setAdding("Finishing…");
    try {
      const r = await resumeAddPasskey({
        credentialId: p.credentialId,
        existing: passkeys,
        onStep: (step, d) =>
          setAdding(
            step === "approve"
              ? `Approve with an existing passkey${d && d.total > 1 ? ` (${d.index + 1}/${d.total})` : ""}…`
              : "Finishing…"
          ),
      });
      if (r.complete) toast.success("Passkey ready to use");
      else toast.error("Still not finished on every network. Try again shortly.");
      refresh();
    } catch (e: any) {
      toast.error(e?.message || "Couldn't finish this passkey");
      refresh();
    } finally {
      setAdding(null);
    }
  };

  const onRemove = async (p: PasskeyRecord) => {
    setConfirmRemove(null);
    if (onlyOne) {
      toast.error("You can't remove your only passkey. Add another passkey first.");
      return;
    }
    setRemovingId(p.id);
    try {
      await removePasskey(p, passkeys);
      toast.success("Passkey removed");
      refresh();
    } catch (e: any) {
      toast.error(e?.message || "Couldn't remove passkey");
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <Page width="narrow">
      <PageHeader back="/app/settings" title="Passkeys" />

      <div className="space-y-5">
        <div className="space-y-1.5">
          <p className="text-[15px] leading-relaxed text-ink-2">
            Passkeys are the only keys to your wallet. Any of them can approve transactions — keep at least
            two, on different devices.
          </p>
        </div>

        {!isLoading && onlyOne && passkeys.length === 1 && (
          <div
            className="flex gap-3 rounded-3xl border border-pending/30 bg-tint-pending px-4 py-3.5"
            role="status"
            data-testid="single-passkey-warning"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-pending" aria-hidden="true" />
            <p className="text-[13px] leading-snug text-ink">
              You have only one passkey. If you lose this device and it isn't synced, you'll lose access to
              your wallet. Add a passkey on another device or a security key.
            </p>
          </div>
        )}

        <Card className="overflow-hidden">
          {isLoading ? (
            <SkeletonRows rows={2} />
          ) : error ? (
            <p className="px-5 py-6 text-[14px] text-danger">{(error as Error).message || "Couldn't load passkeys"}</p>
          ) : passkeys.length === 0 ? (
            <p className="px-5 py-10 text-center text-[14px] text-ink-3">No passkeys yet.</p>
          ) : (
            <ul aria-label="Passkeys" className="divide-y divide-hairline">
              {passkeys.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-5 py-4" data-testid="passkey-row">
                  <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border border-hairline bg-surface-subtle text-accent-primary">
                    <KeyRound className="h-[18px] w-[18px]" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14.5px] font-semibold text-ink">{p.label || "Passkey"}</p>
                    <p className="text-[12.5px] text-ink-3">
                      Added {p.createdAt ? new Date(p.createdAt).toLocaleDateString() : "—"}
                      {p.lastUsedAt ? ` · Last used ${new Date(p.lastUsedAt).toLocaleDateString()}` : ""}
                    </p>
                  </div>
                  <StatusPill status="completed" label="Active" />
                  <button
                    onClick={() => setConfirmRemove(p)}
                    disabled={!!removingId || !!adding}
                    title={onlyOne ? "You can't remove your only passkey" : "Remove passkey"}
                    aria-label={`Remove ${p.label || "passkey"}`}
                    className="rounded-lg p-2 text-ink-3 transition-colors hover:bg-tint-danger hover:text-danger disabled:opacity-40 cursor-pointer"
                  >
                    {removingId === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/*
          Finishing is its own action. "Add it again" registered a brand-new
          credential and abandoned this one, which stays a Safe owner on
          whichever networks already confirmed while being unable to sign.
          Resume completes THIS credential, working out what is outstanding
          from the networks themselves.
        */}
        {pending.map((p) => (
          <div
            key={p.id}
            className="flex items-center justify-between gap-3 rounded-2xl border border-hairline bg-surface-subtle px-4 py-3 text-[12.5px] text-ink-2"
          >
            <span>
              {p.label || "Passkey"} is waiting for approval on some networks — it can&apos;t be used until they confirm.
            </span>
            <button
              type="button"
              onClick={() => onResume(p)}
              disabled={!!adding || passkeys.length === 0}
              className="shrink-0 font-semibold text-accent-primary underline underline-offset-2 disabled:opacity-50 cursor-pointer"
            >
              Finish
            </button>
          </div>
        ))}

        {gesture.waiting && <ConfirmPasskeyPrompt onConfirm={gesture.confirm} onCancel={gesture.cancel} />}

        <Button block size="lg" onClick={onAdd} disabled={!!adding || isLoading || passkeys.length === 0}>
          {adding ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" /> {adding}
            </>
          ) : (
            <>
              <Plus className="h-4 w-4" /> Add a passkey
            </>
          )}
        </Button>

        <Link
          to="/app/settings/security/recovery"
          className="flex items-center gap-3 rounded-3xl border border-hairline bg-card px-5 py-4 hover:bg-surface-subtle"
          data-testid="passkeys-recovery-link"
        >
          <ShieldCheck className="h-5 w-5 flex-shrink-0 text-accent-primary" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-[14.5px] font-semibold text-ink">Wallet recovery</span>
            <span className="block text-[12.5px] text-ink-3">Get your wallet back if you lose every passkey</span>
          </span>
          <ChevronRight className="h-4 w-4 text-ink-3" aria-hidden="true" />
        </Link>
      </div>

      {confirmRemove && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-midnight/70 p-4 backdrop-blur-[8px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-3xl border border-hairline bg-card p-6 shadow-modal">
            <h3 className="text-[18px] font-semibold text-ink">
              {onlyOne ? "Can't remove your only passkey" : `Remove "${confirmRemove.label || "Passkey"}"?`}
            </h3>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
              {onlyOne
                ? "Your wallet needs at least one passkey. Add another passkey first, then remove this one."
                : "This passkey will no longer be able to approve transactions. You'll confirm with one of your remaining passkeys."}
            </p>
            <div className="mt-5 flex gap-3">
              <Button variant="secondary" block onClick={() => setConfirmRemove(null)}>
                {onlyOne ? "OK" : "Cancel"}
              </Button>
              {!onlyOne && (
                <Button variant="danger" block onClick={() => onRemove(confirmRemove)}>
                  Remove
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}
