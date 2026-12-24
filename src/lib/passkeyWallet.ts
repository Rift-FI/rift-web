/**
 * Passkey & wallet endpoints (spec §2c) and approval requests (§2d).
 *
 *   GET    /v1/wallet/status
 *   POST   /v1/wallet/passkeys/options        → registration options
 *   POST   /v1/wallet/passkeys                → setup / migrate / add
 *   POST   /v1/wallet/passkeys/confirm        → add: existing-passkey sigs
 *   GET    /v1/wallet/passkeys
 *   DELETE /v1/wallet/passkeys/:id            → removal tickets
 *   POST   /v1/wallet/passkeys/:id/confirm-removal
 *   GET    /v1/approvals?status=pending | /v1/approvals/:id
 *   POST   /v1/approvals/:id/preview | approve | reject
 */

import { assertPossession, enrolPasskey, type AuthProof } from "./webauthn";
import { ApiResponseError } from "./apiError";
import { nonCustodialConfig, riftRequest, signTicket, requireTicket } from "./nonCustodial";
import {
  normaliseChainStatus,
  normaliseSubmit,
  normaliseTicket,
  parseWalletStatus,
  rpIdFitsHost,
  signerCredentialsFor,
  type ChainMigration,
  type NormalisedTicket,
  type WalletStatus,
} from "./passkeyUtils";
import { friendlyWebAuthnError, isGestureRefusal, isRegistrationRetryable } from "./passkeyUtils";

// ─── wallet status ───────────────────────────────────────────────────

let cachedStatus: WalletStatus | null = null;

/** Login responses carry `walletStatus`; stash it so the gate opens instantly. */
export function primeWalletStatus(raw: unknown): WalletStatus | null {
  const s = parseWalletStatus(raw);
  if (s) cachedStatus = s;
  return s;
}

export function getCachedWalletStatus(): WalletStatus | null {
  return cachedStatus;
}

export function clearWalletStatusCache(): void {
  cachedStatus = null;
}

export async function fetchWalletStatus(): Promise<WalletStatus | null> {
  if (!localStorage.getItem("token")) return null;
  try {
    const { data } = await riftRequest<unknown>("GET", "/v1/wallet/status");
    const s = parseWalletStatus(data);
    if (s) cachedStatus = s;
    return s;
  } catch {
    return cachedStatus;
  }
}

// ─── passkeys ────────────────────────────────────────────────────────

export interface PasskeyRecord {
  id: string;
  credentialId: string;
  label?: string | null;
  signerAddress?: string | null;
  signerKind?: "shared" | "proxy" | string;
  createdAt?: string;
  lastUsedAt?: string | null;
  status?: "pending" | "active" | "removed" | string;
}

export async function listPasskeys(): Promise<PasskeyRecord[]> {
  const { data } = await riftRequest<unknown>("GET", "/v1/wallet/passkeys");
  const d = data as any;
  const list = Array.isArray(d) ? d : d?.passkeys ?? d?.data ?? [];
  return (Array.isArray(list) ? list : []).filter(
    (p: PasskeyRecord) => p && typeof p.id === "string" && p.status !== "removed"
  );
}

interface RegistrationOptions {
  challenge: string;
  rp: { id?: string; name?: string };
  user: { id?: string; name?: string; displayName?: string };
  excludeCredentials?: Array<string | { id: string }>;
}

export type SetupResult =
  | { status: "active"; walletAddress: string }
  | { status: "migrated" | "migrating"; walletAddress: string; chains: ChainMigration[] }
  | { status: "new_wallet"; walletAddress: string; previousAddress?: string }
  | { status: "pending_signature"; tickets: NormalisedTicket[]; credIdB64: string };

/**
 * Fresh proof of the account's own email / phone (or username + password
 * for username-only accounts) sent with a FIRST passkey: new wallet or
 * legacy migration. A legacy migration makes the server sign an owner swap
 * to the new passkey, so a session alone must not be enough (backend
 * requirePasskeySetupStepUp, REQUIRE_OTP_FOR_PASSKEY_SETUP). Not sent when
 * adding a passkey to a passkey wallet: existing passkeys co-sign that.
 * The backend ignores these fields while the flag is off.
 */
