import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, CircleAlert, Loader2, ShieldCheck } from "lucide-react";
import ActionButton from "@/components/ui/action-button";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Field, INPUT_CLASS } from "@/v2/ui";
import { isPasskeyEnrolmentSupported } from "@/lib/webauthn";
import { apiErrorInfo, friendlyApiErrorMessage, type ApiResponseError } from "@/lib/apiError";
import { maskContact } from "@/lib/maskContact";
import {
  fetchWalletStatus,
  isStepUpMissing,
  PASSKEY_SETUP_CONTACT_MESSAGE,
  setupNeedsStepUp,
  setupPasskey,
  type SetupResult,
  type SetupStepUp,
} from "@/lib/passkeyWallet";
import useWalletAuth, {
  stepUpCodeLength,
  stepUpIdentityFor,
  type StepUpIdentity,
} from "@/hooks/wallet/use-wallet-auth";
import {
  chainLabel,
  mergeMigrationWithStatus,
  migrationProgress,
  type ChainMigration,
  type WalletStatus,
} from "@/lib/passkeyUtils";
import { shortenString } from "@/lib/utils";
import { cannotCreatePasskey, clearPasskeyBlocked, markPasskeyBlocked } from "@/lib/passkeyBlocked";
import { WALLET_STATUS_KEY } from "@/hooks/wallet/use-wallet-status";
import { ConfirmPasskeyPrompt, useGestureConfirm } from "./confirm-passkey";

type Phase =
  | { kind: "intro" }
  | { kind: "code" }
  | { kind: "working" }
  | { kind: "migrating"; walletAddress: string; chains: ChainMigration[] }
  | { kind: "done"; walletAddress: string; migrated: boolean }
  | { kind: "new_wallet"; walletAddress: string; previousAddress?: string };

const POLL_MS = 3000;
/** The backend refuses a second code to the same address within 60 s (OTP_SEND_COOLDOWN_SECONDS). */
const RESEND_SECONDS = 60;

/** Why the code (or password) check refused the setup request. */
function stepUpErrorMessage(e: ApiResponseError | unknown): string {
  const { status, message } = apiErrorInfo(e);
  if (status === 401) return "Your session has expired. Sign in again to continue.";
  if (status === 429) return "Too many attempts. Wait a few minutes, then send a new code.";
  if (message && /does not match/i.test(message)) {
    return "This code is for a different account. Sign out, sign back in and try again.";
  }
  if (message && /password/i.test(message)) return "That password is wrong. Try again.";
  return "That code is wrong or has expired. Check it or send a new one.";
}

function sendErrorMessage(e: unknown): string {
  return (
    friendlyApiErrorMessage(e, { otp: true }) ??
    apiErrorInfo(e).message ??
    "We couldn't send the code. Try again."
  );
}

function proofFor(identity: StepUpIdentity, code: string, password: string): SetupStepUp {
  if (identity.kind === "email") return { otpCode: code, email: identity.email };
  if (identity.kind === "phone") return { otpCode: code, phoneNumber: identity.phoneNumber };
  return { externalId: identity.externalId, password };
}

/**
 * "Secure your wallet with a passkey" — the mandatory first-passkey
 * screen (spec §4 Onboarding). Handles all three backend outcomes of
 * POST /v1/wallet/passkeys:
 *   - new wallet      → passkey-native Safe, done
 *   - legacy wallet   → same address, owner swapped per chain (progress)
 *   - unrecoverable   → a fresh wallet; old address shown as legacy
 */
