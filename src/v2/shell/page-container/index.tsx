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
import PartnerLink from "@/v2/pages/partner-link";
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
import { FEATURE_HYPERLIQUID } from "@/v2/lib/hyperliquid/flag";
import Events from "@/v2/pages/events";
import EventMarket from "@/v2/pages/events/market";
import EventsAccount from "@/v2/pages/events/account";
import Invite from "@/v2/pages/invite";
import Arena from "@/v2/pages/arena";
import Support from "@/v2/pages/support";
import DmInbox from "@/v2/pages/dm/inbox";
import DmThreadPage from "@/v2/pages/dm/thread";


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

export default function PageContainer() {
  usePWAShortcuts();
  if (isLpHost()) return <LpHostRoutes />;

  return (
    <Routes>
      <Route path="/" index element={<Splash />} />
      <Route path="/auth" element={<Onboarding />} />
      {/* Smart invite link. Two-segment path, so it never collides with the
          single-segment /:atHandle pay page below. */}
      <Route path="/r/:code" element={<Invite />} />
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
      {/* Partner dashboard device-link approval. Inside the shell so the
          signed-in nav stays visible; the QR still deep-links to /link-partner. */}
      <Route path="/link-partner" element={<PartnerLink />} />
      <Route path="/app/advanced" element={<Advanced />} />
      <Route path="/app/advanced/assets" element={<Assets />} />
      {/* Swap was removed: Move funds replaces it. */}
      <Route path="/app/advanced/swap" element={<Redirect to="/app/convert" />} />
      <Route path="/app/advanced/walletconnect" element={<WalletConnect />} />

      {/* Rift Arena (the one public room) + Support DM with @amschel. Admin
          (amschel) gets the DM inbox; everyone else has a single support thread. */}
      <Route path="/app/arena" element={<Arena />} />
      <Route path="/app/support" element={<Support />} />
      <Route path="/app/dm/inbox" element={<DmInbox />} />
      <Route path="/app/dm/:id" element={<DmThreadPage />} />

      {/* Hyperliquid — flagged off by default. The account is a trading key held
          on the device, not the Safe, so the route stays dark until the flow has
          been exercised on testnet. */}
      {/* The old trading screen is gone. It named the venue on seven lines
          and talked about gas, and Markets does everything it did, so the
          path that used to open it now just lands on Markets. People have
          this URL: it was the beta unlock link. */}
      {FEATURE_HYPERLIQUID && (
        <Route path="/app/hyperliquid" element={<Navigate to="/app/events" replace />} />
      )}

      {/* Markets — event trading on the same device key. Same build flag as
          the account screen above, and each page also refuses itself at
          runtime when the beta gate is shut, so a shared link to
          /app/events/o123 gets an uninvited account nowhere. */}
      {FEATURE_HYPERLIQUID && (
        <>
          <Route path="/app/events" element={<Events />} />
          <Route path="/app/events/account" element={<EventsAccount />} />
          <Route path="/app/events/:key" element={<EventMarket />} />
        </>
      )}

      </Route>

      {/* Old URLs (bookmarks, PWA shortcuts, notifications) */}
      <Route path="/app/pay" element={<Redirect to="/app/send?method=mobile" />} />
      <Route path="/app/send/address" element={<Redirect to="/app/send?method=wallet" />} />
      <Route path="/app/receive/address" element={<Navigate to="/app/add-funds?tab=address" replace />} />
      <Route path="/app/merchant" element={<Redirect to="/app/payment-links" />} />
      <Route path="/app/markets" element={<Navigate to="/app/events" replace />} />
      <Route path="/app/portfolio" element={<Navigate to="/app/events/account" replace />} />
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
  );
}
