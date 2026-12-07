import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The CSP is defined once in security/csp.mjs and has to reach TWO places:
 * vite's dev server (so this suite runs under it) and vercel.json (so
 * production serves it). Nothing links them at runtime, so this spec is
 * the link: if someone edits one and not the other, production and the
 * tests disagree and the tests are the ones lying.
 */

// Playwright runs with cwd at the project root (next to playwright.config.ts).
const ROOT = process.cwd();

async function policy() {
  const mod = await import(pathToFileURL(path.join(ROOT, "security/csp.mjs")).href);
  return mod.csp({});
}

function vercelHeaders(): Record<string, string> {
  const json = JSON.parse(readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  const all = (json.headers ?? []).find((h: any) => h.source === "/(.*)");
  expect(all, "vercel.json must have a catch-all header block").toBeTruthy();
  const out: Record<string, string> = {};
  for (const h of all.headers) out[h.key] = h.value;
  return out;
}

test.describe("the content security policy", () => {
  test("vercel.json serves exactly what security/csp.mjs defines", async () => {
    const { enforced, reportOnly } = await policy();
    const headers = vercelHeaders();
    expect(headers["Content-Security-Policy"]).toBe(enforced);
    expect(headers["Content-Security-Policy-Report-Only"]).toBe(reportOnly);
  });

  test("the enforced policy blocks the things that would steal a trading key", async () => {
    const { enforced } = await policy();
    // Script injection is the whole threat model for a browser-held
    // secp256k1 key: no inline, no eval, no remote script origins.
    expect(enforced).toContain("script-src 'self'");
    expect(enforced).not.toContain("unsafe-inline");
    expect(enforced).not.toContain("unsafe-eval");
    // base-uri stops a injected <base> redirecting our own relative
    // script URLs to an attacker; object-src kills plugin-based execution.
    expect(enforced).toContain("base-uri 'self'");
    expect(enforced).toContain("object-src 'none'");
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
