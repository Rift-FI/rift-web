import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router";
import { SheetOriginContext } from "@/v2/ui/sheet-modal";
import { usePWAShortcuts } from "@/hooks/use-pwa-shortcuts";
import Splash from "@/v2/pages/splash";
import { LP_ORIGIN, isLpHost, isProdWalletHost } from "@/v2/lib/lpHost";
import { FEATURE_HYPERLIQUID } from "@/v2/lib/hyperliquid/flag";

/*
 * Route-level code splitting. Every screen except the splash (which only
 * decides where to go) is its own chunk, so first paint downloads the
 * screen being opened and not the whole app: the QR scanner (@zxing),
 * both chart libraries, ethers and the Hyperliquid stack used to ship in
 * the entry chunk to every visitor. A stale chunk after a deploy is
 * handled by the vite:preloadError reload in main.tsx.
 */
const ConsoleShell = lazy(() => import("../console-shell"));
const Onboarding = lazy(() => import("@/features/onboarding"));
const Home = lazy(() => import("@/v2/pages/home"));
const Payments = lazy(() => import("@/v2/pages/payments"));
const Send = lazy(() => import("@/v2/pages/send"));
const AddFunds = lazy(() => import("@/v2/pages/add-funds"));
const PaymentLinks = lazy(() => import("@/v2/pages/payment-links"));
const PayHandle = lazy(() => import("@/v2/pages/pay-handle"));
const Settings = lazy(() => import("@/v2/pages/profile"));
const Passkeys = lazy(() => import("@/v2/pages/profile/passkeys"));
const WalletRecoverySettings = lazy(() => import("@/v2/pages/recovery"));
const RecoverWallet = lazy(() => import("@/v2/pages/recovery/start"));
const StopRecovery = lazy(() => import("@/v2/pages/recovery/stop"));
const Approvals = lazy(() => import("@/v2/pages/approvals"));
const ApprovePage = lazy(() => import("@/v2/pages/approvals/approve"));
const PartnerLink = lazy(() => import("@/v2/pages/partner-link"));
const Convert = lazy(() => import("@/v2/pages/bridge"));
const Advanced = lazy(() => import("@/v2/pages/advanced"));
const Assets = lazy(() => import("@/v2/pages/assets"));
const WalletConnect = lazy(() => import("@/v2/pages/walletconnect"));
const Withdraw = lazy(() => import("@/features/withdraw"));
const SuspendedPage = lazy(() => import("@/v2/pages/suspended"));
const ResetPassword = lazy(() => import("@/features/recovery/reset-password"));
const RecoverAccount = lazy(() => import("@/features/recovery/recover-account"));
const Devices = lazy(() => import("@/v2/pages/devices"));
const CancelDevice = lazy(() => import("@/v2/pages/devices/cancel"));
const KycPage = lazy(() => import("@/v2/pages/kyc/kyc-page"));
const LpPage = lazy(() => import("@/v2/pages/lp"));
const LpTermsPage = lazy(() => import("@/v2/pages/lp/terms"));
const Events = lazy(() => import("@/v2/pages/events"));
const EventMarket = lazy(() => import("@/v2/pages/events/market"));
const EventsAccount = lazy(() => import("@/v2/pages/events/account"));
const Invite = lazy(() => import("@/v2/pages/invite"));
const Arena = lazy(() => import("@/v2/pages/arena"));
const Support = lazy(() => import("@/v2/pages/support"));
const DmInbox = lazy(() => import("@/v2/pages/dm/inbox"));
const DmThreadPage = lazy(() => import("@/v2/pages/dm/thread"));

/*
 * Start the likely next chunk while React is still mounting, instead of
 * after the splash has rendered and navigated: a signed-in visitor lands on
 * the console + Home, everyone else on /auth. Only a prefetch; the routes
 * below decide what actually renders, exactly as before.
 */
if (typeof window !== "undefined" && window.location.pathname === "/") {
  if (localStorage.getItem("token")) {
    void import("../console-shell");
    void import("@/v2/pages/home");
  } else {
    void import("@/features/onboarding");
  }
}

