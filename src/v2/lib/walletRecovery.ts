/**
 * Passkey-loss wallet recovery (backend services/recovery).
 *
 *   GET  /v1/wallet/recovery                         overview + latest case
 *   POST /v1/wallet/recovery/enable                  tickets to sign (turn on)
 *   POST /v1/wallet/recovery/enable/confirm          { signatures }
 *   POST /v1/wallet/recovery/cases                   { otpCode, email | phoneNumber }
 *   POST /v1/wallet/recovery/cases/:id/kyc-check
 *   POST /v1/wallet/recovery/cases/:id/passkey/options
 *   POST /v1/wallet/recovery/cases/:id/passkey       { attestation, possession }
 *   POST /v1/wallet/recovery/cases/:id/cancel
 *   POST /v1/wallet/recovery/cancel-on-chain(/confirm)
 *   POST /v1/wallet/recovery/stop                    { token }  (public, email link)
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { assertPossession, enrolPasskey, type AuthProof } from "@/lib/webauthn";
import { authHeaders, nonCustodialConfig, riftRequest, signTicket } from "@/lib/nonCustodial";
import { getApiBase } from "@/lib/apiBase";
import { friendlyWebAuthnError, isGestureRefusal, rpIdFitsHost } from "@/lib/passkeyUtils";

export type RecoveryCaseStatus =
  | "kyc_required"
  | "passkey_required"
  | "proposed"
  | "grace"
  | "completed"
  | "cancelled"
  | "failed";

export interface RecoveryCase {
  id: string;
  status: RecoveryCaseStatus;
  walletAddress: string;
  kycMustMatchPrevious: boolean;
  kycVerifiedAt: string | null;
  hasNewPasskey: boolean;
  chains: Array<{ chainId: number; status: string; readyAt: string | null; executableAt: string | null }>;
  nextStepAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  completedAt: string | null;
  cancelledAt: string | null;
  /** Only on kyc-check replies. */
  kyc?: "not_started" | "pending" | "failed" | "id_mismatch" | "verified";
}

export interface RecoveryOverview {
  available: boolean;
  enabled: boolean;
  walletAddress?: string | null;
  chains: Array<{ chainId: number; supported?: boolean; deployed?: boolean; enabled?: boolean; pending?: boolean; error?: string }>;
  vetoWindowHours?: number;
  graceDays?: number;
  case: RecoveryCase | null;
}

export const OPEN_CASE: RecoveryCaseStatus[] = ["kyc_required", "passkey_required", "proposed", "grace"];
export const RECOVERY_KEY = ["wallet", "recovery"] as const;

export async function fetchRecovery(): Promise<RecoveryOverview> {
  const { data } = await riftRequest<RecoveryOverview>("GET", "/v1/wallet/recovery");
  return data;
}

export function useRecovery(opts: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: RECOVERY_KEY,
    queryFn: fetchRecovery,
    retry: false,
    refetchInterval: opts.poll ? 15_000 : false,
  });
}

export function useInvalidateRecovery() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: RECOVERY_KEY });
}

interface TicketSet {
  status: string;
  tickets: Array<{ chainId: number; ticketId: string; hashToSign: string }>;
  allowCredentials?: string[];
  rpId?: string;
}

async function signAll(set: TicketSet): Promise<Array<{ ticketId: string; authProof: AuthProof }>> {
  const out: Array<{ ticketId: string; authProof: AuthProof }> = [];
  for (const t of set.tickets) {
    const authProof = await signTicket({
      hashToSign: t.hashToSign,
      allowCredentials: set.allowCredentials ?? [],
      ...(set.rpId ? { rpId: set.rpId } : {}),
    });
    out.push({ ticketId: t.ticketId, authProof });
  }
  return out;
}

/** Turn recovery on: one passkey approval per network that still needs it. */
export async function enableRecovery(): Promise<void> {
  const { data } = await riftRequest<TicketSet>("POST", "/v1/wallet/recovery/enable", {});
  if (!data?.tickets?.length) return;
  const signatures = await signAll(data);
  const { data: res } = await riftRequest<{ results: Array<{ status: string }> }>("POST", "/v1/wallet/recovery/enable/confirm", { signatures });
  const failed = (res?.results ?? []).filter((r) => r.status !== "success");
  if (failed.length) throw new Error("Recovery didn't turn on everywhere. Try again.");
}

export type RecoveryStepUp = { otpCode: string; email: string } | { otpCode: string; phoneNumber: string };

export async function startRecoveryCase(proof: RecoveryStepUp): Promise<RecoveryCase> {
  const { data } = await riftRequest<RecoveryCase>("POST", "/v1/wallet/recovery/cases", proof);
  return data;
}