export type SetupStepUp =
  | { otpCode: string; email: string }
  | { otpCode: string; phoneNumber: string }
  | { externalId: string; password: string };

/** Backend step-up refusals that a retry can't fix. */
export const FINAL_STEP_UP_CODES = new Set(["PASSKEY_SETUP_CONTACT_REQUIRED", "WEAK_PASSWORD_LOCKED", "PASSWORD_LOGIN_DISABLED"]);

/** Shown to username-only accounts: the backend needs an email/SMS code for a first passkey. */
export const PASSKEY_SETUP_CONTACT_MESSAGE =
  "To set up a passkey, your account needs an email address or phone number. Contact support and we'll help you add one.";

/** First-passkey setup needs the step-up unless the wallet is already passkey-owned. */
export function setupNeedsStepUp(status: WalletStatus | null | undefined): boolean {
  // Unknown mode counts as "not passkey": the extra fields are harmless there.
  return status?.mode !== "passkey";
}

/**
 * The step-up check refused the request (wrong / expired code, lockout,
 * identity mismatch, expired session). It runs before the passkey is
 * stored, so the new credential and its challenge are still good: only the
 * proof needs redoing.
 */
export function isStepUpRejection(e: unknown): e is ApiResponseError {
  if (!(e instanceof ApiResponseError)) return false;
  // Final refusals: no new code or password can fix these, so asking again
  // would loop. (Username-only accounts can't use a password as the proof;
  // a guessable password is refused outright.)
  if (e.code && FINAL_STEP_UP_CODES.has(e.code)) return false;
  if (e.requiresOTP) return true;
  if (e.status === 429 || e.status === 401) return true;
  // The password step-up answers 400 without requiresOTP.
  return e.status === 400 && /password|user not found/i.test(e.message);
}

/**
 * The setup POST went without a code and the server wants one
 * (400 PASSKEY_SETUP_CONTACT_REQUIRED). Like a wrong code, it is refused
 * before the passkey is stored, so the same passkey can be resent with one.
 */
export function isStepUpMissing(e: unknown): e is ApiResponseError {
  return e instanceof ApiResponseError && e.code === "PASSKEY_SETUP_CONTACT_REQUIRED";
}

export interface RegisterHooks {
  /**
   * Called when the browser refused the possession prompt for lack of a
   * fresh user gesture. Resolve once the user has tapped "Confirm your
   * passkey" (that click provides the activation); reject to abort.
   */
  confirmGesture?: () => Promise<void>;
  /** Sent with the setup POST (first passkey only). See SetupStepUp. */
  stepUp?: SetupStepUp;
  /**
   * The step-up was refused, or it was left out and the server asked for
   * it. Resolve with a new proof (the user typed a code) to resend the SAME
   * passkey; reject to give up.
   */
  retryStepUp?: (error: ApiResponseError) => Promise<SetupStepUp>;
}

/**
 * The possession assertion right after create(). Some browsers (Safari)
 * only allow one WebAuthn prompt per user gesture; then we ask the UI for
 * exactly one extra tap and try again.
 */
async function provePossession(
  args: { rpId: string; challenge: string; credIdB64: string },
  hooks: RegisterHooks
): Promise<AuthProof> {
  try {
    return await assertPossession(args);
  } catch (e) {
    if (!isGestureRefusal(e) || !hooks.confirmGesture) {
      throw new Error(friendlyWebAuthnError(e));
    }
  }
  await hooks.confirmGesture();
  try {
    return await assertPossession(args);
  } catch (e) {
    throw new Error(friendlyWebAuthnError(e));
  }
}

/**
 * options → navigator.credentials.create → possession assertion by the
 * new credential over the same challenge → POST /v1/wallet/passkeys
 * { attestation, possession }. Any failure spends the single-use
 * challenge, so a retry always starts again from fresh options.
 */