/** Blank canvas while a route chunk loads: same background, no spinner flash. */
function RouteFallback() {
  return <div className="h-full w-full bg-canvas" aria-busy="true" />;
}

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
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<LpPage />} />
        <Route path="/terms" element={<LpTermsPage />} />
        <Route path="/auth" element={<Onboarding />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

/** Home quick actions that open as a bottom sheet over Home (mobile parity). */
const SHEET_PATHS = ["/app/send", "/app/add-funds", "/app/withdraw", "/app/advanced"];
const isSheetPath = (p: string) => SHEET_PATHS.includes(p.replace(/\/$/, ""));

/**
 * /app and its sheet routes. Home stays mounted underneath (inert and hidden
 * from assistive tech while a sheet is up) and the flow renders in the
 * <Outlet/> as a SheetModal: the web version of mobile's transparent modals.
 * A direct link to /app/send?method=… still works: Home renders behind it.
 */
function HomeWithSheets() {
  const { pathname } = useLocation();
  const sheetOpen = isSheetPath(pathname);
  const homeRef = useRef<HTMLDivElement>(null);
  // Opened from Home in this session? Then closing is history back; a
  // direct link closes onto /app instead (there is nothing behind it).
  const prev = useRef<string | null>(null);
  const [fromHome, setFromHome] = useState(false);
  useEffect(() => {
    const was = prev.current;
    prev.current = pathname;
    if (!isSheetPath(pathname)) setFromHome(false);
    else if (was !== null && !isSheetPath(was)) setFromHome(true);
  }, [pathname]);

  useEffect(() => {
    const el = homeRef.current;
    if (!el) return;
    if (sheetOpen) el.setAttribute("inert", "");
    else el.removeAttribute("inert");
  }, [sheetOpen]);

  return (
    <>
      <div ref={homeRef} aria-hidden={sheetOpen || undefined}>
        <Home />
      </div>
      <SheetOriginContext.Provider value={{ fromHome }}>
        {/* Own boundary: Home stays put while a sheet's chunk loads. */}
        <Suspense fallback={null}>
          <Outlet />
        </Suspense>
      </SheetOriginContext.Provider>
    </>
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
    <Suspense fallback={<RouteFallback />}>
    <Routes>
      <Route path="/" index element={<Splash />} />
      <Route path="/auth" element={<Onboarding />} />
      {/* Smart invite link. Two-segment path, so it never collides with the
          single-segment /:atHandle pay page below. */}
      <Route path="/r/:code" element={<Invite />} />
      <Route path="/suspended" element={<SuspendedPage />} />
      <Route path="/approve/:id" element={<ApprovePage />} />
      <Route path="/devices/cancel" element={<CancelDevice />} />
      <Route path="/recovery/stop" element={<StopRecovery />} />
      <Route path="/kyc" element={<KycPage />} />
      {/* Yield (LP pool) lives on lp.riftfi.com; here only for dev/previews */}
      <Route path="/lp" element={isProdWalletHost() ? <ToYield /> : <LpPage />} />
      <Route path="/lp/terms" element={isProdWalletHost() ? <ToYield terms /> : <LpTermsPage />} />
      <Route path="/app/yield" element={<ToYield />} />

      {/* Console — one persistent shell for every signed-in screen */}
      <Route
        element={
          <ConsoleShell>
            {/* Inner boundary: switching screens keeps the shell (nav,
                sidebar, gates) on screen while the next page's chunk loads. */}
            <Suspense fallback={<RouteFallback />}>
              <Outlet />
            </Suspense>
          </ConsoleShell>
        }
      >
      {/* Home + the four quick actions, which open as sheets over it. */}
      <Route path="/app" element={<HomeWithSheets />}>
        <Route index element={null} />
        <Route path="send" element={<Send />} />
        <Route path="withdraw" element={<Withdraw />} />
        <Route path="add-funds" element={<AddFunds />} />
        <Route path="advanced" element={<Advanced />} />
      </Route>
      <Route path="/app/payments" element={<Payments />} />
      <Route path="/app/convert" element={<Convert />} />
      <Route path="/app/request" element={<RequestRedirect />} />
      <Route path="/app/receive" element={<Navigate to="/app/add-funds?tab=address" replace />} />
      <Route path="/app/payment-links" element={<PaymentLinks />} />
      <Route path="/app/approvals" element={<Approvals />} />
      <Route path="/app/settings" element={<Settings />} />
      <Route path="/app/settings/security/passkeys" element={<Passkeys />} />
      <Route path="/app/settings/security/recovery" element={<WalletRecoverySettings />} />
      <Route path="/app/recovery" element={<RecoverWallet />} />
      <Route path="/app/settings/devices" element={<Devices />} />
      {/* Partner dashboard device-link approval. Inside the shell so the
          signed-in nav stays visible; the QR still deep-links to /link-partner. */}
      <Route path="/link-partner" element={<PartnerLink />} />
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
    </Suspense>
  );
}
