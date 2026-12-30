import { useState } from "react";
import { useSearchParams } from "react-router";
import { CheckCircle2, Loader2, ShieldAlert } from "lucide-react";
import { Button } from "@/v2/ui";
import { MicroLabel } from "@/v2/ui/brand";
import { recoveryErrorMessage, stopRecoveryByLink } from "@/v2/lib/walletRecovery";

/**
 * /recovery/stop?token=…: the "Not you? Stop it" link from the wallet
 * recovery emails. Works signed out. A button, not an automatic stop on
 * load: mail scanners open links.
 */
export default function StopRecovery() {
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const [state, setState] = useState<"ask" | "busy" | "done" | "error">(token ? "ask" : "error");
  const [message, setMessage] = useState("This link is incomplete. Open it again from the email.");

  const stop = async () => {
    setState("busy");
    try {
      await stopRecoveryByLink(token);
      setState("done");
    } catch (e: any) {
      setMessage(recoveryErrorMessage(e));
      setState("error");
    }
  };

  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-canvas px-4 py-10 text-ink">
      <div className="relative w-full max-w-[420px] rounded-hero border border-hairline bg-card p-7 shadow-modal" data-testid="recovery-stop-page">
        <MicroLabel className="mb-4 block">Account security</MicroLabel>
        {state === "done" ? (
          <>
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-lime-soft text-success">
              <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
            </span>
            <h1 className="mt-5 font-display text-[26px] font-bold tracking-[-0.02em]">Recovery stopped</h1>
            <p className="mt-2 text-[15px] leading-relaxed text-ink-3">
              Nothing changed in your wallet. Someone has access to your email or phone, so sign in to Rift and check your account.
            </p>
          </>
        ) : state === "error" ? (
          <>
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-hairline bg-surface-subtle text-ink-3">
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            </span>
            <h1 className="mt-5 font-display text-[26px] font-bold tracking-[-0.02em]">Couldn't stop it here</h1>
            <p className="mt-2 text-[15px] leading-relaxed text-ink-3" role="status">
              {message}
            </p>
          </>
        ) : (
          <>
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-tint-pending text-pending">
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            </span>
            <h1 className="mt-5 font-display text-[26px] font-bold tracking-[-0.02em]">Stop this wallet recovery?</h1>
            <p className="mt-2 text-[15px] leading-relaxed text-ink-3">
              Someone started recovering your Rift wallet with a new passkey. If this wasn't you, stop it now. Your wallet stays as it is.
            </p>
            <Button variant="danger" size="lg" block className="mt-6" onClick={stop} disabled={state === "busy"} data-testid="recovery-stop-confirm">
              {state === "busy" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Stop recovery
            </Button>
            <p className="mt-3 text-center text-[13px] text-ink-3">If it was you, you can close this page.</p>
          </>
        )}
      </div>
    </div>
  );
}