export default function PasskeySetup(props: {
  status: WalletStatus | null | undefined;
  onDone: () => void;
  /**
   * The account has no email or phone, so no code can be sent. Given by the
   * shell gate: steps aside and opens Support, where we add a contact.
   */
  onContactSupport?: () => void;
}) {
  const { status, onDone, onContactSupport } = props;
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<Phase>({ kind: "intro" });
  const [error, setError] = useState<string | null>(null);
  const isLegacy = status?.mode === "legacy";
  const supported = isPasskeyEnrolmentSupported();
  const pollRef = useRef<number | null>(null);
  const gesture = useGestureConfirm();
  const { userQuery, sendOTPMutation } = useWalletAuth();

  // First-passkey step-up: a fresh code to the account's own email/phone.
  const [identity, setIdentity] = useState<StepUpIdentity | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  /** When the last code went out; drives the resend countdown. */
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [preparing, setPreparing] = useState(false);
  /** No email or phone on the account: no code can be sent. */
  const [noContact, setNoContact] = useState(false);
  /** Set while the passkey is made and waiting for a corrected code. */
  const retryRef = useRef<{ resolve: (p: SetupStepUp) => void; reject: (e: Error) => void } | null>(null);

  const finish = async () => {
    clearPasskeyBlocked(); // a passkey exists now
    await queryClient.invalidateQueries({ queryKey: WALLET_STATUS_KEY });
    onDone();
  };

  const sendCode = async (who: StepUpIdentity) => {
    if (who.kind === "password") return;
    setSending(true);
    setCodeError(null);
    try {
      await sendOTPMutation.mutateAsync(who.kind === "email" ? { email: who.email } : { phoneNumber: who.phoneNumber });
      setSentAt(Date.now());
    } catch (e) {
      setCodeError(sendErrorMessage(e));
    } finally {
      setSending(false);
    }
  };

  /**
   * Who gets the code: the account's own email, else its phone (from
   * /v1/me). Shows the right message and returns null when there is none.
   */
  const resolveIdentity = async (): Promise<{ who: StepUpIdentity } | { message: string }> => {
    const user = userQuery.data ?? (await userQuery.refetch()).data;
    const who = stepUpIdentityFor(user);
    if (!who) return { message: "We couldn't load your account details. Refresh the page and try again." };
    // Username-only accounts: a password is not accepted as the proof
    // (it is the same credential as the session), so don't make a
    // passkey on the device that the backend will refuse.
    if (who.kind === "password") {
      setNoContact(true);
      return { message: PASSKEY_SETUP_CONTACT_MESSAGE };
    }
    return { who };
  };

  /** Open the code step for `who` and send the first code. */
  const askForCode = async (who: StepUpIdentity) => {
    setIdentity(who);
    setCode("");
    setPassword("");
    setCodeError(null);
    setPhase({ kind: "code" });
    await sendCode(who);
  };

  const start = async () => {
    setError(null);
    setNoContact(false);
    if (!setupNeedsStepUp(status)) {
      await run(undefined);
      return;
    }
    setPreparing(true);
    try {
      const r = await resolveIdentity();
      if ("who" in r) await askForCode(r.who);
      else setError(r.message);
    } finally {
      setPreparing(false);
    }
  };

  const submitCode = async () => {
    if (!identity) return;
    const proof = proofFor(identity, code, password);
    setCodeError(null);
    if (retryRef.current) {
      // The passkey already exists; resend it with the new code.
      const pending = retryRef.current;
      retryRef.current = null;
      setPhase({ kind: "working" });
      pending.resolve(proof);
      return;
    }
    await run(proof);
  };

  const cancelCode = () => {
    setCodeError(null);
    if (retryRef.current) {
      const pending = retryRef.current;
      retryRef.current = null;
      pending.reject(new Error("Passkey setup was cancelled."));
      return;
    }
    setPhase({ kind: "intro" });
  };

  /**
   * The server refused the setup POST's proof (wrong / expired code), or
   * wanted a code we didn't send (PASSKEY_SETUP_CONTACT_REQUIRED, e.g. the
   * wallet status said passkey). Either way the passkey already exists: get
   * a code from the user and resend the same passkey with it.
   */
  const retryStepUp = async (e: ApiResponseError): Promise<SetupStepUp> => {
    const proof = new Promise<SetupStepUp>((resolve, reject) => {
      retryRef.current = { resolve, reject };
    });
    if (isStepUpMissing(e)) {
      const r = identity ? { who: identity } : await resolveIdentity();
      if (!("who" in r)) {
        retryRef.current = null;
        throw new Error(r.message);
      }
      await askForCode(r.who);
    } else {
      setCode("");
      setPassword("");
      setCodeError(stepUpErrorMessage(e));
      setPhase({ kind: "code" });
    }
    return proof;
  };

  const run = async (stepUp: SetupStepUp | undefined) => {
    setError(null);
    setPhase({ kind: "working" });
    try {
      // Each attempt fetches fresh options (single-use challenge).
      const res: SetupResult = await setupPasskey(undefined, {
        confirmGesture: gesture.confirmGesture,
        retryStepUp,
        ...(stepUp ? { stepUp } : {}),
      });
      if (res.status === "migrating" || res.status === "migrated") {
        const p = migrationProgress(res.chains);
        if (res.status === "migrated" || p.complete) {
          setPhase({ kind: "done", walletAddress: res.walletAddress, migrated: true });
        } else {
          setPhase({ kind: "migrating", walletAddress: res.walletAddress, chains: res.chains });
        }
      } else if (res.status === "new_wallet") {
        setPhase({
          kind: "new_wallet",
          walletAddress: res.walletAddress,
          previousAddress: res.previousAddress ?? status?.previousAddress ?? status?.walletAddress ?? undefined,
        });
      } else {
        setPhase({ kind: "done", walletAddress: res.status === "active" ? res.walletAddress : "", migrated: false });
      }
    } catch (e: any) {
      // Record a failure that retrying cannot fix, so the gate can offer a
      // way out instead of asking again forever.
      if (cannotCreatePasskey(e)) markPasskeyBlocked();
      setError(e?.message || "Passkey setup failed");
      setPhase({ kind: "intro" });
    }
  };

  // Poll /wallet/status while chains are still being migrated.
  useEffect(() => {
    if (phase.kind !== "migrating") return;
    pollRef.current = window.setInterval(async () => {
      const s = await fetchWalletStatus();
      setPhase((cur) => {
        if (cur.kind !== "migrating") return cur;
        const chains = mergeMigrationWithStatus(cur.chains, s);
        return migrationProgress(chains).complete
          ? { kind: "done", walletAddress: cur.walletAddress, migrated: true }
          : { ...cur, chains };
      });
    }, POLL_MS);
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [phase.kind]);

  return (
    <div className="w-full max-w-md mx-auto bg-card rounded-3xl border border-hairline shadow-modal p-6 md:p-8" data-testid="passkey-setup">
      {phase.kind === "intro" || phase.kind === "working" ? (
        <>
          <div className="w-12 h-12 rounded-2xl bg-violet-soft flex items-center justify-center mb-4">
            <ShieldCheck className="w-6 h-6 text-accent-primary" />
          </div>
          <h2 className="font-display text-[22px] font-bold text-ink leading-tight tracking-[-0.02em]">
            Secure your wallet with a passkey
          </h2>
          <p className="text-[14px] text-ink-2 mt-2 leading-relaxed">
            {isLegacy
              ? "Same wallet, same address — now protected by your passkey. Rift will never be able to move your funds."
              : "Your passkey is the only key to your wallet. Every payment is approved with Face ID, Touch ID or your device PIN — Rift can never move your funds."}
          </p>
          <ul className="mt-5 space-y-2 text-[13px] text-ink">
            <li className="flex gap-2">
              <ShieldCheck className="w-4 h-4 text-accent-primary flex-shrink-0 mt-0.5" />
              Stored on your device and synced by iCloud Keychain or Google Password Manager.
            </li>
            <li className="flex gap-2">
              <ShieldCheck className="w-4 h-4 text-accent-primary flex-shrink-0 mt-0.5" />
              Add a second device or security key later in Settings → Security.
            </li>
          </ul>
          {error && (
            <div className="mt-5 rounded-xl border border-danger/30 bg-danger/5 px-3 py-2 text-[13px] text-danger" role="alert">
              {error}
            </div>
          )}
          {noContact && onContactSupport && (
            <ActionButton type="button" variant="ghost" className="mt-3" onClick={onContactSupport}>
              Contact support
            </ActionButton>
          )}
          {!supported && (
            <div className="mt-5 rounded-xl border border-warning/35 bg-tint-pending px-3 py-2 text-[13px] text-ink">
              This browser can't create passkeys. Open Rift in an up-to-date browser on your phone or computer.
            </div>
          )}
          {gesture.waiting && <ConfirmPasskeyPrompt onConfirm={gesture.confirm} onCancel={gesture.cancel} />}
          <ActionButton
            className={gesture.waiting ? "hidden" : "mt-6"}
            onClick={start}
            loading={phase.kind === "working" || preparing}
            disabled={!supported || phase.kind === "working" || preparing}
          >
            {phase.kind === "working" ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Waiting for your passkey…
              </>
            ) : (
              "Create passkey"
            )}
          </ActionButton>
        </>
      ) : phase.kind === "code" ? (
        identity && <StepUpForm
          identity={identity}
          code={code}
          password={password}
          error={codeError}
          sending={sending}
          sentAt={sentAt}
          onCode={setCode}
          onPassword={setPassword}
          onSubmit={submitCode}
          onResend={() => sendCode(identity)}
          onCancel={cancelCode}
        />
      ) : phase.kind === "migrating" ? (
        <MigrationProgress walletAddress={phase.walletAddress} chains={phase.chains} />
      ) : phase.kind === "new_wallet" ? (
        <>
          <div className="w-12 h-12 rounded-2xl bg-tint-pending flex items-center justify-center mb-4">
            <CircleAlert className="w-6 h-6 text-pending" />
          </div>
          <h2 className="font-display text-[22px] font-bold text-ink leading-tight tracking-[-0.02em]">
            We created a new wallet for you
          </h2>
          <p className="text-[14px] text-ink-2 mt-2 leading-relaxed">
            Your previous wallet's key couldn't be recovered, so it can't be moved to passkey
            protection. Your new passkey wallet is ready to use.
          </p>
          <div className="mt-5 rounded-xl border border-hairline divide-y divide-hairline text-[13px]">
            <AddressRow label="New wallet" value={phase.walletAddress} />
            {phase.previousAddress && (
              <AddressRow label="Previous (legacy, unrecoverable)" value={phase.previousAddress} muted />
            )}
          </div>
          <ActionButton className="mt-6" onClick={finish}>
            Continue
          </ActionButton>
        </>
      ) : (
        <>
          <div className="w-12 h-12 rounded-full border-2 border-midnight bg-accent-solid shadow-hard flex items-center justify-center mb-4">
            <Check className="w-6 h-6 text-on-accent" />
          </div>
          <h2 className="font-display text-[22px] font-bold text-ink leading-tight tracking-[-0.02em]">
            Your wallet is protected
          </h2>
          <p className="text-[14px] text-ink-2 mt-2 leading-relaxed">
            {phase.migrated
              ? "Same wallet, same address — now protected by your passkey."
              : "Your passkey wallet is ready. You'll approve every transaction with it."}
          </p>
          {phase.walletAddress && (
            <div className="mt-5 rounded-xl border border-hairline text-[13px]">
              <AddressRow label="Wallet address" value={phase.walletAddress} />
            </div>
          )}
          <ActionButton className="mt-6" onClick={finish}>
            Continue
          </ActionButton>
        </>
      )}
    </div>
  );
}

