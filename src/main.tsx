import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { init } from "@telegram-apps/sdk-react";
import posthog from "posthog-js";
import { BrowserRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GoogleOAuthProvider } from "@react-oauth/google";
import { GOOGLE_CLIENT_ID, POSTHOG_HOST, POSTHOG_KEY } from "./constants.ts";
import AppShell from "./v2/shell/index.tsx";
import { Toaster } from "./components/ui/sonner.tsx";
import { PWAInstallPrompt } from "./components/pwa-install-prompt.tsx";
import { WalletConnectUserProvider } from "./components/walletconnect/WalletConnectUserProvider.tsx";
import MaintenanceMode from "./components/MaintenanceMode.tsx";
import { NotificationProvider } from "./contexts/NotificationContext.tsx";
import { SuspensionProvider } from "./contexts/SuspensionContext.tsx";
import { OnboardingDemoProvider } from "./contexts/OnboardingDemoContext.tsx";
import rift from "./lib/rift.ts";
import { initTheme } from "./v2/lib/theme.ts";
import { installVisualViewport } from "./v2/lib/visual-viewport.ts";
import "./styles/index.scss";
import "./styles/tailwind.css";

initTheme();
installVisualViewport();

try {
  init();
} catch {
  // Running in browser mode - Telegram SDK not available
}

const token = localStorage.getItem("token");
if (token) {
  rift.auth.setBearerToken(token);
}

// Boot cleanup: older bundles wrote the literal string "undefined" into
// localStorage.address when the login response used `evmAddress` but the
// v1 SDK types said `address` (fixed in commit 060f4e22 — this scrubs
// the stale value so the QR / display code sees a clean miss instead of
// rendering "undefined").
const cachedAddress = localStorage.getItem("address");
if (cachedAddress === "undefined" || cachedAddress === "null") {
  localStorage.removeItem("address");
}

if (import.meta.env.MODE === "development") {
  import("eruda").then((erudadev) => {
    const eruda = erudadev.default;
    eruda.init();
  });

  // Auto-clear Pusher Beams cache on dev mode (for testing new instance)
  // Comment this out once instance is stable
  const shouldClearPusherCache = localStorage.getItem("clear_pusher_cache");
  if (shouldClearPusherCache === "true") {
    

    // Clear IndexedDB
    indexedDB.databases().then((databases) => {
      databases.forEach((db) => {
        if (
          db.name &&
          (db.name.includes("pusher") || db.name.includes("beams"))
        ) {
          indexedDB.deleteDatabase(db.name);
          
        }
      });
    });

    // Clear flag
    localStorage.removeItem("clear_pusher_cache");
    
  }
}

posthog.init(POSTHOG_KEY, {
  api_host: POSTHOG_HOST,
  person_profiles: "always",
  capture_pageview: true,
  capture_pageleave: true,
  // The CSP deliberately blocks PostHog's add-on scripts (security/csp.mjs:
  // POSTHOG_ASSETS — replay would run beside the decrypted trading key), so
  // don't request them: every attempt was a blocked load + console violation.
  // Core events still flow — the library is bundled and connect-src allows it.
  disable_external_dependency_loading: true,
  session_recording: {
    maskAllInputs: true,
    maskTextSelector: '[data-mask-text]',
    recordCrossOriginIframes: false,
  },
  loaded: (posthog) => {
    if (import.meta.env.MODE === "development") {
      posthog.debug();
    }
  },
});

const queryclient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      refetchOnMount: "always",
      refetchOnWindowFocus: true,
    },
  },
});

/**
 * Right-click suppression. This used to be `<body oncontextmenu=...>` in
 * index.html, but an inline event handler cannot be allowed by a CSP
 * without 'unsafe-hashes' (hashes do not cover handler attributes), and
 * `script-src 'self'` is what protects the Hyperliquid trading key from
 * script injection -- see security/csp.mjs. Moving it here keeps the
 * policy clean. It binds a tick later than the attribute did, so a
 * right-click in the moment before the bundle runs now opens the menu.
 */
document.addEventListener("contextmenu", (e) => e.preventDefault());

/**
 * Screens are lazy chunks (see v2/shell/page-container). A tab opened before
 * a deploy still holds the old index, whose chunk hashes no longer exist on
 * the server, so its next navigation would fail to import. Vite fires
 * vite:preloadError for exactly that case: reload once to pick up the new
 * index. The timestamp guard stops a reload loop if the chunk is really
 * unreachable (offline, server down) — then the error surfaces as before.
 */
window.addEventListener("vite:preloadError", (event) => {
  const KEY = "rift:chunk-reload-at";
  const last = Number(sessionStorage.getItem(KEY) || 0);
  if (Date.now() - last < 10_000) return;
  sessionStorage.setItem(KEY, String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MaintenanceMode>
      <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
        <QueryClientProvider client={queryclient}>
          <BrowserRouter>
            <SuspensionProvider>
              <NotificationProvider>
                <OnboardingDemoProvider>
                  <WalletConnectUserProvider>
                    <AppShell />
                  </WalletConnectUserProvider>
                </OnboardingDemoProvider>
              </NotificationProvider>
            </SuspensionProvider>
          </BrowserRouter>

          <Toaster />
          <PWAInstallPrompt />
        </QueryClientProvider>
      </GoogleOAuthProvider>
    </MaintenanceMode>
  </StrictMode>
);
