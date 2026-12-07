import { test, expect } from "@playwright/test";
import { Wallet } from "ethers";
import { signL1Action, nonceNow } from "../src/v2/lib/hyperliquid/actions";

/**
 * Does our L1 signing actually satisfy a real Hyperliquid node?
 *
 * Every other test in this repo pins OUR bytes against OUR expectations.
 * None of them can prove our msgpack matches Hyperliquid's encoder, and
 * if it does not, every order we ever send is rejected. The only way to
 * settle that is to let a node answer.
 *
 * The trick that makes this free: sign with a brand new random wallet
 * that has never been funded. If the signature is WRONG the node
 * complains about the signature or recovers a different address. If the
 * signature is RIGHT the node recovers our address, finds no account
 * behind it, and complains about funds instead. A funds complaint is
 * therefore a PASS: it can only be reached through a valid signature.
 *
 * Network bound, so it is opt in. Run with:
 *   RUN_TESTNET=1 npx playwright test tests/hyperliquid-testnet.spec.ts
 */

const TESTNET = "https://api.hyperliquid-testnet.xyz";
const RUN = process.env.RUN_TESTNET === "1";

/** Errors that can only be produced AFTER a signature verified. */
const SIGNATURE_WAS_ACCEPTED =
  /does not exist|insufficient|margin|balance|not registered|no account|minimum|open interest|reduce only|price|tick|lot|size/i;

/** Errors that mean our bytes are wrong. */
const SIGNATURE_WAS_REJECTED = /signature|deserialize|recover|malformed|invalid action|unknown variant/i;

async function info(body: unknown) {
  const r = await fetch(TESTNET + "/info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

test.describe("L1 signing, against a live Hyperliquid node", () => {
  test.skip(!RUN, "network bound; set RUN_TESTNET=1 to run");
  test.slow();

  test("a real node accepts our signature on an outcome order", async () => {
    // Pick a market the node agrees is live, rather than hardcoding one
    // that may have settled by the time anyone runs this.
    const meta = await info({ type: "outcomeMeta" });
    const outcomes = meta.outcomes ?? meta;
    expect(Array.isArray(outcomes) && outcomes.length).toBeTruthy();

    const mids: Record<string, string> = await info({ type: "allMids" });
    const live = outcomes.find((o: any) => mids["#" + o.outcome * 10] !== undefined);
    expect(live, "no testnet outcome has a quoted mid").toBeTruthy();

    // Documented encoding: 10 * outcome + side, asset id = 100_000_000 + encoding.
    const encoding = live.outcome * 10 + 0; // side 0 = Yes
    const asset = 100_000_000 + encoding;

    // A bid far below the market, so even on a funded account it would
    // rest rather than fill. Field order matters: msgpack is order
    // sensitive and the node decodes positionally.
    const action = {
      type: "order",
      orders: [
        { a: asset, b: true, p: "0.01", s: "1", r: false, t: { limit: { tif: "Gtc" } } },
      ],
      grouping: "na",
    };

    const wallet = Wallet.createRandom();
    const nonce = nonceNow();
    const signed = await signL1Action({ wallet, net: "Testnet", action, nonce });

    const res = await fetch(TESTNET + "/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(signed),
    });
    const body = await res.text();
    console.log("asset", asset, "outcome", live.outcome, "->", body.slice(0, 400));

    expect(SIGNATURE_WAS_REJECTED.test(body), "node rejected our bytes: " + body).toBe(false);
    expect(
      SIGNATURE_WAS_ACCEPTED.test(body),
      "unrecognised response, read it before trusting the signing path: " + body,
    ).toBe(true);

    // The real proof. The node echoes the address IT recovered from our
    // signature. If that equals the key we signed with, then our msgpack
    // encoding, our connectionId hash and our EIP-712 Agent struct all
    // match Hyperliquid's implementation exactly. A regex on the error
    // text does not show that; this does.
    const recovered = body.match(/0x[0-9a-fA-F]{40}/)?.[0];
    expect(recovered, "node named no address, so nothing was recovered: " + body).toBeTruthy();
    expect(recovered!.toLowerCase()).toBe(wallet.address.toLowerCase());
  });

  test("tampering with the payload changes which address the node recovers", async () => {
    // Guards the test above against passing for the wrong reason. If the
    // node were ignoring our signature and erroring blindly, the address
    // it names could not track what we signed. Changing the nonce after
    // signing must make it recover somebody else.
    const action = { type: "order", orders: [], grouping: "na" };
    const wallet = Wallet.createRandom();
    const nonce = nonceNow();
    const signed = await signL1Action({ wallet, net: "Testnet", action, nonce });

    const send = async (payload: unknown) => {
      const r = await fetch(TESTNET + "/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return (await r.text()).match(/0x[0-9a-fA-F]{40}/)?.[0]?.toLowerCase();
    };

    const honest = await send(signed);
    const tampered = await send({ ...signed, nonce: signed.nonce + 1 });

    expect(honest).toBe(wallet.address.toLowerCase());
    expect(tampered).toBeTruthy();
    expect(tampered, "nonce is not covered by the signature").not.toBe(honest);
  });
});
