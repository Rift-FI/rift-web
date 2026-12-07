import { test, expect } from "@playwright/test";
import { Interface, Wallet, verifyTypedData } from "ethers";
import { encode } from "../src/v2/lib/hyperliquid/msgpack";
import {
  l1ConnectionId,
  signL1Action,
  signUserAction,
  usdClassTransfer,
  withdraw3,
} from "../src/v2/lib/hyperliquid/actions";
import { permitTypedData } from "../src/v2/lib/hyperliquid/permit";
import {
  DepositTooSmall,
  buildDepositBatch,
  usdcBaseUnits,
} from "../src/v2/lib/hyperliquid/deposit";
import {
  ARBITRUM_USDC,
  BRIDGE2,
  L1_DOMAIN,
  USER_SIGNED_DOMAIN,
} from "../src/v2/lib/hyperliquid/config";

/**
 * Hyperliquid action signing, the deposit batch, and the msgpack encoder
 * the L1 hash depends on.
 *
 * All pure node: these modules deliberately avoid the "@/" alias so they
 * can be tested without a browser.
 *
 * SCOPE LIMIT, stated honestly. These tests prove our bytes are stable and
 * that signatures recover to the trading address, which is what Hyperliquid
 * authenticates on. They CANNOT prove our msgpack matches Hyperliquid's own
 * encoder byte for byte, because that needs their SDK or a live node. The
 * encoder is pinned against the MessagePack spec below, and the L1 order
 * path must still be exercised on testnet before real orders.
 */

const KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const wallet = new Wallet(KEY);
const TRADER = wallet.address;

const hex = (u: Uint8Array) => [...u].map((b) => b.toString(16).padStart(2, "0")).join("");

test.describe("the msgpack encoder", () => {
  test("matches the MessagePack spec on the types actions use", () => {
    // Fixed-format cases from the spec, by hand.
    expect(hex(encode(null))).toBe("c0");
    expect(hex(encode(false))).toBe("c2");
    expect(hex(encode(true))).toBe("c3");
    expect(hex(encode(0))).toBe("00");
    expect(hex(encode(127))).toBe("7f");
    expect(hex(encode(128))).toBe("cc80");
    expect(hex(encode(256))).toBe("cd0100");
    expect(hex(encode(-1))).toBe("ff");
    expect(hex(encode(-32))).toBe("e0");
    expect(hex(encode(-33))).toBe("d0df");
    expect(hex(encode(""))).toBe("a0");
    expect(hex(encode("a"))).toBe("a161");
    expect(hex(encode([]))).toBe("90");
    expect(hex(encode([1, 2]))).toBe("920102");
    expect(hex(encode({}))).toBe("80");
    expect(hex(encode({ a: 1 }))).toBe("81a16101");
  });

  test("a 32-char string crosses into str8, which is the boundary easiest to get wrong", () => {
    expect(hex(encode("x".repeat(31))).slice(0, 2)).toBe("bf"); // fixstr, len 31
    expect(hex(encode("x".repeat(32))).slice(0, 4)).toBe("d920"); // str8, len 32
  });

  test("map key order changes the bytes, so action field order is load-bearing", () => {
    // Hyperliquid's docs call reordering a top integration mistake. If this
    // ever stops being true, the encoder started sorting and every order
    // signature silently changes.
    expect(hex(encode({ a: 1, b: 2 }))).not.toBe(hex(encode({ b: 2, a: 1 })));
  });

  test("refuses what it cannot encode rather than guessing", () => {
    expect(() => encode(Number.NaN as never)).toThrow(/cannot encode/);
    expect(() => encode((() => 1) as never)).toThrow(/unsupported/);
  });
});

