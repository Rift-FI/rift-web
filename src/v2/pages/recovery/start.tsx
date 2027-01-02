import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { CheckCircle2, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { Button, Card, Page, PageHeader } from "@/v2/ui";
import { MicroLabel } from "@/v2/ui/brand";
import { StepUpForm } from "@/components/passkey/passkey-setup";
import { ConfirmPasskeyPrompt, useGestureConfirm } from "@/components/passkey/confirm-passkey";
import useWalletAuth, { stepUpIdentityFor, type StepUpIdentity } from "@/hooks/wallet/use-wallet-auth";
import { apiErrorInfo, friendlyApiErrorMessage } from "@/lib/apiError";
import { isPasskeyEnrolmentSupported } from "@/lib/webauthn";
import {
  OPEN_CASE,
  checkRecoveryKyc,
  recoveryErrorMessage,
  registerRecoveryPasskey,
  startRecoveryCase,
  useInvalidateRecovery,
  useRecovery,
  type RecoveryCase,
} from "@/v2/lib/walletRecovery";
import { NetworkStates, caseHeadline, leftText, networkList, useNow, whenText } from "./shared";

const KYCFlow = lazy(() => import("@/features/kyc"));

const KYC_MESSAGES: Record<string, string> = {
  pending: "Your ID check is being reviewed. This usually takes a few minutes.",
  failed: "Your ID check didn't pass. Try again with a clear photo of your ID.",
  id_mismatch: "That ID doesn't match the one already on this account. Use the same ID you verified with before.",
  id_in_use: "That ID is already registered to another Rift account. Contact support.",
  needs_review: "Your ID check passed. Someone at Rift will review this recovery, because your account had no ID on file before, or only a recent one. We'll message you when it's done.",
  not_started: "We haven't received your ID check yet.",
};

/**
 * "I lost my passkey": code to the account's email/phone → identity check →
 * new passkey → waiting period. The steps follow the case on the server, so
 * the page can be left and reopened at any point.
 */
export default function RecoverWallet() {
  const navigate = useNavigate();
  const { data, isLoading } = useRecovery({ poll: true });
  const invalidate = useInvalidateRecovery();
  const [local, setLocal] = useState<RecoveryCase | null>(null);
  const serverCase = data?.case ?? null;
  const c = local && (!serverCase || local.id === serverCase.id) && rank(local) > rank(serverCase) ? local : serverCase;
  const open = c && OPEN_CASE.includes(c.status) ? c : null;

  const update = (next: RecoveryCase) => {
    setLocal(next);
    invalidate();
  };

  return (
    <Page width="narrow">
      <PageHeader back="/app/settings/security/recovery" title="Recover your wallet" />
      {isLoading ? (
        <div className="flex justify-center py-16 text-ink-3">
          <Loader2 className="h-5 w-5 animate-spin" aria-label="Loading" />
        </div>
      ) : !data?.available ? (
        <Card className="p-5">
          <p className="text-[14px] text-ink-2">Wallet recovery isn't available yet. Contact support and we'll help.</p>
        </Card>
      ) : !open ? (
        c?.status === "completed" ? (
          <Done missed={c.unrecoveredChains ?? []} onHome={() => navigate("/app")} />
        ) : (
          <Intro onStarted={update} previous={c} />
        )
      ) : open.status === "kyc_required" ? (
        <KycStep c={open} onUpdate={update} />
      ) : open.status === "passkey_required" ? (
        <PasskeyStep c={open} onUpdate={update} />
      ) : (
        <Waiting c={open} />
      )}
    </Page>
  );
}

const ORDER = ["cancelled", "failed", "kyc_required", "passkey_required", "proposed", "grace", "completed"];
const rank = (c: RecoveryCase | null) => (c ? ORDER.indexOf(c.status) : -1);

function StepLabel({ n }: { n: number }) {
  return <MicroLabel className="mb-3 block">{`Step ${n} / 3`}</MicroLabel>;
}

function Intro({ onStarted, previous }: { onStarted: (c: RecoveryCase) => void; previous: RecoveryCase | null }) {
  const { userQuery, sendOTPMutation } = useWalletAuth();
  const [identity, setIdentity] = useState<StepUpIdentity | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (who: StepUpIdentity) => {
    if (who.kind === "password") return;
    setSending(true);
    setError(null);
    try {
      await sendOTPMutation.mutateAsync(who.kind === "email" ? { email: who.email } : { phoneNumber: who.phoneNumber });
      setSentAt(Date.now());
    } catch (e) {
      setError(friendlyApiErrorMessage(e, { otp: true }) ?? apiErrorInfo(e).message ?? "We couldn't send the code. Try again.");
    } finally {
      setSending(false);
    }
  };

  const begin = async () => {
    setError(null);
    const user = userQuery.data ?? (await userQuery.refetch()).data;
    const who = stepUpIdentityFor(user);
    if (!who || who.kind === "password") {
      setError("Your account needs an email address or phone number to recover the wallet. Contact support.");
      return;
    }
    setIdentity(who);
    setCode("");
    await send(who);
  };

  const submit = async () => {
    if (!identity || identity.kind === "password") return;
    setBusy(true);
    setError(null);
    try {
      const proof = identity.kind === "email" ? { otpCode: code, email: identity.email } : { otpCode: code, phoneNumber: identity.phoneNumber };
      onStarted(await startRecoveryCase(proof));
    } catch (e: any) {
      const info = apiErrorInfo(e);
      setError(info.status === 401 || info.status === 400 ? recoveryErrorMessage(e) || "That code is wrong or has expired." : recoveryErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (identity) {
    return (
      <Card className="p-6">
        <StepLabel n={1} />
        <StepUpForm
          identity={identity}
          action="start recovering your wallet"
          code={code}
          password=""
          error={error}
          sending={sending || busy}
          sentAt={sentAt}
          onCode={setCode}
          onPassword={() => undefined}
          onSubmit={submit}
          onResend={() => send(identity)}
          onCancel={() => setIdentity(null)}
        />
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {previous && (previous.status === "cancelled" || previous.status === "failed") && (
        <Card className="p-5">
          <p className="text-[15px] font-semibold text-ink">{caseHeadline(previous).title}</p>
          <p className="mt-1 text-[14px] text-ink-2">{caseHeadline(previous).body}</p>
        </Card>
      )}
      <Card className="p-6">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-soft text-accent-primary">
          <ShieldCheck className="h-6 w-6" aria-hidden="true" />
        </span>
        <h2 className="mt-4 font-display text-[24px] font-bold tracking-[-0.02em] text-ink">Lost every passkey?</h2>
        <p className="mt-2 text-[15px] leading-relaxed text-ink-2">
          Use this only if no device can open your wallet. If you still have one passkey, use it to add a new one instead.
        </p>
        <ol className="mt-5 space-y-3 text-[14px] text-ink">
          <li className="flex gap-3"><span className="font-mono text-ink-3">1</span>Enter a code we send to your email or phone</li>
          <li className="flex gap-3"><span className="font-mono text-ink-3">2</span>Verify your ID with a selfie</li>
          <li className="flex gap-3"><span className="font-mono text-ink-3">3</span>Create a new passkey on this device</li>
        </ol>
        <p className="mt-5 rounded-2xl bg-tint-pending px-4 py-3 text-[13px] leading-snug text-ink">
          Then there's a waiting period of about 3.5 days before the new passkey takes over. We tell you on every channel, so
          if someone else tries this, you can stop it.
        </p>
        {error && (
          <p className="mt-4 rounded-xl bg-tint-danger px-3 py-2 text-[13px] text-danger" role="alert">
            {error}
          </p>
        )}
        <Button size="lg" block className="mt-6" onClick={begin} disabled={sending} data-testid="recovery-begin">
          {sending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Start recovery
        </Button>
      </Card>
    </div>
  );
}

function KycStep({ c, onUpdate }: { c: RecoveryCase; onUpdate: (c: RecoveryCase) => void }) {
  const [showFlow, setShowFlow] = useState(true);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const polls = useRef(0);

  const check = async (quiet = false) => {
    if (!quiet) setChecking(true);
    try {
      const r = await checkRecoveryKyc(c.id);
      if (r.status !== "kyc_required") return onUpdate(r);
      if (r.kyc && (!quiet || r.kyc !== "not_started")) setMessage(KYC_MESSAGES[r.kyc] ?? null);
      if (r.kyc === "failed" || r.kyc === "id_mismatch" || r.kyc === "id_in_use" || r.kyc === "needs_review") setShowFlow(false);
    } catch (e: any) {
      if (!quiet) setMessage(recoveryErrorMessage(e));
    } finally {
      if (!quiet) setChecking(false);
    }
  };

  // The ID check finishes asynchronously (and may run on a phone through
  // the QR hand-off): keep asking quietly while this step is open.
  useEffect(() => {
    const t = setInterval(() => {
      polls.current += 1;
      void check(true);
    }, 8000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id]);

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <StepLabel n={2} />
        <h2 className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink">Verify your ID</h2>
        <p className="mt-1 text-[14px] leading-relaxed text-ink-2">
          {c.kycMustMatchPrevious
            ? "Use the same ID you verified this account with. We check it's really you before anything changes."
            : "We check it's really you before anything changes."}
        </p>
        {message && (
          <p className="mt-3 rounded-xl bg-tint-pending px-3 py-2 text-[13px] text-ink" role="status" data-testid="recovery-kyc-message">
            {message}
          </p>
        )}
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" onClick={() => check()} disabled={checking} data-testid="recovery-kyc-check">
            {checking && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            I've finished the check
          </Button>
          {!showFlow && (
            <Button onClick={() => { setMessage(null); setShowFlow(true); }}>Try again</Button>
          )}
        </div>
      </Card>
      {showFlow && (
        <Card className="overflow-hidden p-0">
          <Suspense
            fallback={
              <div className="flex justify-center py-16 text-ink-3">
                <Loader2 className="h-5 w-5 animate-spin" aria-label="Loading" />
              </div>
            }
          >
            <KYCFlow onComplete={() => void check()} />
          </Suspense>
        </Card>
      )}
    </div>
  );
}

function PasskeyStep({ c, onUpdate }: { c: RecoveryCase; onUpdate: (c: RecoveryCase) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gesture = useGestureConfirm();
  const supported = isPasskeyEnrolmentSupported();
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      onUpdate(await registerRecoveryPasskey(c.id, { confirmGesture: gesture.confirmGesture }));
    } catch (e: any) {
      setError(recoveryErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-6">
      <StepLabel n={3} />
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-soft text-accent-primary">
        <KeyRound className="h-6 w-6" aria-hidden="true" />
      </span>
      <h2 className="mt-4 font-display text-[22px] font-bold tracking-[-0.02em] text-ink">Create your new passkey</h2>
      <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
        Your ID check passed. This passkey will control your wallet once the waiting period ends.
      </p>
      {!supported && (
        <p className="mt-3 text-[13px] text-danger">This browser can't create passkeys. Open Rift in Chrome or Safari.</p>
      )}
      {error && (
        <p className="mt-4 rounded-xl bg-tint-danger px-3 py-2 text-[13px] text-danger" role="alert">
          {error}
        </p>
      )}
      <Button size="lg" block className="mt-6" onClick={create} disabled={busy || !supported} data-testid="recovery-create-passkey">
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {busy ? "Waiting for your passkey…" : "Create passkey"}
      </Button>
      {gesture.waiting && <ConfirmPasskeyPrompt onConfirm={gesture.confirm} onCancel={gesture.cancel} />}
    </Card>
  );
}

function Waiting({ c }: { c: RecoveryCase }) {
  const now = useNow(true);
  const h = caseHeadline(c);
  return (
    <Card className="p-6" data-testid="recovery-waiting">
      <MicroLabel className="mb-3 block">{c.status === "grace" ? "Almost done" : "Waiting period"}</MicroLabel>
      <h2 className="font-display text-[24px] font-bold tracking-[-0.02em] text-ink">{h.title}</h2>
      {c.nextStepAt && !c.stopping && (
        <p className="mt-3 font-display text-[40px] font-bold leading-none tracking-[-0.03em] text-ink tabular-nums" data-testid="recovery-countdown">
          {leftText(c.nextStepAt, now)}
        </p>
      )}
      <p className="mt-3 text-[14px] leading-relaxed text-ink-2">
        {c.stopping
          ? h.body
          : c.status === "proposed"
          ? `Next step on ${whenText(c.nextStepAt)}. Then a final 3-day wait before your new passkey takes over.`
          : `Your new passkey takes over on ${whenText(c.nextStepAt)}.`}
      </p>
      <NetworkStates c={c} />
      {!!c.unrecoveredChains?.length && (
        <p className="mt-3 text-[13px] leading-snug text-ink-2" data-testid="recovery-missed">
          Your new passkey won't work on {networkList(c.unrecoveredChains)} yet. If you have money there, contact support.
        </p>
      )}
      <p className="mt-4 text-[13px] text-ink-3">You can close this page. We'll email you when your wallet is ready.</p>
    </Card>
  );
}

function Done({ onHome, missed }: { onHome: () => void; missed: number[] }) {
  return (
    <Card className="p-6 text-center" data-testid="recovery-done">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-lime-soft text-success">
        <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
      </span>
      <h2 className="mt-4 font-display text-[26px] font-bold tracking-[-0.02em] text-ink">Wallet recovered</h2>
      <p className="mt-2 text-[14px] text-ink-2">Your new passkey now controls your wallet{missed.length ? `, except on ${networkList(missed)}` : ""}.</p>
      {missed.length > 0 && (
        <p className="mt-3 rounded-2xl bg-tint-pending px-4 py-3 text-left text-[13px] leading-snug text-ink" data-testid="recovery-missed">
          Recovery didn't go through there. If you have money on {missed.length > 1 ? "those networks" : "that network"}, contact support.
        </p>
      )}
      <Button size="lg" block className="mt-6" onClick={onHome}>
        Go to wallet
      </Button>
    </Card>
  );
}
