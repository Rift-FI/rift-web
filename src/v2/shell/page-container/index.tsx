import type { ReactNode } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router";
import { usePWAShortcuts } from "@/hooks/use-pwa-shortcuts";
import ConsoleShell from "../console-shell";
import Onboarding from "@/features/onboarding";
import Splash from "@/v2/pages/splash";
import Home from "@/v2/pages/home";
import Payments from "@/v2/pages/payments";
import Send from "@/v2/pages/send";
import AddFunds from "@/v2/pages/add-funds";
import PaymentLinks from "@/v2/pages/payment-links";
import PayHandle from "@/v2/pages/pay-handle";
import Settings from "@/v2/pages/profile";
import Passkeys from "@/v2/pages/profile/passkeys";
import Approvals from "@/v2/pages/approvals";
import ApprovePage from "@/v2/pages/approvals/approve";
import Convert from "@/v2/pages/bridge";
import Advanced from "@/v2/pages/advanced";
import Assets from "@/v2/pages/assets";
import WalletConnect from "@/v2/pages/walletconnect";
import Withdraw from "@/features/withdraw";
import SuspendedPage from "@/v2/pages/suspended";
import ResetPassword from "@/features/recovery/reset-password";
import RecoverAccount from "@/features/recovery/recover-account";
import Devices from "@/v2/pages/devices";
import CancelDevice from "@/v2/pages/devices/cancel";
import KycPage from "@/v2/pages/kyc/kyc-page";
import LpPage from "@/v2/pages/lp";
import { LP_ORIGIN, isLpHost, isProdWalletHost } from "@/v2/lib/lpHost";
import LpTermsPage from "@/v2/pages/lp/terms";
import { FEATURE_PREMIA } from "@/v2/lib/premia/flag";
import { PremiaProvider } from "@/v2/lib/premia/store";
import { PremiaAccessProvider, usePremiaAccess, usePremiaVisible } from "@/v2/lib/premia/access";
import PremiaInvite from "@/v2/pages/premia/invite";
import PremiaMarkets from "@/v2/pages/premia";
import PremiaMarket from "@/v2/pages/premia/market";
import PremiaPortfolio from "@/v2/pages/premia/portfolio";
import { FEATURE_HYPERLIQUID } from "@/v2/lib/hyperliquid/flag";
import Hyperliquid from "@/v2/pages/hyperliquid";
import Events from "@/v2/pages/events";
import EventMarket from "@/v2/pages/events/market";
import EventsAccount from "@/v2/pages/events/account";


/** Old Yield links on the wallet: leave for lp.riftfi.com in production, /lp elsewhere. */
function ToYield({ terms }: { terms?: boolean }) {
  if (isProdWalletHost()) {
    window.location.replace(`${LP_ORIGIN}${terms ? "/terms" : "/"}`);
    return null;
  }
  return <Navigate to={terms ? "/lp/terms" : "/lp"} replace />;
}

