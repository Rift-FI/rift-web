import { useEffect } from "react";
import rift from "@/lib/rift";
import { sleep } from "@/lib/utils";
import { LoginResponse, SignupResponse } from "@rift-finance/wallet";
import { useMutation, useQuery } from "@tanstack/react-query";
import posthog from "posthog-js";
import { clearWalletStatusCache, primeWalletStatus } from "@/lib/passkeyWallet";


const TEST = import.meta.env.VITE_TEST == "true";
const ERROR_OUT = import.meta.env.VITE_ERROR_OUT == "true";
export interface sendOTP {
  phoneNumber?: string;
  email?: string;
}

async function sendOTP(args: sendOTP) {
  if (TEST || ERROR_OUT) {
    await sleep(1_000);
    if (ERROR_OUT) throw new Error("Testing Error handling");
    return true;
  }

  if (!args.phoneNumber && !args.email) {
    throw new Error("Either phoneNumber or email is required");
  }

  const payload = args.phoneNumber
    ? { phone: args.phoneNumber }
    : { email: args.email! };

  const res = await rift.auth.sendOtp(payload);

  

  return true;
}

export interface signInArgs {
  otpCode?: string;
  phoneNumber?: string;
  email?: string;
  externalId?: string;
  password?: string;
}
async function signIn(args: signInArgs) {
  if (TEST || ERROR_OUT) {
    await sleep(5_000);
    if (ERROR_OUT) throw new Error("Testing Error handling");
    return {
      address: "0x00000000219ab540356cBB839Cbe05303d7705Fa",
    } as LoginResponse;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let payload: any;

  if (args.externalId && args.password) {
    // Username/password login
    payload = {
      externalId: args.externalId,
      password: args.password,
    };
  } else if (args.otpCode) {
    // OTP login (phone or email)
    const identifier =
      args.phoneNumber ??
      args.email ??
      localStorage.getItem("phoneNumber") ??
      localStorage.getItem("email");
    if (!identifier) {
      throw new Error("No identifier found for OTP login");
    }

    payload = args.phoneNumber
      ? {
          otpCode: args.otpCode,
          phoneNumber: identifier.replace("-", ""),
        }
      : {
          otpCode: args.otpCode,
          email: identifier,
        };
  } else {
    throw new Error("Invalid login parameters");
  }

  const response = await rift.auth.login(payload);
  rift.auth.setBearerToken(response.accessToken);

  // Phase-2 backend returns the smart-account address as `evmAddress`
  // in session-mode responses (see backend/src/utils/attachSession.ts).
  // The v1 SDK's typed response still says `address`, so read whichever
  // is populated so signups/logins work on both old and new backends.
  const evmAddress =
    (response as any).evmAddress ?? (response as any).address ?? "";
  localStorage.setItem("token", response.accessToken);
  localStorage.setItem("address", evmAddress);

  // No key provisioning at login any more: the response carries
  // `walletStatus` (spec §2c). needsPasskeySetup → the mandatory
  // "Secure your wallet with a passkey" screen takes over.
  clearWalletStatusCache();
  primeWalletStatus((response as any).walletStatus);

  // Identify user for analytics after successful login
  try {
    const userResponse = await rift.auth.getUser();
    const user = userResponse?.user;
    
    // Track sign in
    const authMethod = args.externalId && args.password 
      ? "username_password" 
      : args.phoneNumber 
      ? "phone_otp" 
      : args.email 
      ? "email_otp" 
      : "unknown";
    
    posthog.identify(user?.externalId || user?.email || user?.phoneNumber || args.externalId || "unknown", {
      email: user?.email,
      phone: user?.phoneNumber,
      external_id: user?.externalId,
      telegram_id: user?.telegramId,
      address: evmAddress,
    });
    
    posthog.capture("SIGN_IN", {
      auth_method: authMethod,
      has_email: !!user?.email,
      has_phone: !!user?.phoneNumber,
      has_external_id: !!user?.externalId,
      telegram_id: user?.telegramId || null,
    });
  } catch {
    // If we can't get user data, still identify with what we have
    const identifier = args.externalId || args.phoneNumber || args.email || "unknown";
    posthog.identify(identifier);
    posthog.capture("SIGN_IN", {
      auth_method: args.externalId ? "username_password" : args.phoneNumber ? "phone_otp" : "email_otp",
    });
  }

  return response;
}

export interface signUpArgs {
  phoneNumber?: string;
  email?: string;
  externalId?: string;
  password?: string;
  /**
   * OTP the user just received for `phoneNumber` / `email`. Sent with
   * email/phone sign-ups so the backend can verify ownership of the
   * identifier (enforced when REQUIRE_SIGNUP_OTP=true; verified and
   * turned into a one-time proof either way). The proof lets the
   * follow-up login reuse the SAME code.
   */
  otpCode?: string;
}
async function signUpUser(args: signUpArgs) {
  if (TEST || ERROR_OUT) {
    await sleep(5_000);
    if (ERROR_OUT) throw new Error("Testing Error handling");
    return {} as unknown as SignupResponse;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let payload: any;

  if (args.externalId && args.password) {
    // Username/password signup
    payload = {
      externalId: args.externalId,
      password: args.password,
    };
  } else if (args.phoneNumber) {
    // Phone number signup
    payload = {
      phoneNumber: args.phoneNumber,
      ...(args.otpCode ? { otpCode: args.otpCode } : {}),
    };
  } else if (args.email) {
    // Email signup
    payload = {
      email: args.email,
      ...(args.otpCode ? { otpCode: args.otpCode } : {}),
    };
  } else {
    throw new Error("Invalid signup parameters");
  }

  // Signup provisions no key or envelope: the wallet is created when
  // the user registers their first passkey (POST /v1/wallet/passkeys).
  const response = await rift.auth.signup(payload);

  // Track sign up
  const signupMethod = args.externalId && args.password 
    ? "username_password" 
    : args.phoneNumber 
    ? "phone_otp" 
    : args.email 
    ? "email_otp" 
    : "unknown";
  
  const identifier = response?.userId || args.externalId || args.phoneNumber || args.email || "unknown";
  
  posthog.identify(identifier, {
    email: args.email || null,
    phone: args.phoneNumber || null,
    external_id: args.externalId || null,
    telegram_id: response?.userId || null,
  });
  
  posthog.capture("SIGN_UP", {
    auth_method: signupMethod,
    has_email: !!args.email,
    has_phone: !!args.phoneNumber,
    has_external_id: !!args.externalId,
    telegram_id: response?.userId || null,
  });

  return response;
}

/**
 * Who a step-up code goes to: the signed-in account's OWN email, else its
 * phone. The backend refuses a code for any other identifier (verifyOtp
 * identityMismatch), so this reads /v1/me, never what was typed at login.
 * Username-only accounts have neither and confirm with their password.
 */
export type StepUpIdentity =
  | { kind: "email"; email: string }
  | { kind: "phone"; phoneNumber: string }
  | { kind: "password"; externalId: string };

export function stepUpIdentityFor(
  user: { email?: string | null; phoneNumber?: string | null; externalId?: string | null } | null | undefined
): StepUpIdentity | null {
  if (user?.email) return { kind: "email", email: user.email };
  if (user?.phoneNumber) return { kind: "phone", phoneNumber: user.phoneNumber };
  if (user?.externalId) return { kind: "password", externalId: user.externalId };
  return null;
}

/**
 * Email and SMS codes are both 4 characters, as on the sign-in screens
 * (the SMS service issues 4 digits; a 6-box field could never be filled).
 */
export function stepUpCodeLength(_identity: StepUpIdentity): number {
  return 4;
}

async function getUser() {
  const response = await rift.auth.getUser();
  const user = response.user ?? null;

  return user;
}

export default function useWalletAuth() {
  const signUpMutation = useMutation({
    mutationFn: signUpUser,
  });

  const signInMutation = useMutation({
    mutationFn: signIn,
  });

  const sendOTPMutation = useMutation({
    mutationFn: sendOTP,
    onSuccess: () => {},
  });

  const userQuery = useQuery({
    queryKey: ["user"],
    queryFn: () => getUser(),
    throwOnError: false,
    enabled: !!localStorage.getItem("token"),
  });

  // Identify user for analytics when user data is successfully fetched
  // This handles cases where user is already logged in and app restarts
  useEffect(() => {
    if (userQuery.data) {
      const userData = userQuery.data as Record<string, any>;
      const identifier = userData.externalId || userData.email || userData.phoneNumber || "unknown";

      // Backend has renamed the smart-account address field to `evmAddress`
      // in some responses. Prefer that, fall back to `address`. Refresh
      // localStorage so display components (which read synchronously) get
      // the fresh value on the next render — this heals the "undefined"
      // that older bundles cached at login time.
      const freshAddress = userData.evmAddress || userData.address || "";
      if (
        freshAddress &&
        freshAddress !== localStorage.getItem("address")
      ) {
        localStorage.setItem("address", freshAddress);
      }

      posthog.identify(identifier, {
        email: userData.email,
        phone: userData.phoneNumber,
        external_id: userData.externalId,
        telegram_id: userData.telegramId,
        address: freshAddress,
        display_name: userData.displayName || userData.display_name,
        has_payment_account: !!(userData.paymentAccount || userData.payment_account),
        created_at: userData.createdAt,
      });
    }
  }, [userQuery.data]);

  return {
    user: rift?.auth?.isAuthenticated(),
    signUpMutation,
    signInMutation,
    sendOTPMutation,
    userQuery,
  };
}
