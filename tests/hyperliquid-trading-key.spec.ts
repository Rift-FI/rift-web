import { test, expect, type Page } from "@playwright/test";
import { HDNodeWallet, Wallet, getBytes, verifyTypedData } from "ethers";

/**
 * The Hyperliquid trading key (src/v2/lib/hyperliquid/trading-key.ts).
 *
 * Runs in the page so the crypto is real: real WebCrypto AES-GCM, real
 * HKDF, real IndexedDB. Only the passkey is faked, because WebAuthn PRF
 * cannot be virtualised reliably across Chromium versions -- and faking
 * it is the point anyway: these tests are about OUR sealing, not about
 * the browser's PRF implementation.
 *
 * The fake authenticator is a deterministic HMAC-ish stand-in:
 *   prf.results.first = SHA-256(passkeySecret || prfInput)
 * which gives the two properties the real thing has and that the code
 * depends on: the same passkey and salt always derive the same key, and a
 * different passkey derives a different one.
 *
 * What matters most here is the negative space -- that the scalar is
 * never written anywhere readable, and that a wrong passkey fails instead
 * of silently producing a different key.
 */

const MODULE = "/src/v2/lib/hyperliquid/trading-key.ts";
const OWNER = "0x5c7E2a9b1D3f4E6a8B0c2D4e6F8a0B2c4D6e8F0a"; // a Safe address

/** Install the fake authenticator before any app code runs. */
async function installFakePasskey(page: Page) {
  await page.addInitScript(() => {
    (window as any).__passkey = { id: "cred-A", secret: "secret-A" };
    (window as any).__noPrf = false;

    // Our module asks this first; an inconclusive answer makes it run the
    // real ceremony, which is the path we want to exercise.
    (window as any).PublicKeyCredential = (window as any).PublicKeyCredential || function () {};
    (window as any).PublicKeyCredential.getClientCapabilities = async () => ({});

    Object.defineProperty(navigator, "credentials", {
      configurable: true,
      value: {
        get: async (opts: any) => {
          const pk = (window as any).__passkey;
          const input = new Uint8Array(opts.publicKey.extensions.prf.eval.first);
          const seed = new TextEncoder().encode(pk.secret);
          const buf = new Uint8Array(seed.length + input.length);
          buf.set(seed, 0);
          buf.set(input, seed.length);
          const digest = await crypto.subtle.digest("SHA-256", buf);
          const rawId = new TextEncoder().encode(pk.id);
          return {
            rawId: rawId.buffer.slice(rawId.byteOffset, rawId.byteOffset + rawId.byteLength),
            response: {},
            getClientExtensionResults: () =>
              (window as any).__noPrf ? {} : { prf: { results: { first: digest } } },
          };
        },
      },
    });
  });
}

test.beforeEach(async ({ page }) => {
  await installFakePasskey(page);
  await page.goto("/");
  // First import pulls ethers through vite's dep optimizer.
  test.slow();
});