async function registerPasskey(
  label: string | undefined,
  hooks: RegisterHooks = {}
): Promise<{ raw: any; credIdB64: string }> {
  const { data: options } = await riftRequest<RegistrationOptions>(
    "POST",
    "/v1/wallet/passkeys/options",
    {}
  );
  if (!options?.challenge) throw new Error("Passkey options returned no challenge");
  const cfg = nonCustodialConfig();
  const host = typeof window !== "undefined" ? window.location.hostname : "localhost";
  // Prefer the server's rp.id when the browser will accept it here.
  const rpId = options.rp?.id && rpIdFitsHost(host, options.rp.id) ? options.rp.id : cfg.passkeyRpId;
  const userName =
    options.user?.name ||
    localStorage.getItem("email") ||
    localStorage.getItem("phoneNumber") ||
    "Rift wallet";
  let enrolled;
  try {
    enrolled = await enrolPasskey({
      rpId,
      rpName: options.rp?.name || cfg.passkeyRpName,
      userName,
      userDisplayName: options.user?.displayName,
      userId: options.user?.id,
      challenge: options.challenge,
      excludeCredIds: (options.excludeCredentials ?? [])
        .map((c) => (typeof c === "string" ? c : c?.id))
        .filter((c): c is string => !!c),
    });
  } catch (e) {
    throw new Error(friendlyWebAuthnError(e));
  }
  const possession = await provePossession(
    { rpId, challenge: options.challenge, credIdB64: enrolled.credIdB64 },
    hooks
  );
  let data: any;
  let stepUp = hooks.stepUp;
  try {
    for (;;) {
      try {
        ({ data } = await riftRequest<any>("POST", "/v1/wallet/passkeys", {
          attestation: enrolled.attestation,
          possession,
          ...(label ? { label } : {}),
          ...(stepUp ?? {}),
        }));
        break;
      } catch (e) {
        // Wrong or expired code, or no code when the server wants one: ask
        // for one and resend this same passkey, so a typo doesn't leave an
        // unused passkey on the device.
        if (hooks.retryStepUp && (stepUp ? isStepUpRejection(e) : isStepUpMissing(e))) {
          // Both guards prove e is an ApiResponseError; TS can't narrow through the ternary.
          stepUp = await hooks.retryStepUp(e as ApiResponseError);
          continue;
        }
        throw e;
      }
    }
  } catch (e) {
    if (e instanceof ApiResponseError && isRegistrationRetryable(e.code)) {
      throw new ApiResponseError("We couldn't confirm your new passkey. Please try again.", {
        status: e.status,
        code: e.code,
        requestId: e.requestId,
      });
    }
    throw e;
  }
  return { raw: data?.data && !data.status ? data.data : data, credIdB64: enrolled.credIdB64 };
}

function defaultLabel(): string {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  if (/iPhone|iPad/.test(ua)) return "iPhone / iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Mac OS X/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "This device";
}

/**
 * First passkey (new wallet, legacy migration, unrecoverable legacy) or an
 * additional one when the wallet is already passkey-owned.
 */
export async function setupPasskey(
  label = defaultLabel(),
  hooks: RegisterHooks = {}
): Promise<SetupResult> {
  const { raw, credIdB64 } = await registerPasskey(label, hooks);
  const status = String(raw?.status ?? "");
  if (status === "pending_signature") {
    const tickets = (Array.isArray(raw.tickets) ? raw.tickets : [])
      .map(normaliseTicket)
      .filter((t: NormalisedTicket | null): t is NormalisedTicket => !!t);
    return { status: "pending_signature", tickets, credIdB64 };
  }
  if (status === "migrated" || status === "migrating") {
    const chains: ChainMigration[] = (Array.isArray(raw.chains) ? raw.chains : []).map((c: any) => ({
      chainId: Number(c.chainId),
      status: normaliseChainStatus(c.status),
      ...(c.txHash ? { txHash: c.txHash } : {}),
      ...(c.error ? { error: c.error } : {}),
    }));
    if (raw.walletAddress) localStorage.setItem("address", raw.walletAddress);
    return { status, walletAddress: raw.walletAddress, chains };
  }
  if (status === "new_wallet") {
    if (raw.walletAddress) localStorage.setItem("address", raw.walletAddress);
    return { status, walletAddress: raw.walletAddress, previousAddress: raw.previousAddress };
  }
  if (raw?.walletAddress) localStorage.setItem("address", raw.walletAddress);
  return { status: "active", walletAddress: raw?.walletAddress ?? "" };
}

export interface PasskeyChainResult {
  chainId: number;
  status: string;
  txHash?: string;
  error?: string;
}