export function StepUpForm(props: {
  identity: StepUpIdentity;
  /** What the code unlocks, for the copy ("set up your passkey"). */
  action?: string;
  code: string;
  password: string;
  error: string | null;
  sending: boolean;
  sentAt: number | null;
  onCode: (v: string) => void;
  onPassword: (v: string) => void;
  onSubmit: () => void;
  onResend: () => void;
  onCancel: () => void;
}) {
  const { identity, code, password, error, sending, sentAt } = props;
  const action = props.action ?? "set up your passkey";
  const isPassword = identity.kind === "password";
  const length = stepUpCodeLength(identity);
  const ready = isPassword ? password.length > 0 : code.length === length;
  const destination =
    identity.kind === "email" ? maskContact({ email: identity.email }) : identity.kind === "phone" ? maskContact({ phoneNumber: identity.phoneNumber }) : "";
  const left = useCountdown(sentAt, RESEND_SECONDS);
  // Email codes may hold letters; SMS codes are digits.
  const clean = (v: string) => (identity.kind === "phone" ? v.replace(/\D/g, "") : v.toUpperCase().replace(/[^A-Z0-9]/g, ""));

  return (
    <form
      data-testid="passkey-setup-code"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) props.onSubmit();
      }}
    >
      <div className="w-12 h-12 rounded-2xl bg-violet-soft flex items-center justify-center mb-4">
        <ShieldCheck className="w-6 h-6 text-accent-primary" />
      </div>
      <h2 className="font-display text-[22px] font-bold text-ink leading-tight tracking-[-0.02em]">
        Confirm it's you
      </h2>
      <p className="text-[14px] text-ink-2 mt-2 leading-relaxed">
        {isPassword ? (
          <>Enter your password to {action}.</>
        ) : (
          <>
            We sent a code to <span className="font-medium text-ink">{destination}</span>. Enter it to {action}.
          </>
        )}
      </p>

      {isPassword ? (
        <div className="mt-5">
          <Field label="Password" htmlFor="passkey-setup-password">
            <input
              id="passkey-setup-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => props.onPassword(e.target.value)}
              aria-invalid={!!error}
              className={INPUT_CLASS}
              autoFocus
            />
          </Field>
        </div>
      ) : (
        <div className="mt-5 flex flex-row items-center justify-center w-full">
          <InputOTP
            value={code}
            onChange={(v) => props.onCode(clean(v))}
            maxLength={length}
            inputMode={identity.kind === "phone" ? "numeric" : "text"}
            aria-label="Verification code"
            autoFocus
          >
            <InputOTPGroup className="gap-2">
              {Array.from({ length }, (_, i) => (
                <InputOTPSlot key={i} index={i} className={length > 4 ? "!h-12 !w-12 !rounded-md" : "!rounded-md"} />
              ))}
            </InputOTPGroup>
          </InputOTP>
        </div>
      )}

      {error && (
        <div className="mt-5 rounded-xl border border-danger/30 bg-danger/5 px-3 py-2 text-[13px] text-danger" role="alert">
          {error}
        </div>
      )}

      {!isPassword && (
        <div className="mt-4 flex flex-row items-center justify-center gap-1 text-[13px]">
          <span className="text-ink-3">Didn't get it?</span>
          {sending ? (
            <span className="font-mono text-ink-3">Sending…</span>
          ) : left > 0 ? (
            <span className="font-mono text-ink-3" data-testid="resend-countdown">{`Resend code in ${left}s`}</span>
          ) : (
            <button
              type="button"
              onClick={props.onResend}
              className="font-semibold text-accent-primary hover:opacity-80"
            >
              Resend code
            </button>
          )}
        </div>
      )}

      <div className="mt-6 flex gap-3">
        <ActionButton type="button" variant="ghost" className="flex-1 w-auto" onClick={props.onCancel}>
          Cancel
        </ActionButton>
        <ActionButton type="submit" className="flex-1 w-auto" disabled={!ready}>
          Continue
        </ActionButton>
      </div>
    </form>
  );
}

