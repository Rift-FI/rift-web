/**
 * Content-Security-Policy, single source of truth.
 *
 * Imported by vite.config.ts (so the dev server and therefore the whole
 * Playwright suite run under the same policy that ships) and mirrored into
 * vercel.json for production. tests/csp.spec.ts fails if the two drift,
 * because a policy that is only right in one of the two places is the
 * failure mode that actually happens.
 *
 * WHY THIS GOT STRICTER
 * The Hyperliquid trading key (src/v2/lib/hyperliquid/trading-key.ts) is a
 * secp256k1 scalar that has to be readable by JavaScript to sign at all --
 * WebCrypto will hold a non-extractable P-256 key but not a secp256k1 one.
 * So for that one feature, script injection equals key theft, and
 * `script-src` is the control that prevents it. Before this file the policy
 * was `frame-ancestors` only, i.e. no XSS protection whatsoever.
 *
 * TWO POLICIES, ON PURPOSE
 * `enforced` carries only directives verified against the real build:
 * `npm run build` emits no inline script (VitePWA's injectRegister writes
 * an external /registerSW.js), so `script-src 'self'` is safe today, and
 * object-src/base-uri/form-action are not used by the app at all.
 *
 * `reportOnly` carries the full lockdown, including `connect-src`. That
 * list is long -- a dozen RPC hosts, KYC, analytics, price feeds -- and
 * getting one entry wrong silently breaks balances or sign-in for real
 * users holding real money. Report-Only collects the violations first.
 * Promote directives into `enforced` once the reports are clean; that
 * promotion is the whole point of the split, not a nicety.
 */

/** Farcaster embeds the wallet; these must stay. */
const FRAME_ANCESTORS = [
  "'self'",
  "https://warpcast.com",
  "https://*.warpcast.com",
  "https://farcaster.xyz",
  "https://*.farcaster.xyz",
];

/** Rift's own services. */
const RIFT = [
  "https://api.riftfi.com",
  "https://sandbox.riftfi.com",
  "https://payment.riftfi.xyz",
  "https://wallet.riftfi.xyz",
  "https://lp.riftfi.com",
  "https://swap.captain.riftfi.xyz",
];

/** Read-only chain RPC. ethers talks to these directly from the page. */
const RPC = [
  "https://mainnet.base.org",
  "https://sepolia.base.org",
  "https://base.drpc.org",
  "https://base-rpc.publicnode.com",
  "https://base.publicnode.com",
  "https://polygon-rpc.com",
  "https://polygon.drpc.org",
  "https://polygon-bor-rpc.publicnode.com",
  "https://rpc-amoy.polygon.technology",
  "https://arb1.arbitrum.io",
  "https://arbitrum.drpc.org",
  "https://arbitrum-one-rpc.publicnode.com",
  "https://sepolia-rollup.arbitrum.io",
  "https://eth.drpc.org",
  "https://ethereum-rpc.publicnode.com",
  "https://ethereum-sepolia-rpc.publicnode.com",
  "https://rpc.flashbots.net",
  "https://forno.celo.org",
  "https://celo.drpc.org",
  "https://alfajores-forno.celo-testnet.org",
];

/** Everything else the page legitimately calls. */
const THIRD_PARTY = [
  "https://api.coingecko.com",
  "https://coin-images.coingecko.com",
  "https://api.smileidentity.com",
  "https://us.i.posthog.com",
  "https://ipapi.co",
  "https://raw.githubusercontent.com",
  "https://cdn.jsdelivr.net",
  "https://stratosphere-network-tendermint-production.up.railway.app",
  "https://super-straight-forward-swap.onrender.com",
  "https://*.pusher.com",
  "https://*.pushnotifications.pusher.com",
  // Hyperliquid: the exchange and info endpoints the trading key signs for.
  "https://api.hyperliquid.xyz",
];

/**
 * Google Identity Services. GoogleOAuthProvider loads
 * https://accounts.google.com/gsi/client as a script tag, so this origin
 * has to be in script-src or sign-in breaks -- found by loading the built
 * app under the enforced policy, not by reading code.
 */
const GOOGLE = ["https://accounts.google.com"];

/**
 * PostHog serves its optional add-ons as separate scripts from this host:
 * posthog-recorder (session replay), surveys, dead-clicks-autocapture,
 * exception-autocapture, web-vitals.
 *
 * DELIBERATELY ABSENT FROM script-src. Session replay reads the DOM, and
 * any script from here executes in the same origin as the decrypted
 * Hyperliquid trading key -- which is the exact thing this policy exists
 * to prevent. Core PostHog still works: the library is bundled and its
 * event traffic is allowed through connect-src, so only replay, surveys
 * and autocapture stop loading.
 *
 * To trade that back for session replay, spread POSTHOG_ASSETS into
 * script-src. That is the whole change, and it is a real decision rather
 * than a config detail.
 */
const POSTHOG_ASSETS = ["https://us-assets.i.posthog.com"];

/**
 * Smile ID KYC. The bundled <smart-camera-web> (@smileid/web-components)
 * loads MediaPipe face detection at capture time from Smile's model host:
 * a script (vision_wasm_internal.js, injected as a <script> tag and also
 * importScripts'd in a blob: worker), WebAssembly, and the model file.
 * Without this host in script-src, 'wasm-unsafe-eval' and blob: workers the
 * selfie step never loads -- which is what happened from 2026-12-07, when
 * the enforced policy first reached wallet.riftfi.com, until this change:
 * no KYC reached SmileID after Dec 6. Found by loading the real script
 * under the real policy in Chromium, not by reading code.
 *
 * Accepted trade: this is ONE host, Smile's own model CDN, not a general
 * CDN. 'wasm-unsafe-eval' only allows compiling WebAssembly; it does not
 * re-enable eval()/Function for JavaScript ('unsafe-eval' stays out).
 */