export interface AddPasskeyResult {
  credentialId: string;
  /** True only once EVERY deployed chain confirmed the owner add. */
  complete: boolean;
  /** Chains that did not confirm. The passkey cannot sign until they do. */
  failed: PasskeyChainResult[];
}

/**
 * Add another passkey to an active wallet: register the new credential,
 * then approve the add-owner op on every deployed chain with an EXISTING
 * passkey. The credential becomes active only after all chains confirm.
 */
export async function addPasskey(opts: {
  label?: string;
  existing: PasskeyRecord[];
  onStep?: (step: "register" | "approve" | "confirm", detail?: { index: number; total: number }) => void;
  confirmGesture?: () => Promise<void>;
}): Promise<AddPasskeyResult> {
  opts.onStep?.("register");
  const res = await setupPasskey(opts.label || defaultLabel(), { confirmGesture: opts.confirmGesture });
  if (res.status !== "pending_signature") {
    // Backend activated it directly (e.g. nothing deployed yet).
    return { credentialId: "", complete: true, failed: [] };
  }
  const signatures = [];
  for (let i = 0; i < res.tickets.length; i++) {
    const t = res.tickets[i];
    opts.onStep?.("approve", { index: i, total: res.tickets.length });
    const authProof = await signTicket({
      hashToSign: t.hashToSign,
      allowCredentials: signerCredentialsFor(opts.existing, res.credIdB64, t.allowCredentials),
      ...(t.rpId ? { rpId: t.rpId } : {}),
    });
    signatures.push({ ticketId: t.ticketId, authProof });
  }
  opts.onStep?.("confirm");
  /**
   * Read the reply. It used to be discarded, so a partial add reported
   * success: the user was told the passkey was added while the credential
   * stayed `pending`, and a pending credential is filtered out of the
   * signers the backend will accept — so it could not sign anything, on any
   * chain, including the ones where the owner add had landed.
   *
   * `chains` carries a per-chain result and `status` is only "active" once
   * every one of them confirmed.
   */
  const raw: any = await riftRequest("POST", "/v1/wallet/passkeys/confirm", {
    credentialId: res.credIdB64,
    signatures,
  });
  const d = raw?.data ?? raw ?? {};
  const complete = String(d.status) === "active";
  const failed: PasskeyChainResult[] = Array.isArray(d.chains)
    ? d.chains.filter((c: any) => c && c.status !== "success")
    : [];
  return { credentialId: res.credIdB64, complete, failed };
}

/**
 * Finish a passkey whose add stopped half-way.
 *
 * Retrying with addPasskey() cannot do this: it registers a NEW credential,
 * so the half-added one is abandoned — still a Safe owner on whichever
 * chains its tickets landed on, and still unable to sign because the backend
 * only accepts ACTIVE credentials. This resumes the existing credential
 * instead.
 *
 * Confirm with no signatures asks the backend what is still outstanding; it
 * works that out from the chains' own owner lists, so it is correct whether
 * the first attempt failed, its ticket set expired, or a new chain deployed
 * in the meantime. It answers "active" when nothing is left to do.
 */
export async function resumeAddPasskey(opts: {
  credentialId: string;
  existing: PasskeyRecord[];
  onStep?: (step: "approve" | "confirm", detail?: { index: number; total: number }) => void;
}): Promise<AddPasskeyResult> {
  const pending: any = await riftRequest("POST", "/v1/wallet/passkeys/confirm", {
    credentialId: opts.credentialId,
    signatures: [],
  });
  const p = pending?.data ?? pending ?? {};
  if (String(p.status) === "active") {
    return { credentialId: opts.credentialId, complete: true, failed: [] };
  }
  const tickets: NormalisedTicket[] = (Array.isArray(p.tickets) ? p.tickets : [])
    .map(normaliseTicket)
    .filter(Boolean) as NormalisedTicket[];
  if (!tickets.length) {
    return { credentialId: opts.credentialId, complete: false, failed: [] };
  }

  const signatures = [];
  for (let i = 0; i < tickets.length; i++) {
    const t = tickets[i];
    opts.onStep?.("approve", { index: i, total: tickets.length });
    signatures.push({
      ticketId: t.ticketId,
      // Never the credential being added — it cannot vouch for itself.
      authProof: await signTicket({
        hashToSign: t.hashToSign,
        allowCredentials: signerCredentialsFor(opts.existing, opts.credentialId, t.allowCredentials),
        ...(t.rpId ? { rpId: t.rpId } : {}),
      }),
    });
  }
  opts.onStep?.("confirm");
  const raw: any = await riftRequest("POST", "/v1/wallet/passkeys/confirm", {
    credentialId: opts.credentialId,
    signatures,
  });
  const d = raw?.data ?? raw ?? {};
  return {
    credentialId: opts.credentialId,
    complete: String(d.status) === "active",
    failed: Array.isArray(d.chains) ? d.chains.filter((c: any) => c && c.status !== "success") : [],
  };
}