test.describe("the L1 connection id", () => {
  const action = {
    type: "order",
    orders: [{ a: 0, b: true, p: "100", s: "1", r: false, t: { limit: { tif: "Gtc" } } }],
    grouping: "na",
  };

  test("is deterministic and 32 bytes", () => {
    const a = l1ConnectionId({ action, nonce: 1700000000000 });
    expect(a).toMatch(/^0x[0-9a-f]{64}$/);
    expect(l1ConnectionId({ action, nonce: 1700000000000 })).toBe(a);
  });

  test("changes with nonce, vault and expiry, so none of them are ignored", () => {
    const base = l1ConnectionId({ action, nonce: 1 });
    expect(l1ConnectionId({ action, nonce: 2 })).not.toBe(base);
    expect(
      l1ConnectionId({ action, nonce: 1, vaultAddress: "0x1111111111111111111111111111111111111111" }),
    ).not.toBe(base);
    expect(l1ConnectionId({ action, nonce: 1, expiresAfter: 123 })).not.toBe(base);
  });

  test("an absent vault is one zero byte, not an omitted field", () => {
    // These must agree: null and undefined both mean "no vault".
    expect(l1ConnectionId({ action, nonce: 1, vaultAddress: null })).toBe(
      l1ConnectionId({ action, nonce: 1 }),
    );
  });
});

test.describe("signing actions", () => {
  test("an L1 action recovers to the trader under the fixed 1337 domain", async () => {
    const action = { type: "cancel", cancels: [{ a: 0, o: 123 }] };
    const nonce = 1765000000000;
    const signed = await signL1Action({ wallet, net: "Mainnet", action, nonce });

    const flat = signed.signature.r + signed.signature.s.slice(2) +
      signed.signature.v.toString(16).padStart(2, "0");
    const recovered = verifyTypedData(
      L1_DOMAIN,
      { Agent: [{ name: "source", type: "string" }, { name: "connectionId", type: "bytes32" }] },
      { source: "a", connectionId: l1ConnectionId({ action, nonce }) },
      flat,
    );
    expect(recovered).toBe(TRADER);
    // chainId 1337 is a protocol constant, not a network. Guard it.
    expect(L1_DOMAIN.chainId).toBe(1337);
  });

  test("testnet signs a different source, so a testnet signature cannot be replayed on mainnet", async () => {
    const action = { type: "cancel", cancels: [{ a: 0, o: 1 }] };
    const main = await signL1Action({ wallet, net: "Mainnet", action, nonce: 7 });
    const testn = await signL1Action({ wallet, net: "Testnet", action, nonce: 7 });
    expect(main.signature.r).not.toBe(testn.signature.r);
  });

  test("a user-signed withdrawal recovers, and carries the wire-only fields", async () => {
    const w = withdraw3("0x2222222222222222222222222222222222222222", "25");
    const nonce = 1765000000001;
    const signed = await signUserAction({ wallet, net: "Mainnet", ...w, nonce });

    // The action on the wire has type + signatureChainId; the EIP-712
    // struct does not. Getting that backwards is a rejected action.
    expect(signed.action.type).toBe("withdraw3");
    expect(signed.action.signatureChainId).toBe("0xa4b1");
    expect(signed.action.hyperliquidChain).toBe("Mainnet");
    expect(signed.action.time).toBe(nonce);

    const flat = signed.signature.r + signed.signature.s.slice(2) +
      signed.signature.v.toString(16).padStart(2, "0");
    const recovered = verifyTypedData(
      USER_SIGNED_DOMAIN,
      {
        "HyperliquidTransaction:Withdraw": [
          { name: "hyperliquidChain", type: "string" },
          { name: "destination", type: "string" },
          { name: "amount", type: "string" },
          { name: "time", type: "uint64" },
        ],
      },
      {
        hyperliquidChain: "Mainnet",
        destination: "0x2222222222222222222222222222222222222222",
        amount: "25",
        time: nonce,
      },
      flat,
    );
    expect(recovered).toBe(TRADER);
  });

  test("usdClassTransfer names its uint64 'nonce', not 'time'", async () => {
    // The tail field differs per action; a wrong name changes the hash.
    const signed = await signUserAction({
      wallet,
      net: "Mainnet",
      ...usdClassTransfer("10", true),
      nonce: 42,
    });
    expect(signed.action.nonce).toBe(42);
    expect(signed.action.time).toBeUndefined();
    expect(signed.action.toPerp).toBe(true);
  });

  test("an unknown action type is refused instead of signed blindly", async () => {
    await expect(
      signUserAction({
        wallet,
        net: "Mainnet",
        actionType: "madeUp",
        primaryType: "HyperliquidTransaction:MadeUp",
        payload: {},
        nonce: 1,
      }),
    ).rejects.toThrow(/unknown Hyperliquid primary type/);
  });
});