const SMILE_MODELS = ["https://web-models.smileidentity.com"];

const IMG = [
  "'self'",
  "data:",
  "blob:",
  "https://coin-images.coingecko.com",
  "https://raw.githubusercontent.com",
];

function join(directives) {
  return Object.entries(directives)
    .map(([k, v]) => (v.length ? `${k} ${v.join(" ")}` : k))
    .join("; ");
}

/**
 * @param {{ dev?: boolean }} [opts]
 * @returns {{ enforced: string, reportOnly: string }}
 */
export function csp(opts = {}) {
  const dev = opts.dev === true;

  const enforced = {
    // Verified against dist/index.html: no inline <script> bodies.
    "script-src": ["'self'", ...GOOGLE, ...SMILE_MODELS, "'wasm-unsafe-eval'"],
    // Without it workers fall back to script-src, which has no blob:.
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": FRAME_ANCESTORS,
  };
  // Would rewrite http://localhost subresources to https in dev and break
  // the vite client, so production only.
  if (!dev) enforced["upgrade-insecure-requests"] = [];

  // unpkg: the camera's dotLottie player falls back there for its .wasm.
  const connect = ["'self'", ...RIFT, ...RPC, ...THIRD_PARTY, ...GOOGLE, ...POSTHOG_ASSETS, ...SMILE_MODELS, "https://unpkg.com"];
  // Vite HMR, and the dev server's own origin on http.
  if (dev) connect.push("ws:", "wss:", "http://localhost:5173", "http://127.0.0.1:5173");

  const reportOnly = {
    "default-src": ["'self'"],
    "script-src": ["'self'", ...GOOGLE, ...SMILE_MODELS, "'wasm-unsafe-eval'"],
    // React sets style attributes and Tailwind injects a <style>; there is
    // no nonce path for either here. Style injection cannot read the
    // trading key, so this is the one relaxation worth making.
    "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    "style-src-attr": ["'unsafe-inline'"],
    "font-src": ["'self'", "data:", "https://fonts.gstatic.com"],
    "img-src": IMG,
    "connect-src": connect,
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "media-src": ["'self'", "blob:", "data:"],
    "frame-src": ["'self'", ...GOOGLE],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": FRAME_ANCESTORS,
  };

  if (dev) {
    // DEV ONLY, and it is a real hole in what the dev server can prove.
    // @vitejs/plugin-react-swc injects an inline React Refresh preamble into
    // index.html during dev, so `script-src 'self'` blocks the app from
    // booting here. Production does NOT have it: `npm run build` emits only
    // external scripts (/assets/index-*.js and /registerSW.js).
    //
    // 'unsafe-eval' is here for a second dev-only reason: vite's dependency
    // optimizer pre-bundles CommonJS packages through a `createCommonjsModule`
    // shim, and regenerator-runtime (pulled in by @pusher/push-notifications-web)
    // ends its module body with
    //     try { regeneratorRuntime = runtime } catch { Function("r", ...)(runtime) }
    // In an ES module that assignment is a ReferenceError, so the catch runs,
    // `Function` throws under CSP, and the whole import chain dies -- a blank
    // page and an app that will not boot. Rollup's interop does not take that
    // branch, which is why the SHIPPED policy has no 'unsafe-eval' and the
    // deployed wallet boots clean; this is a dev server artefact only.
    //
    // So the dev server cannot validate script-src, and pretending otherwise
    // by shipping a weaker prod policy would be worse. What guarantees the
    // prod value instead is a test on the built artifact -- see
    // "the production build has no inline script" in tests/csp.spec.ts, and
    // "the enforced policy blocks the things that would steal a trading key",
    // which reads the production config and fails if 'unsafe-eval' ever
    // leaks out of this branch. Everything else in the policy IS exercised here.
    const devScript = ["'self'", "'unsafe-inline'", "'unsafe-eval'", ...GOOGLE, ...SMILE_MODELS];
    enforced["script-src"] = devScript;
    reportOnly["script-src"] = devScript;
  }

  return { enforced: join(enforced), reportOnly: join(reportOnly) };
}

/**
 * The whole security header set, so every place that serves this app
 * agrees. There is more than one.
 *
 * wallet.riftfi.com and wallet.riftfi.xyz are served by RAILWAY, from the
 * Dockerfile in this repo: `serve -s dist`, configured by serve.json. So
 * vercel.json alone is not enough, and for a long time it was the only
 * place these headers existed, which meant the live wallet sent no
 * security headers at all. Checked by curl against the live host, not
 * inferred from the config in the repo.
 *
 * HSTS deliberately omits includeSubDomains. A response from
 * wallet.riftfi.com carrying it would pin EVERY riftfi.com subdomain to
 * https for two years in every browser that saw it, which reaches well
 * past this app and is not reversible on a useful timescale. The single
 * host is pinned; widening it is a separate, deliberate decision.
 *
 * @returns {{ key: string, value: string }[]}
 */
export function securityHeaders() {
  const { enforced, reportOnly } = csp({});
  return [
    { key: "Content-Security-Policy", value: enforced },
    { key: "Content-Security-Policy-Report-Only", value: reportOnly },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // camera=(self) is load bearing: Smile ID KYC captures in page.
    {
      key: "Permissions-Policy",
      value: "camera=(self), microphone=(), geolocation=(), payment=(), browsing-topics=()",
    },
    { key: "Strict-Transport-Security", value: "max-age=63072000" },
  ];
}