/** lp.riftfi.com: Yield only. Sign-in (/auth) lands on /app, which comes back here. */
function LpHostRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LpPage />} />
      <Route path="/terms" element={<LpTermsPage />} />
      <Route path="/auth" element={<Onboarding />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/** Keep the query string when redirecting old URLs. */
function Redirect({ to }: { to: string }) {
  const { search } = useLocation();
  const [path, query] = to.split("?");
  const merged = new URLSearchParams(search);
  new URLSearchParams(query || "").forEach((v, k) => merged.set(k, v));
  const qs = merged.toString();
  return <Navigate to={`${path}${qs ? `?${qs}` : ""}`} replace />;
}

/** Old /app/request?type=topup|request links → Add funds tabs. */
function RequestRedirect() {
  const { search } = useLocation();
  const type = new URLSearchParams(search).get("type");
  return <Navigate to={type === "topup" ? "/app/add-funds?tab=buy" : "/app/add-funds?tab=link"} replace />;
}

/**
 * Refuses the PREMIA routes to anyone without a redeemed invite.
 *
 * The status check fails closed (see lib/premia/beta.ts), so an unreachable
 * backend sends people to Home rather than into the section. While the check
 * is in flight nothing renders — PREMIA must not flash and then vanish.
 */
function PremiaGate({ children }: { children: ReactNode }) {
  const { loading } = usePremiaAccess();
  const visible = usePremiaVisible();
  if (loading) return null;
  if (!visible) return <Navigate to="/app" replace />;
  return <>{children}</>;
}

export default function PageContainer() {
  usePWAShortcuts();
  if (isLpHost()) return <LpHostRoutes />;

  return (
    <PremiaAccessProvider>
    <Routes>
      <Route path="/" index element={<Splash />} />
      <Route path="/auth" element={<Onboarding />} />
      {/* The invite link, in the shape the backend's seeding script prints.
          Public: validating a code needs no session, so a recipient learns
          their link is good before being asked to sign in. */}
      {FEATURE_PREMIA && <Route path="/premia" element={<PremiaInvite />} />}
      <Route path="/suspended" element={<SuspendedPage />} />
      <Route path="/approve/:id" element={<ApprovePage />} />
      <Route path="/devices/cancel" element={<CancelDevice />} />
      <Route path="/kyc" element={<KycPage />} />
      {/* Yield (LP pool) lives on lp.riftfi.com; here only for dev/previews */}
      <Route path="/lp" element={isProdWalletHost() ? <ToYield /> : <LpPage />} />
      <Route path="/lp/terms" element={isProdWalletHost() ? <ToYield terms /> : <LpTermsPage />} />
      <Route path="/app/yield" element={<ToYield />} />

      {/* Console — one persistent shell for every signed-in screen */}
      <Route
        element={
          <ConsoleShell>
            <Outlet />
          </ConsoleShell>
        }
      >
      <Route path="/app" element={<Home />} />
      <Route path="/app/payments" element={<Payments />} />
      <Route path="/app/send" element={<Send />} />
      <Route path="/app/withdraw" element={<Withdraw />} />
      <Route path="/app/convert" element={<Convert />} />
      <Route path="/app/add-funds" element={<AddFunds />} />
      <Route path="/app/request" element={<RequestRedirect />} />
      <Route path="/app/receive" element={<Navigate to="/app/add-funds?tab=address" replace />} />
      <Route path="/app/payment-links" element={<PaymentLinks />} />
      <Route path="/app/approvals" element={<Approvals />} />
      <Route path="/app/settings" element={<Settings />} />
      <Route path="/app/settings/security/passkeys" element={<Passkeys />} />
      <Route path="/app/settings/devices" element={<Devices />} />
      <Route path="/app/advanced" element={<Advanced />} />
      <Route path="/app/advanced/assets" element={<Assets />} />
      {/* Swap was removed: Move funds replaces it. */}
      <Route path="/app/advanced/swap" element={<Redirect to="/app/convert" />} />
      <Route path="/app/advanced/walletconnect" element={<WalletConnect />} />

      {/* Hyperliquid — flagged off by default. The account is a trading key held
          on the device, not the Safe, so the route stays dark until the flow has
          been exercised on testnet. */}
      {FEATURE_HYPERLIQUID && <Route path="/app/hyperliquid" element={<Hyperliquid />} />}

      {/* Markets — event trading on the same device key. Same build flag as
          the account screen above, and each page also refuses itself at
          runtime when the beta gate is shut, so a shared link to
          /app/events/o123 gets an uninvited account nowhere. PREMIA already
          owns /app/markets, which is why these live at /app/events. */}
      {FEATURE_HYPERLIQUID && (
        <>
          <Route path="/app/events" element={<Events />} />
          <Route path="/app/events/account" element={<EventsAccount />} />
          <Route path="/app/events/:key" element={<EventMarket />} />
        </>
      )}

      {/* PREMIA trading — additive, feature-flagged AND invite-only. The build
          flag keeps the routes out of the bundle entirely; `PremiaGate` then
          refuses them at runtime for anyone who has not redeemed an invite, so
          typing /app/markets gets a signed-in stranger nowhere. */}
      {FEATURE_PREMIA && (
        <Route
          element={
            <PremiaGate>
              <PremiaProvider>
                <Outlet />
              </PremiaProvider>
            </PremiaGate>
          }
        >
          <Route path="/app/markets" element={<PremiaMarkets />} />
          <Route path="/app/markets/:id" element={<PremiaMarket />} />
          <Route path="/app/portfolio" element={<PremiaPortfolio />} />
        </Route>
      )}
      </Route>

      {/* Old URLs (bookmarks, PWA shortcuts, notifications) */}
      <Route path="/app/pay" element={<Redirect to="/app/send?method=mobile" />} />
      <Route path="/app/send/address" element={<Redirect to="/app/send?method=wallet" />} />
      <Route path="/app/receive/address" element={<Navigate to="/app/add-funds?tab=address" replace />} />
      <Route path="/app/merchant" element={<Redirect to="/app/payment-links" />} />
      <Route path="/app/wallet" element={<Redirect to="/app/payments" />} />
      <Route path="/app/history" element={<Redirect to="/app/payments" />} />
      <Route path="/app/walletconnect" element={<Redirect to="/app/advanced/walletconnect" />} />
      <Route path="/app/settings/connected-apps" element={<Redirect to="/app/advanced/walletconnect" />} />
      <Route path="/app/assets" element={<Redirect to="/app/advanced/assets" />} />
      <Route path="/app/swap" element={<Redirect to="/app/convert" />} />
      <Route path="/app/profile" element={<Redirect to="/app/settings" />} />
      <Route path="/app/profile/security/passkeys" element={<Redirect to="/app/settings/security/passkeys" />} />
      <Route path="/app/profile/wallet-methods" element={<Redirect to="/app/settings/security/passkeys" />} />

      {/* Recovery deep link routes (unauthenticated) */}
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/recover-account" element={<RecoverAccount />} />
      {/* riftfi.com/@name — public pay page. Must sit LAST before the
          catch-all: it matches any single unclaimed segment, and only
          renders when that segment actually starts with "@". */}
      <Route path="/:atHandle" element={<PayHandle />} />

      {/* Catch-all route - redirect unknown paths to home */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </PremiaAccessProvider>
  );
}