export async function checkRecoveryKyc(caseId: string): Promise<RecoveryCase> {
  const { data } = await riftRequest<RecoveryCase>("POST", `/v1/wallet/recovery/cases/${encodeURIComponent(caseId)}/kyc-check`, {});
  return data;
}

/**
 * Make the new passkey and hand it to the case. The backend then starts the
 * recovery on-chain and answers with the updated case.
 */
export async function registerRecoveryPasskey(
  caseId: string,
  hooks: { confirmGesture?: () => Promise<void> } = {}
): Promise<RecoveryCase> {
  const base = `/v1/wallet/recovery/cases/${encodeURIComponent(caseId)}`;
  const { data: options } = await riftRequest<any>("POST", `${base}/passkey/options`, {});
  if (!options?.challenge) throw new Error("Passkey options returned no challenge");
  const cfg = nonCustodialConfig();
  const host = typeof window !== "undefined" ? window.location.hostname : "localhost";
  const rpId = options.rp?.id && rpIdFitsHost(host, options.rp.id) ? options.rp.id : cfg.passkeyRpId;
  let enrolled;
  try {
    enrolled = await enrolPasskey({
      rpId,
      rpName: options.rp?.name || cfg.passkeyRpName,
      userName: options.user?.name || "Rift wallet",
      userDisplayName: options.user?.displayName,
      userId: options.user?.id,
      challenge: options.challenge,
      excludeCredIds: (options.excludeCredentials ?? [])
        .map((c: any) => (typeof c === "string" ? c : c?.id))
        .filter((c: unknown): c is string => !!c),
    });
  } catch (e) {
    throw new Error(friendlyWebAuthnError(e));
  }
  const args = { rpId, challenge: options.challenge, credIdB64: enrolled.credIdB64 };
  let possession: AuthProof;
  try {
    possession = await assertPossession(args);
  } catch (e) {
    if (!isGestureRefusal(e) || !hooks.confirmGesture) throw new Error(friendlyWebAuthnError(e));
    await hooks.confirmGesture();
    try {
      possession = await assertPossession(args);
    } catch (e2) {
      throw new Error(friendlyWebAuthnError(e2));
    }
  }
  const { data } = await riftRequest<RecoveryCase>("POST", `${base}/passkey`, {
    attestation: enrolled.attestation,
    possession,
    label: "Recovered passkey",
  });
  return data;
}

export async function cancelRecoveryCase(caseId: string): Promise<RecoveryCase> {
  const { data } = await riftRequest<RecoveryCase>("POST", `/v1/wallet/recovery/cases/${encodeURIComponent(caseId)}/cancel`, {});
  return data;
}

/** After the veto window: stop it with a current passkey (on-chain cancel). */
export async function cancelRecoveryWithPasskey(): Promise<void> {
  const { data } = await riftRequest<TicketSet>("POST", "/v1/wallet/recovery/cancel-on-chain", {});
  if (!data?.tickets?.length) return;
  const signatures = await signAll(data);
  await riftRequest("POST", "/v1/wallet/recovery/cancel-on-chain/confirm", { signatures });
}

/** The "Not you?" email link. Works signed out. */
export async function stopRecoveryByLink(token: string): Promise<{ status: string }> {
  const key = authHeaders(null)["x-api-key"];
  const res = await fetch(`${getApiBase()}/v1/wallet/recovery/stop`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { "x-api-key": key } : {}) },
    body: JSON.stringify({ token }),
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(json?.message || "This link has expired or was already used."), { status: res.status, code: json?.error });
  }
  return json;
}

/** User-facing copy for backend recovery error codes. */
export function recoveryErrorMessage(e: any): string {
  const code = e?.code || e?.error;
  switch (code) {
    case "RECOVERY_NOT_ENABLED":
      return "Recovery wasn't turned on for this wallet, so it can't be recovered here. Contact support.";
    case "RECOVERY_IN_PROGRESS":
      return "A recovery is already in progress for this wallet.";
    case "RECOVERY_LIMIT":
      return "Too many recovery attempts. Contact support.";
    case "RECOVERY_UNAVAILABLE":
      return "Wallet recovery isn't available yet.";
    case "RECOVERY_PROPOSE_FAILED":
      return "We couldn't start the recovery. Try again in a few minutes.";
    case "RECOVERY_NEEDS_PASSKEY":
      return "This recovery is past the 12-hour window. Stop it with your current passkey.";
    case "RECOVERY_VETO_FAILED":
      return "We couldn't stop it just now. Try again.";
    default:
      return e?.message || "Something went wrong. Try again.";
  }
}
