/**
 * The activity view model: a ledger row in, one Payment row out.
 *
 * Split out of payments.ts so it can be unit tested in Node - the hooks in
 * payments.ts reach the SDK, which needs a Vite build to even import. Pure
 * functions only; nothing here fetches, and payments.ts re-exports all of it
 * so every existing import site keeps working.
 */
import { toAppStatus, type AppStatus } from "./status";

/**
 * “Sent to @cynthia”, “Received from @amschel”. Only for Rift-to-Rift,
 * where the handle is short enough to live on the title line and is the
 * single most useful thing in the row. Every other row keeps its own title.
 */
export function paymentTitle(p: Payment) {
  if (!p.handle) return p.title;
  return `${p.title} ${p.direction === "in" ? "from" : "to"} @${p.handle}`;
}
export type PaymentDirection = "in" | "out";
export type PaymentKind = "deposit" | "payout" | "transfer" | "swap" | "other";

export interface Payment {
  id: string;
  kind: PaymentKind;
  direction: PaymentDirection;
  /** "Added funds", "Sent to M-Pesa", "Wallet transfer"… */
  title: string;
  /** Mobile money / bank / on-chain. */
  method: string;
  status: AppStatus;
  rawStatus?: string;
  amount: number;
  currency: string;
  /** USD equivalent when known. */
  amountUsd?: number | null;
  fee?: number | null;
  feeCurrency?: string | null;
  counterparty?: string | null;
  /** A Rift handle, without the "@", when the other side is a Rift user. */
  handle?: string | null;
  /**
   * What the sender typed, when they typed a local currency. The payment
   * still moved `token`; this is the figure both people saw. Kept separate
   * from `amount`/`currency` so a receipt can show both.
   */
  fiatIntent?: { currency: string; amount: number } | null;
  /** The short message the sender attached, if any. */
  note?: string | null;
  reference?: string | null;
  receiptNumber?: string | null;
  txHash?: string | null;
  chain?: string | null;
  token?: string | null;
  fiatAmount?: number | null;
  fiatCurrency?: string | null;
  createdAt: string;
  source: "ledger" | "onramp" | "offramp" | "onchain" | "deposit";
  raw: unknown;
}

/* ── Ledger ───────────────────────────────────────────────────────── */

export interface LedgerEntry {
  id: string;
  createdAt: string;
  type: "onramp" | "offramp" | "transfer_out" | "transfer_in" | "swap" | "bridge" | "walletconnect" | "payment_link" | "fee" | "other";
  direction: "credit" | "debit";
  status: string;
  providerStatus?: string;
  amount: number | string;
  token?: string;
  chain?: string;
  fiatAmount?: number | string | null;
  fiatCurrency?: string | null;
  fee?: number | string | null;
  feeToken?: string | null;
  counterparty?: {
    address?: string;
    phone?: string;
    bankName?: string;
    accountNumber?: string;
    accountName?: string;
    till?: string;
    paybill?: string;
    /** Set on both sides of a Rift-to-Rift payment. */
    username?: string;
    displayName?: string;
  } | null;
  reference?: string | null;
  txHash?: string | null;
  provider?: string | null;
  /** Free-form, written by the backend hook. `note` is the sender’s message. */
  metadata?: {
    note?: string;
    riftToRift?: boolean;
    /** Sender's local-currency intent on a Rift-to-Rift payment. */
    fiat?: { currency?: string; amount?: string | number };
    [k: string]: unknown;
  } | null;
}

const LEDGER_TITLE: Record<LedgerEntry["type"], [string, string]> = {
  onramp: ["Added funds", "Bank / mobile money"],
  offramp: ["Payout", "Mobile money / bank"],
  transfer_out: ["Sent", "Wallet transfer"],
  transfer_in: ["Received", "Wallet transfer"],
  swap: ["Swap", "Swap"],
  bridge: ["Moved funds", "Between networks"],
  walletconnect: ["App transaction", "WalletConnect"],
  payment_link: ["Payment link paid", "Payment link"],
  fee: ["Fee", "Fee"],
  other: ["Transaction", "Other"],
};

/**
 * What to show as “the other side”. A Rift handle wins over everything
 * else, because “@cynthia” is the only form a human recognises at a glance;
 * a 42-character address is the last resort.
 */