test.describe("the Hyperliquid trading key", () => {
  test("creating one yields a usable address and stores only ciphertext", async ({ page }) => {
    const out = await page.evaluate(async ({ mod, owner }) => {
      const m = await import(/* @vite-ignore */ mod);
      const record = await m.createTradingKey({ owner, rpId: "riftfi.com" });

      // Read the raw stored row back out of IndexedDB ourselves, so we are
      // asserting on what is actually on disk and not on what the module
      // claims it wrote.
      const db: IDBDatabase = await new Promise((res, rej) => {
        const r = indexedDB.open("rift-hyperliquid", 1);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const row: any = await new Promise((res, rej) => {
        const r = db.transaction("trading-keys", "readonly").objectStore("trading-keys").get(owner.toLowerCase());
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      db.close();

      const hex = (u: Uint8Array) => [...u].map((b) => b.toString(16).padStart(2, "0")).join("");
      return {
        address: record.address,
        storedKeys: Object.keys(row).sort(),
        ctLen: row.ct.byteLength,
        ivLen: row.iv.byteLength,
        ctHex: hex(new Uint8Array(row.ct)),
        phraseLen: (await m.revealMnemonic({ owner, rpId: "riftfi.com" })).length,
        localStorage: JSON.stringify(window.localStorage),
        sessionStorage: JSON.stringify(window.sessionStorage),
      };
    }, { mod: MODULE, owner: OWNER });

    expect(out.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    // v2 seals the PHRASE, so the ciphertext is the phrase plus a 16-byte
    // AES-GCM tag. Pinned exactly, so sealing anything else fails here.
    expect(out.ctLen).toBe(out.phraseLen + 16);
    expect(out.ivLen).toBe(12);
    // No plaintext field smuggled alongside the ciphertext.
    expect(out.storedKeys).toEqual(
      ["address", "createdAt", "credIdB64", "ct", "hkdfSalt", "iv", "owner", "prfSeed", "v"],
    );
    // And nothing anywhere a script can read without the passkey.
    expect(out.localStorage).not.toContain(out.ctHex);
    expect(out.sessionStorage).not.toContain(out.ctHex);
    expect(out.localStorage.toLowerCase()).not.toContain(out.address.toLowerCase().slice(2));
  });

  test("the same passkey unlocks it to the same address", async ({ page }) => {
    const out = await page.evaluate(async ({ mod, owner }) => {
      const m = await import(/* @vite-ignore */ mod);
      const created = await m.createTradingKey({ owner, rpId: "riftfi.com" });
      m.lock();
      const lockedBefore = m.unlockedAddress();
      const unlocked = await m.unlock({ owner, rpId: "riftfi.com" });
      return { created: created.address, unlocked, lockedBefore, after: m.unlockedAddress() };
    }, { mod: MODULE, owner: OWNER });

    expect(out.lockedBefore).toBeNull();
    expect(out.unlocked).toBe(out.created);
    expect(out.after).toBe(out.created);
  });

  test("a different passkey cannot unlock it, and does not silently make a new key", async ({ page }) => {
    const out = await page.evaluate(async ({ mod, owner }) => {
      const m = await import(/* @vite-ignore */ mod);
      const created = await m.createTradingKey({ owner, rpId: "riftfi.com" });
      m.lock();
      // Same salt, different authenticator secret -> different PRF output.
      (window as any).__passkey = { id: "cred-B", secret: "secret-B" };
      let error = "";
      try {
        await m.unlock({ owner, rpId: "riftfi.com" });
      } catch (e: any) {
        error = String(e?.message ?? e);
      }
      return { created: created.address, error, unlocked: m.unlockedAddress() };
    }, { mod: MODULE, owner: OWNER });

    expect(out.error).toContain("cannot unlock");
    // The dangerous failure would be deriving a DIFFERENT key and letting
    // the user fund an address they can never sign for again.
    expect(out.unlocked).toBeNull();
  });

  test("lock() wipes the session", async ({ page }) => {
    const out = await page.evaluate(async ({ mod, owner }) => {
      const m = await import(/* @vite-ignore */ mod);
      await m.createTradingKey({ owner, rpId: "riftfi.com" });
      await m.unlock({ owner, rpId: "riftfi.com" });
      const before = m.unlockedAddress();
      m.lock();
      return { before, after: m.unlockedAddress() };
    }, { mod: MODULE, owner: OWNER });

    expect(out.before).toMatch(/^0x/);
    expect(out.after).toBeNull();
  });

  test("a record moved to another Safe will not open", async ({ page }) => {
    const out = await page.evaluate(async ({ mod, owner }) => {
      const m = await import(/* @vite-ignore */ mod);
      const record = await m.createTradingKey({ owner, rpId: "riftfi.com" });
      m.lock();
      // Re-file the same ciphertext under a different owner, as a stolen
      // database row would be. The owner is authenticated as AES-GCM
      // additional data, so this must fail rather than decrypt.
      const other = "0x1111111111111111111111111111111111111111";
      await m.putSealed({ ...record, owner: other });
      let error = "";
      try {
        await m.unlock({ owner: other, rpId: "riftfi.com" });
      } catch (e: any) {
        error = String(e?.message ?? e);
      }
      return { error };
    }, { mod: MODULE, owner: OWNER });

    expect(out.error).toMatch(/cannot unlock|corrupt/);
  });

  test("no PRF support fails closed instead of downgrading", async ({ page }) => {
    const out = await page.evaluate(async ({ mod, owner }) => {
      const m = await import(/* @vite-ignore */ mod);
      (window as any).__noPrf = true;
      let error = "";
      try {
        await m.createTradingKey({ owner, rpId: "riftfi.com" });
      } catch (e: any) {
        error = String(e?.message ?? e);
      }
      const stored = await m.loadSealed(owner);
      return { error, stored };
    }, { mod: MODULE, owner: OWNER });

    expect(out.error).toContain("PRF_UNSUPPORTED");
    // Critically: it must not have created an unprotected key anyway.
    expect(out.stored).toBeNull();
  });

  test("the sealed record survives an export/import round trip", async ({ page }) => {
    const out = await page.evaluate(async ({ mod, owner }) => {
      const m = await import(/* @vite-ignore */ mod);
      const record = await m.createTradingKey({ owner, rpId: "riftfi.com" });
      const json = m.exportSealed(record);
      const back = m.importSealed(json);
      await m.deleteTradingKey(owner);
      await m.putSealed(back);
      const address = await m.unlock({ owner, rpId: "riftfi.com" });
      const phrase = await m.revealMnemonic({ owner, rpId: "riftfi.com" });
      return {
        original: record.address,
        address,
        // A single short BIP-39 word turning up inside base64 is chance,
        // not a leak. What would be a leak is the phrase, or any run of
        // consecutive words from it, surviving into the blob.
        leaksPhrase: json.includes(phrase),
        leaksRun: phrase
          .split(" ")
          .slice(0, -1)
          .some((w: string, i: number) => json.includes(w + " " + phrase.split(" ")[i + 1])),
      };
    }, { mod: MODULE, owner: OWNER });

    expect(out.address).toBe(out.original);
    // The backup blob is ciphertext; the phrase must not survive in it.
    expect(out.leaksPhrase).toBe(false);
    expect(out.leaksRun).toBe(false);
  });

  test("it signs EIP-712 that recovers to the trading address, which is what Hyperliquid checks", async ({ page }) => {
    // Shaped like a real Hyperliquid user-signed action. Signed in the page
    // by the sealed key; recovered here in node, so the assertion does not
    // depend on the same code that produced it.
    const domain = {
      name: "HyperliquidSignTransaction",
      version: "1",
      chainId: 42161,
      verifyingContract: "0x0000000000000000000000000000000000000000",
    };
    const types = {
      "HyperliquidTransaction:UsdSend": [
        { name: "hyperliquidChain", type: "string" },
        { name: "destination", type: "string" },
        { name: "amount", type: "string" },
        { name: "time", type: "uint64" },
      ],
    };
    const value = {
      hyperliquidChain: "Mainnet",
      destination: "0x2222222222222222222222222222222222222222",
      amount: "25",
      time: 1765000000000,
    };

    const out = await page.evaluate(
      async ({ mod, owner, domain, types, value }) => {
        const m = await import(/* @vite-ignore */ mod);
        const record = await m.createTradingKey({ owner, rpId: "riftfi.com" });
        const signature = await m.withTradingKey({ owner, rpId: "riftfi.com" }, (w: any) =>
          w.signTypedData(domain, types, value),
        );
        return { address: record.address, signature };
      },
      { mod: MODULE, owner: OWNER, domain, types, value },
    );

    // 65 bytes, i.e. exactly the {r,s,v} Hyperliquid recovers a signer from.
    expect(out.signature).toMatch(/^0x[0-9a-f]{130}$/);
    expect(verifyTypedData(domain, types, value, out.signature).toLowerCase()).toBe(
      out.address.toLowerCase(),
    );
  });
});

/**
 * The recovery phrase.
 *
 * This is the only thing standing between a user and permanent loss, so
 * the tests are about the two directions that matter: the words we show
 * really do rebuild this account, and typing them on a fresh device
 * really does get it back. Plus the negative space, as above: the phrase
 * must never be readable without the passkey that sealed it.
 */
test.describe("the recovery phrase", () => {
  test("a new account seals a phrase, not a key, and the words rebuild its address", async ({ page }) => {
    const out = await page.evaluate(async ({ mod, owner }) => {
      const m = await import(/* @vite-ignore */ mod);
      const record = await m.createTradingKey({ owner, rpId: "riftfi.com" });
      const phrase = await m.revealMnemonic({ owner, rpId: "riftfi.com" });

      return {
        v: record.v,
        hasMnemonic: m.hasMnemonic(record),
        phrase,
        address: record.address,
        valid: m.isValidMnemonic(phrase),
        // The ciphertext must be phrase-shaped, not 32 bytes + 16 tag.
        ctLen: record.ct.length,
      };
    }, { mod: MODULE, owner: OWNER });

    // Derived HERE, in Node, with a stock ethers rather than our module,
    // so the check is independent of the code under test.
    const independent = HDNodeWallet.fromPhrase(out.phrase, undefined, "m/44'/60'/0'/0/0").address;

    expect(out.v).toBe(2);
    expect(out.hasMnemonic).toBe(true);
    expect(out.phrase.split(" ")).toHaveLength(12);
    expect(out.valid).toBe(true);
    expect(independent.toLowerCase()).toBe(out.address.toLowerCase());
    expect(out.ctLen).toBeGreaterThan(48); // a sealed scalar would be exactly 48
  });

  test("the words restore the same account on a device that never had it", async ({ page }) => {
    const phrase = await page.evaluate(async ({ mod, owner }) => {
      const m = await import(/* @vite-ignore */ mod);
      await m.createTradingKey({ owner, rpId: "riftfi.com" });
      return m.revealMnemonic({ owner, rpId: "riftfi.com" });
    }, { mod: MODULE, owner: OWNER });

    // A different device: different passkey, and nothing in storage.
    const out = await page.evaluate(async ({ mod, owner, phrase }) => {
      const m = await import(/* @vite-ignore */ mod);
      const before = await m.loadSealed(owner);
      const beforeAddr = before.address;
      await m.deleteTradingKey(owner);
      (window as any).__passkey = { id: "cred-NEW", secret: "secret-NEW" };

      const restored = await m.importTradingKey({ owner, rpId: "riftfi.com", phrase });
      // And it can actually sign afterwards.
      const signed = await m.withTradingKey({ owner, rpId: "riftfi.com" }, (w: any) =>
        w.signMessage("restored"),
      );
      return { beforeAddr, after: restored.address, v: restored.v, signed: !!signed };
    }, { mod: MODULE, owner: OWNER, phrase });

    expect(out.after.toLowerCase()).toBe(out.beforeAddr.toLowerCase());
    expect(out.v).toBe(2);
    expect(out.signed).toBe(true);
  });

  test("a mistyped phrase is refused by the checksum, not silently restored elsewhere", async ({ page }) => {
    const out = await page.evaluate(async ({ mod, owner }) => {
      const m = await import(/* @vite-ignore */ mod);
      await m.deleteTradingKey(owner);
      const bad = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon";
      let err = "";
      try {
        await m.importTradingKey({ owner, rpId: "riftfi.com", phrase: bad });
      } catch (e: any) {
        err = String(e.message);
      }
      return { err, stored: await m.loadSealed(owner) };
    }, { mod: MODULE, owner: OWNER });

    expect(out.err).toMatch(/not a valid recovery phrase/i);
    expect(out.stored).toBeNull();
  });

  test("restoring will not silently replace a different account", async ({ page }) => {
    const out = await page.evaluate(async ({ mod, owner }) => {
      const m = await import(/* @vite-ignore */ mod);
      await m.deleteTradingKey(owner);
      const mine = await m.createTradingKey({ owner, rpId: "riftfi.com" });
      // Someone else's valid phrase.
      const other = m.newMnemonic();
      let err = "";
      try {
        await m.importTradingKey({ owner, rpId: "riftfi.com", phrase: other });
      } catch (e: any) {
        err = String(e.message);
      }
      const still = await m.loadSealed(owner);
      return { err, kept: still.address === mine.address };
    }, { mod: MODULE, owner: OWNER });

    expect(out.err).toMatch(/different account already exists/i);
    expect(out.kept).toBe(true);
  });

  test("the phrase is unreadable without the passkey that sealed it", async ({ page }) => {
    const out = await page.evaluate(async ({ mod, owner }) => {
      const m = await import(/* @vite-ignore */ mod);
      await m.deleteTradingKey(owner);
      (window as any).__passkey = { id: "cred-A", secret: "secret-A" };
      const record = await m.createTradingKey({ owner, rpId: "riftfi.com" });

      // Unlocking first must NOT leave the words reachable.
      await m.unlock({ owner, rpId: "riftfi.com" });

      (window as any).__passkey = { id: "cred-A", secret: "WRONG" };
      let err = "";
      try {
        await m.revealMnemonic({ owner, rpId: "riftfi.com" });
      } catch (e: any) {
        err = String(e.message);
      }

      // And nothing phrase-shaped sitting in plain storage.
      const dump = JSON.stringify(localStorage) + JSON.stringify(sessionStorage);
      const raw = new TextDecoder().decode(record.ct);
      return { err, leaked: /\b[a-z]{3,8}( [a-z]{3,8}){11}\b/.test(dump), ctIsText: /^[a-z ]+$/.test(raw) };
    }, { mod: MODULE, owner: OWNER });

    expect(out.err).toMatch(/cannot unlock/i);
    expect(out.leaked).toBe(false);
    expect(out.ctIsText).toBe(false);
  });

  test("an account made before phrases existed still opens, and says it has none", async ({ page }) => {
    // Made in Node: a bare specifier does not resolve in page context.
    const w = Wallet.createRandom();
    const legacy = { scalar: Array.from(getBytes(w.privateKey)), address: w.address };

    const out = await page.evaluate(async ({ mod, owner, legacy }) => {
      const m = await import(/* @vite-ignore */ mod);
      await m.deleteTradingKey(owner);
      (window as any).__passkey = { id: "cred-A", secret: "secret-A" };

      // Build a v1 record the way the old code did: seal the raw scalar.
      const scalar = new Uint8Array(legacy.scalar);
      const address = legacy.address;
      const prf = await import(/* @vite-ignore */ "/src/v2/lib/hyperliquid/prf.ts");
      const prfSeed = prf.newPrfSaltSeed();
      const hkdfSalt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const { secret, credIdB64 } = await prf.derivePrf({
        rpId: "riftfi.com",
        input: prf.prfInput(prfSeed),
      });
      const key = await prf.aesKeyFromPrf(secret, hkdfSalt);
      // The AAD format, restated here on purpose: if the module ever
      // changes it, this test fails and tells us old records broke.
      const aad = new TextEncoder().encode("rift/hyperliquid/owner/" + owner.toLowerCase());
      const ct = new Uint8Array(
        await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, scalar),
      );
      await m.putSealed({
        v: 1, owner: owner.toLowerCase(), address, credIdB64,
        prfSeed, hkdfSalt, iv, ct, createdAt: Date.now(),
      });

      const record = await m.loadSealed(owner);
      const opened = await m.unlock({ owner, rpId: "riftfi.com" });
      let err = "";
      try {
        await m.revealMnemonic({ owner, rpId: "riftfi.com" });
      } catch (e: any) {
        err = String(e.message);
      }
      return { v: record.v, hasMnemonic: m.hasMnemonic(record), opened, address, err };
    }, { mod: MODULE, owner: OWNER, legacy });

    expect(out.v).toBe(1);
    expect(out.hasMnemonic).toBe(false);
    expect(out.opened.toLowerCase()).toBe(out.address.toLowerCase());
    expect(out.err).toMatch(/before recovery phrases existed/i);
  });
});