/** Remove a passkey: removal tickets signed by a remaining passkey. */
export async function removePasskey(target: PasskeyRecord, all: PasskeyRecord[]): Promise<void> {
  const active = all.filter((p) => !p.status || p.status === "active");
  if (active.length <= 1) {
    throw new Error("You can't remove your only passkey. Add another passkey first.");
  }
  const { data } = await riftRequest<any>("DELETE", `/v1/wallet/passkeys/${encodeURIComponent(target.id)}`);
  const raw = data?.data && !data.tickets ? data.data : data;
  const tickets: NormalisedTicket[] = (Array.isArray(raw?.tickets) ? raw.tickets : [])
    .map(normaliseTicket)
    .filter((t: NormalisedTicket | null): t is NormalisedTicket => !!t);
  const signatures = [];
  for (const t of tickets) {
    const authProof = await signTicket({
      hashToSign: t.hashToSign,
      allowCredentials: signerCredentialsFor(all, target.credentialId, t.allowCredentials),
      ...(t.rpId ? { rpId: t.rpId } : {}),
    });
    signatures.push({ ticketId: t.ticketId, authProof });
  }
  await riftRequest("POST", `/v1/wallet/passkeys/${encodeURIComponent(target.id)}/confirm-removal`, {
    signatures,
  });
}

// ─── approvals ───────────────────────────────────────────────────────

export interface Approval {
  id: string;
  status: "pending" | "approved" | "rejected" | "expired" | "failed" | string;
  summary?: Record<string, unknown> | null;
  chainId?: number | null;
  createdAt?: string;
  expiresAt?: string;
  result?: { transactionHash?: string; userOpHash?: string } | null;
}

function unwrap<T>(data: any, key: string): T {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    if (data[key] !== undefined) return data[key] as T;
    if (data.data !== undefined && !data.id) return data.data as T;
  }
  return data as T;
}

export async function getApproval(id: string): Promise<Approval> {
  const { data } = await riftRequest<any>("GET", `/v1/approvals/${encodeURIComponent(id)}`);
  return unwrap<Approval>(data, "approval");
}

export async function listPendingApprovals(): Promise<Approval[]> {
  if (!localStorage.getItem("token")) return [];
  const { data } = await riftRequest<any>("GET", "/v1/approvals?status=pending");
  const list = Array.isArray(data) ? data : data?.approvals ?? data?.data ?? [];
  return (Array.isArray(list) ? list : []).filter(
    (a: Approval) => a && typeof a.id === "string" && a.status === "pending"
  );
}

/** preview → passkey → approve. Fresh ticket built server-side from the stored intent. */
export async function approveApproval(
  id: string,
  hooks: { onPromptStart?: () => void; onPromptDone?: () => void } = {}
): Promise<{ transactionHash?: string; userOpHash?: string; hash: string }> {
  const enc = encodeURIComponent(id);
  const { data: preview } = await riftRequest<unknown>("POST", `/v1/approvals/${enc}/preview`, {});
  const ticket = requireTicket(preview, "Approval");
  const authProof = await signTicket(ticket, hooks);
  const { data } = await riftRequest<any>("POST", `/v1/approvals/${enc}/approve`, {
    ticketId: ticket.ticketId,
    authProof,
  });
  const result = data?.result ?? data;
  return normaliseSubmit(result);
}

export async function rejectApproval(id: string): Promise<void> {
  await riftRequest("POST", `/v1/approvals/${encodeURIComponent(id)}/reject`, {});
}