test.describe("the deposit batch", () => {
  const permit = {
    owner: TRADER,
    value: usdcBaseUnits("25"),
    deadline: Math.floor(Date.now() / 1000) + 600,
    signature: { r: "0x" + "11".repeat(32), s: "0x" + "22".repeat(32), v: 27 },
  };

  test("is two calls: USDC to the trading key, then the permit deposit", () => {
    const batch = buildDepositBatch({ tradingKey: TRADER, amount: "25", permit });
    expect(batch.chainId).toBe(42161);
    expect(batch.paymasterToken).toBe("USDC");
    expect(batch.calls).toHaveLength(2);
    expect(batch.calls[0].to).toBe(ARBITRUM_USDC);
    expect(batch.calls[1].to).toBe(BRIDGE2);

    // Decode rather than trust: a wrong recipient here sends real USDC to
    // the wrong address.
    const erc20 = new Interface(["function transfer(address to, uint256 amount)"]);
    const transfer = erc20.decodeFunctionData("transfer", batch.calls[0].data);
    expect(transfer[0]).toBe(TRADER);
    expect(transfer[1]).toBe(25_000_000n);

    const bridge = new Interface([
      "function batchedDepositWithPermit((address user, uint64 usd, uint64 deadline, (uint256 r, uint256 s, uint8 v) signature)[] deposits)",
    ]);
    const [deposits] = bridge.decodeFunctionData("batchedDepositWithPermit", batch.calls[1].data);
    expect(deposits).toHaveLength(1);
    expect(deposits[0].user).toBe(TRADER);
    expect(deposits[0].usd).toBe(25_000_000n);
    expect(deposits[0].signature.v).toBe(27n);
  });

  test("refuses anything under 5 USDC, because the bridge destroys it", () => {
    expect(() =>
      buildDepositBatch({
        tradingKey: TRADER,
        amount: "4.99",
        permit: { ...permit, value: usdcBaseUnits("4.99") },
      }),
    ).toThrow(DepositTooSmall);
  });

  test("refuses a permit that does not match the deposit", () => {
    // The bridge passes `usd` straight into permit, so a mismatch fails
    // silently on chain. Catch it here instead.
    expect(() => buildDepositBatch({ tradingKey: TRADER, amount: "26", permit })).toThrow(
      /different amount/,
    );
    expect(() =>
      buildDepositBatch({
        tradingKey: "0x3333333333333333333333333333333333333333",
        amount: "25",
        permit,
      }),
    ).toThrow(/not the trading key/);
    expect(() =>
      buildDepositBatch({
        tradingKey: TRADER,
        amount: "25",
        permit: { ...permit, deadline: Math.floor(Date.now() / 1000) - 1 },
      }),
    ).toThrow(/already expired/);
  });
});

test.describe("the deposit permit", () => {
  test("authorises the bridge as spender and recovers to the trading key", async () => {
    const typed = permitTypedData({
      owner: TRADER,
      value: usdcBaseUnits("25"),
      nonce: 0n,
      deadline: 1765000000,
    });
    // The spender MUST be the bridge; anything else lets a third party pull.
    expect(typed.message.spender).toBe(BRIDGE2);
    expect(typed.domain.verifyingContract).toBe(ARBITRUM_USDC);
    // Circle's native USDC on Arbitrum is version 2; version 1 would make
    // every permit fail verification inside the token.
    expect(typed.domain.version).toBe("2");

    const flat = await wallet.signTypedData(typed.domain, typed.types, typed.message);
    expect(verifyTypedData(typed.domain, typed.types, typed.message, flat)).toBe(TRADER);
  });
});
