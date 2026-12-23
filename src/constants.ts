export const POSTHOG_KEY = import.meta.env.VITE_PUBLIC_POSTHOG_KEY || "phc_5su0p9tKjaWpxMh1IsqCiKd2jcg8W084l4N4eCTRTwo";
export const POSTHOG_HOST = import.meta.env.VITE_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";

// Google OAuth client ID (Web). Must match the GOOGLE_CLIENT_ID(S) env on the
// backend. Set VITE_GOOGLE_CLIENT_ID per-environment in .env.
export const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";

// Apple Sign In Service ID (Web). Looks like "com.rift.web". Must match
// APPLE_CLIENT_ID(S) on the backend. Set VITE_APPLE_CLIENT_ID per-environment.
export const APPLE_CLIENT_ID = import.meta.env.VITE_APPLE_CLIENT_ID || "";
// Where Apple posts the credential after the user authorizes. Apple requires
// this URL to be registered in the Service ID's "Return URLs" — even when
// using popup mode it's used as the postMessage origin. Defaults to the
// current page so single-page popup flow works out of the box.
export const APPLE_REDIRECT_URI =
  import.meta.env.VITE_APPLE_REDIRECT_URI ||
  (typeof window !== "undefined" ? window.location.origin : "");

// Feature flags for login/signup methods
// Set to false to disable the method
export const AUTH_METHODS = {
  phone: true, // Phone number + OTP
  email: true, // Email + OTP
  google: true, // Continue with Google
  apple: true, // Continue with Apple

  /**
   * Username + password SIGN-IN: closed (2026-12-23).
   *
   * The backend refuses it everywhere (403 PASSWORD_LOGIN_DISABLED) after an
   * attacker walked into username-only accounts by guessing password ==
   * username. Accounts are reached by Google, Apple, email + code or phone +
   * code only, so the option is not shown at all.
   */
  usernamePassword: false,

  /**
   * Username + password SIGN-UP: closed (2026-12-13).
   *
   * The backend refuses it outright with 403 PASSWORD_SIGNUP_DISABLED
   * (backend/src/middleware/signupOtp.ts), so leaving the option on screen
   * would offer users a button that cannot work.
   *
   * It was closed because it was the one signup branch that proved nothing:
   * `externalId` took precedence over email and phone, so an email-shaped
   * username skipped OTP verification entirely. New accounts are email+OTP,
   * phone+OTP, Google or Apple.
   */
  usernamePasswordSignup: false,
};

/**
 * Brand-v2 palette, mirroring the token layer in styles/tailwind.css.
 * `surface` is the app/midnight background (used for the Telegram mini-app
 * chrome in the splash screen) and stays midnight. The rest map off the old
 * teal/institutional values onto violet accent, brand status hues and tints.
 * Lime is a fill only and is never represented here as a text/accent colour.
 */
export enum colors {
  surface = "#0B0A0F",
  surfacesubtle = "#FFFFFF",
  surfacealt = "#F8F9FA", // Slightly different shade to avoid duplicate
  textdefault = "#121A1C",
  textsubtle = "#1F2A2D", // Slightly different shade to avoid duplicate
  accentprimary = "#6A2FD0", // violet (AA accent text/icon)
  accentsecondary = "#9254E9", // brand violet
  success = "#1D7A4C",
  warning = "#C78A12",
  danger = "#B42318",
  tintpurple = "rgba(146, 84, 233, 0.14)",
  tintsuccess = "rgba(29, 122, 76, 0.12)",
  tintwarning = "rgba(199, 138, 18, 0.14)",
  tintdanger = "rgba(180, 35, 24, 0.1)",
}
