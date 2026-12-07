/**
 * Writes the header set from csp.mjs into BOTH hosting configs.
 *
 * Neither vercel.json nor serve.json can import, so the values have to be
 * copied, and copying by hand is how they drift. tests/csp.spec.ts fails
 * when they do. Run `npm run csp:sync` after editing csp.mjs.
 *
 * serve.json is the one that governs wallet.riftfi.com, which is served
 * by Railway via the Dockerfile (`serve -s dist`). vercel.json governs
 * the Vercel deployments of this repo. Both, every time.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { securityHeaders } from "./csp.mjs";

const HEADERS = securityHeaders();

/** Upsert by key, leaving every other header in the block untouched. */
function apply(block) {
  for (const { key, value } of HEADERS) {
    const row = block.headers.find((h) => h.key === key);
    if (row) row.value = value;
    else block.headers.push({ key, value });
  }
}

function edit(name, matchSource, makeBlock) {
  const file = new URL("../" + name, import.meta.url);
  const json = JSON.parse(readFileSync(file, "utf8"));
  json.headers ??= [];
  let block = json.headers.find((h) => h.source === matchSource);
  if (!block) {
    block = makeBlock();
    // First, so the specific rules that follow (service worker Content-Type,
    // image caching) are applied after it and win any key collision.
    json.headers.unshift(block);
  }
  apply(block);
  // Keep the files' existing 2-space style and trailing newline.
  writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
  console.log(name + " updated from security/csp.mjs");
}

// Vercel matches with a regex-ish source; serve-handler matches with globs.
edit("vercel.json", "/(.*)", () => ({ source: "/(.*)", headers: [] }));
edit("serve.json", "**", () => ({ source: "**", headers: [] }));