export function counterpartyText(c?: LedgerEntry["counterparty"]): string | null {
  if (!c) return null;
  if (c.username) return `@${c.username}`;
  if (c.till) return `Till ${c.till}`;
  if (c.paybill) return `Paybill ${c.paybill}`;
  if (c.bankName || c.accountNumber) return [c.bankName, c.accountNumber].filter(Boolean).join(" · ") + (c.accountName ? ` (${c.accountName})` : "");
  if (c.phone) return c.accountName ? `${c.phone} (${c.accountName})` : c.phone;
  if (c.displayName) return c.displayName;
  return c.address ?? c.accountName ?? null;
}

export function ledgerToPayment(e: LedgerEntry): Payment {
  const [title, baseMethod] = LEDGER_TITLE[e.type] ?? LEDGER_TITLE.other;
  const c = e.counterparty ?? {};
  /**
   * A Rift-to-Rift payment is still an on-chain transfer underneath, but
   * naming the chain here would be noise: for the two people involved it is
   * simply “Rift”: instant, and with no cut taken. The chain is still on
   * the receipt via `chain` and `txHash`, so nothing is hidden — just not
   * led with.
   */
  const rift = !!e.metadata?.riftToRift || !!c.username;
  const note = typeof e.metadata?.note === "string" ? e.metadata.note : null;
  const method = rift
    ? "Rift"
    : e.type === "offramp"
      ? c.till
        ? "Till"
        : c.paybill
          ? "Paybill"
          : c.bankName || (c.accountNumber && !c.phone)
            ? "Bank"
            : "Mobile money"
      : e.type === "onramp"
        ? c.phone
          ? "Mobile money"
          : "Bank transfer"
        : baseMethod;
  const fiat = e.fiatAmount != null ? Number(e.fiatAmount) : null;
  const isPayout = e.type === "offramp";
  const isOnramp = e.type === "onramp";
  /**
   * A Rift payment the sender denominated in their own currency. Read from
   * metadata, never from fiat_amount / fiat_currency: those mean "fiat
   * actually settled", and nothing settled in fiat here.
   */
  const rawIntent = e.metadata?.fiat;
  const intentAmount = rawIntent?.amount != null ? Number(rawIntent.amount) : NaN;
  const fiatIntent =
    rift && typeof rawIntent?.currency === "string" && Number.isFinite(intentAmount) && intentAmount > 0
      ? { currency: rawIntent.currency.toUpperCase(), amount: intentAmount }
      : null;
  // Payouts and onramps read best in the local currency, and so does a Rift
  // payment someone sent as "500 KES".
  const showFiat = ((isPayout || isOnramp) && fiat != null && !!e.fiatCurrency) || !!fiatIntent;
  return {
    id: `ledger:${e.id}`,
    kind: isOnramp ? "deposit" : isPayout ? "payout" : e.type === "swap" ? "swap" : e.type.startsWith("transfer") || e.type === "bridge" ? "transfer" : "other",
    direction: e.direction === "credit" ? "in" : "out",
    title,
    method: !rift && e.chain && e.type !== "offramp" && e.type !== "onramp" ? `${method} · ${chainName(e.chain)}` : method,
    status: toAppStatus(e.status),
    rawStatus: e.providerStatus ?? e.status,
    amount: fiatIntent ? fiatIntent.amount : showFiat ? fiat! : Number(e.amount || 0),
    currency: fiatIntent ? fiatIntent.currency : showFiat ? e.fiatCurrency! : (e.token || "USDC").toUpperCase(),
    amountUsd: /^(USDC|USDT)$/i.test(e.token || "") ? Number(e.amount || 0) : null,
    fee: e.fee != null ? Number(e.fee) : null,
    feeCurrency: e.feeToken ?? (fiatIntent ? e.token : showFiat ? e.fiatCurrency : e.token) ?? null,
    counterparty: counterpartyText(e.counterparty),
    handle: c.username ?? null,
    fiatIntent,
    note,
    reference: e.reference ?? null,
    txHash: e.txHash ?? null,
    chain: e.chain ?? null,
    token: e.token ?? null,
    fiatAmount: fiat,
    fiatCurrency: e.fiatCurrency ?? null,
    createdAt: e.createdAt,
    source: "ledger",
    raw: e,
  };
}

/** "BNB_SMART_CHAIN" → "BNB Chain". Shown next to a method, never alone. */
export function chainName(c: string) {
  const k = c.toUpperCase().replace(/-/g, "_");
  const map: Record<string, string> = { BASE: "Base", POLYGON: "Polygon", ETHEREUM: "Ethereum", ARBITRUM: "Arbitrum", CELO: "Celo", BNB_SMART_CHAIN: "BNB Chain", BNB: "BNB Chain", LISK: "Lisk" };
  return map[k] ?? c.charAt(0).toUpperCase() + c.slice(1).toLowerCase();
}