/** Whole seconds left of `seconds` since `since` (0 when nothing was sent). */
function useCountdown(since: number | null, seconds: number): number {
  const calc = () => (since === null ? 0 : Math.max(0, Math.ceil(seconds - (Date.now() - since) / 1000)));
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    setLeft(calc());
    if (since === null) return;
    const id = window.setInterval(() => {
      const n = calc();
      setLeft(n);
      if (n <= 0) window.clearInterval(id);
    }, 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [since, seconds]);
  return left;
}

function MigrationProgress({ walletAddress, chains }: { walletAddress: string; chains: ChainMigration[] }) {
  const p = migrationProgress(chains);
  return (
    <>
      <div className="w-12 h-12 rounded-2xl bg-violet-soft flex items-center justify-center mb-4">
        <Loader2 className="w-6 h-6 text-accent-primary animate-spin" />
      </div>
      <h2 className="font-display text-[22px] font-bold text-ink leading-tight tracking-[-0.02em]">
        Upgrading your wallet
      </h2>
      <p className="text-[14px] text-ink-2 mt-2 leading-relaxed">
        Same wallet, same address — now protected by your passkey. We're switching
        ownership on each network ({p.done}/{p.total}).
      </p>
      <div className="mt-5 rounded-xl border border-hairline text-[13px]">
        <AddressRow label="Wallet address" value={walletAddress} />
      </div>
      <ul className="mt-4 rounded-xl border border-hairline divide-y divide-hairline" aria-label="Migration progress">
        {chains.map((c) => (
          <li key={c.chainId} className="flex items-center justify-between px-3 py-2.5 text-[13px]">
            <span className="text-ink">{chainLabel(c.chainId)}</span>
            <span
              className={
                c.status === "migrated"
                  ? "text-success font-medium"
                  : c.status === "failed"
                    ? "text-danger font-medium"
                    : "text-ink-3"
              }
            >
              {c.status === "migrated"
                ? "Protected"
                : c.status === "failed"
                  ? "Needs attention"
                  : c.status === "skipped"
                    ? "Later"
                    : "Upgrading…"}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-[12px] text-ink-3">
        Other networks upgrade automatically the first time you use them.
      </p>
    </>
  );
}

function AddressRow({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex items-center justify-between px-3 py-2.5">
      <span className="text-ink-3">{label}</span>
      <span className={`font-mono ${muted ? "text-ink-3" : "text-ink"}`} title={value}>
        {shortenString(value)}
      </span>
    </div>
  );
}
