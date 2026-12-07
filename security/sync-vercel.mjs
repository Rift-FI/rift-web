/**
 * Writes the policy from csp.mjs into vercel.json.
 *
 * vercel.json is static JSON and cannot import, so the value has to be
 * copied. Doing that by hand is how the two drift, which tests/csp.spec.ts
 * then fails on. Run `npm run csp:sync` after editing csp.mjs.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { csp } from "./csp.mjs";

const FILE = new URL("../vercel.json", import.meta.url);
const { enforced, reportOnly } = csp({});

const raw = readFileSync(FILE, "utf8");
const json = JSON.parse(raw);
const block = (json.headers ?? []).find((h) => h.source === "/(.*)");
if (!block) throw new Error("vercel.json has no catch-all header block");

const set = (key, value) => {
  const row = block.headers.find((h) => h.key === key);
  if (row) row.value = value;
  else block.headers.push({ key, value });
};
set("Content-Security-Policy", enforced);
set("Content-Security-Policy-Report-Only", reportOnly);

// Keep the file's existing 2-space style and trailing newline.
writeFileSync(FILE, JSON.stringify(json, null, 2) + "\n");
console.log("vercel.json updated from security/csp.mjs");
