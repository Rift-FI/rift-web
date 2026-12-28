import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The CSP is defined once in security/csp.mjs and has to reach THREE
 * places: vite's dev server (so this suite runs under it), serve.json (so
 * wallet.riftfi.com serves it, since that host is Railway running
 * `serve -s dist` from the Dockerfile) and vercel.json (so the Vercel
 * deployments of this repo serve it).
 *
 * serve.json is the one that matters most and was the one originally
 * missed: every security header lived in vercel.json only, so the live
 * wallet sent none of them. Verified by curl against the live host, which
 * is the only way to catch it, so this spec now pins both files.
 *
 * Nothing links them at runtime, so this spec is the link: if someone
 * edits one and not the others, production and the tests disagree and the
 * tests are the ones lying.
 */

// Playwright runs with cwd at the project root (next to playwright.config.ts).
const ROOT = process.cwd();

async function source() {
  return import(pathToFileURL(path.join(ROOT, "security/csp.mjs")).href);
}

async function policy() {
  return (await source()).csp({});
}

/** Headers from a config file's catch-all block, whatever that file calls it. */
function blockHeaders(file: string, matchSource: string): Record<string, string> {
  const json = JSON.parse(readFileSync(path.join(ROOT, file), "utf8"));
  const all = (json.headers ?? []).find((h: any) => h.source === matchSource);
  expect(all, file + " must have a catch-all header block (" + matchSource + ")").toBeTruthy();
  const out: Record<string, string> = {};
  for (const h of all.headers) out[h.key] = h.value;
  return out;
}

const vercelHeaders = () => blockHeaders("vercel.json", "/(.*)");
const serveHeaders = () => blockHeaders("serve.json", "**");

test.describe("the content security policy", () => {
  test("both hosting configs serve exactly what security/csp.mjs defines", async () => {
    const { enforced, reportOnly } = await policy();
    const expected = (await source()).securityHeaders() as { key: string; value: string }[];

    for (const [name, headers] of [
      ["serve.json", serveHeaders()],
      ["vercel.json", vercelHeaders()],
    ] as const) {
      expect(headers["Content-Security-Policy"], name).toBe(enforced);
      expect(headers["Content-Security-Policy-Report-Only"], name).toBe(reportOnly);
      // Not just the CSP: the whole set, or the two hosts diverge quietly.
      for (const { key, value } of expected) {
        expect(headers[key], name + " / " + key).toBe(value);
      }
    }
  });

  test("serve.json keeps the service worker rules that the global block must not shadow", () => {
    const json = JSON.parse(readFileSync(path.join(ROOT, "serve.json"), "utf8"));
    const sources = (json.headers ?? []).map((h: any) => h.source);
    // serve-handler applies every matching source rather than the first, so
    // these coexist with "**" -- verified by curl against `serve -s dist`.
    expect(sources).toContain("sw.js");
    expect(sources[0], "the global block goes first so specific rules win").toBe("**");
  });

  test("HSTS does not reach beyond this host", async () => {
    const expected = (await source()).securityHeaders() as { key: string; value: string }[];
    const hsts = expected.find((h) => h.key === "Strict-Transport-Security");
    expect(hsts).toBeTruthy();
    // includeSubDomains from this response would pin every riftfi.com
    // subdomain for two years in every browser that saw it. Widening it is
    // a deliberate decision, not a default.
    expect(hsts!.value).not.toContain("includeSubDomains");
  });

  test("the enforced policy blocks the things that would steal a trading key", async () => {
    const { enforced } = await policy();
    // Script injection is the whole threat model for a browser-held
    // secp256k1 key: no inline, no eval, no remote script origins.
    expect(enforced).toContain("script-src 'self'");
    expect(enforced).not.toContain("unsafe-inline");
    // The exact token: 'wasm-unsafe-eval' (WebAssembly only, for the KYC
    // camera) is a different, narrower permission and is allowed.
    expect(enforced).not.toMatch(/(^|\s)'unsafe-eval'/);
    // base-uri stops a injected <base> redirecting our own relative
    // script URLs to an attacker; object-src kills plugin-based execution.
    expect(enforced).toContain("base-uri 'self'");
    expect(enforced).toContain("object-src 'none'");
  });

  test("Smile ID's KYC camera can load its face models, and only from Smile's model host", async () => {
    const { enforced } = await policy();
    const script = enforced.split(";").map((d) => d.trim()).find((d) => d.startsWith("script-src "))!;
    // Blocked here from 2026-12-07: no KYC reached SmileID until this was allowed.
    expect(script.split(" ")).toEqual(["script-src", "'self'", "https://accounts.google.com", "https://web-models.smileidentity.com", "'wasm-unsafe-eval'"]);
    expect(enforced).toContain("worker-src 'self' blob:");
  });

  test("Farcaster can still embed the wallet", async () => {
    const { enforced } = await policy();
    // Removing these silently breaks the Farcaster mini app, which has no
    // test of its own here.
    expect(enforced).toContain("frame-ancestors");
    expect(enforced).toContain("https://farcaster.xyz");
    expect(enforced).toContain("https://*.warpcast.com");
  });

  test("the production build has no inline script, which is what makes script-src 'self' safe", async () => {
    // This is the load-bearing test for the strictest directive. The dev
    // server cannot check it (vite injects a React Refresh preamble inline),
    // so the guarantee has to come from the real artifact.
    let html: string;
    try {
      html = readFileSync(path.join(ROOT, "dist/index.html"), "utf8");
    } catch {
      test.skip(true, "run `npm run build` first — this checks dist/index.html");
      return;
    }
    const inline = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)]
      .filter(([, attrs, body]) => !/\ssrc=/.test(attrs) && body.trim().length > 0)
      .map(([, , body]) => body.trim().slice(0, 120));
    expect(inline, "an inline <script> in the build would be blocked in production").toEqual([]);
    // Inline handler attributes are not covered by hashes either, so they
    // must be absent too. <body oncontextmenu> used to be here.
    expect(html).not.toMatch(/<[a-z][^>]*\son[a-z]+=/i);
  });

  test("the dev server sends the policy, so this suite runs under it", async ({ page }) => {
    const response = await page.goto("/");
    expect(response, "no response for /").toBeTruthy();
    const sent = (await response!.allHeaders())["content-security-policy"];
    expect(sent, "dev server sent no CSP — vite.config.ts server.headers").toBeTruthy();
    // script-src is deliberately looser in dev (see security/csp.mjs); every
    // other directive is identical to production and is exercised here.
    for (const directive of ["object-src 'none'", "base-uri 'self'", "form-action 'self'"]) {
      expect(sent).toContain(directive);
    }
    expect(sent).toContain("frame-ancestors");
  });

  test("no CSP violations on the landing page", async ({ page }) => {
    const violations: string[] = [];
    page.on("console", (m) => {
      const t = m.text();
      if (/Content Security Policy|Refused to (load|execute|connect)/i.test(t)) violations.push(t);
    });
    await page.goto("/");
    await page.waitForLoadState("load");
    expect(violations, "enforced CSP broke the page").toEqual([]);
  });
});
