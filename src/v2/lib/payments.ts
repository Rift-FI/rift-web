/**
 * Activity: one list of every money movement.
 *
 * Source of truth is the backend ledger (`GET /v1/ledger`), whose entries
 * carry the app-facing status vocabulary. While a backend without the
 * ledger is still deployed, we fall back to the older per-feed endpoints
 * (onramps, payouts, transfers, deposits) and translate their statuses.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import useOnrampOrders from "@/hooks/data/use-onramp-orders";
import useWithdrawalOrders from "@/hooks/data/use-withdrawal-orders";
import useOnchainHistory from "@/hooks/data/use-onchain-history";
import { useDeposits } from "@/hooks/data/use-deposits";
import { riftRequest } from "@/lib/nonCustodial";
import { toAppStatus, type AppStatus } from "./status";

export { counterpartyText, ledgerToPayment, paymentTitle } from "./ledger-view";
export type { Payment, PaymentDirection, PaymentKind, LedgerEntry } from "./ledger-view";
import { chainName, ledgerToPayment, type LedgerEntry, type Payment } from "./ledger-view";

async function fetchLedger(): Promise<LedgerEntry[]> {
  const { data } = await riftRequest<any>("GET", "/v1/ledger");
  const list = Array.isArray(data) ? data : data?.entries ?? data?.data?.entries ?? data?.data ?? [];
  if (!Array.isArray(list)) throw new Error("ledger: unexpected shape");
  return list as LedgerEntry[];
}

export function useLedger() {
  return useQuery({
    queryKey: ["ledger"],
    queryFn: fetchLedger,
    enabled: !!localStorage.getItem("token"),
    retry: false,
    refetchInterval: 20_000,
  });
}

/* ── Legacy feeds (fallback) ──────────────────────────────────────── */

const PAYOUT_METHOD: Record<string, string> = {
  KES: "Mobile money",
  NGN: "Bank transfer",
  UGX: "Mobile money",
  TZS: "Mobile money",
  CDF: "Mobile money",
  MWK: "Mobile money",
  GHS: "Mobile money",
  RWF: "Mobile money",
  BRL: "PIX",
};

export function explorerTxUrl(hash: string, chain?: string | null) {
  switch ((chain || "").toLowerCase()) {
    case "ethereum":
      return `https://etherscan.io/tx/${hash}`;
    case "celo":
      return `https://celoscan.io/tx/${hash}`;
    case "polygon":
      return `https://polygonscan.com/tx/${hash}`;
    case "arbitrum":
      return `https://arbiscan.io/tx/${hash}`;
    case "lisk":
      return `https://blockscout.lisk.com/tx/${hash}`;
    case "bnb-smart-chain":
    case "bnb":
      return `https://bscscan.com/tx/${hash}`;
    default:
      return `https://basescan.org/tx/${hash}`;
  }
}

function legacyPayments(onramp: any[], deposits: any[], offramp: any[], onchain: any[]): Payment[] {
  const rows: Payment[] = [];
  for (const o of onramp) {
    const fiat = Number(o.fiatAmount ?? o.amount ?? 0);
    rows.push({
      id: `onramp:${o.id || o.transactionCode || o.receipt_number || o.createdAt}`,
      kind: "deposit",
      direction: "in",
      title: "Added funds",
      method: "Bank / mobile money",
      status: toAppStatus(o.status, "processing"),
      rawStatus: o.providerStatus ?? o.status,
      amount: fiat,
      currency: o.currency || "KES",
      amountUsd: o.cryptoAmount != null ? Number(o.cryptoAmount) : null,
      counterparty: o.providerAccount?.institution || o.public_name || null,
      reference: o.reference || o.transactionCode || null,
      receiptNumber: o.receipt_number ?? null,
      txHash: o.txHash || o.transaction_hash || null,
      chain: o.chain,
      token: o.token,
      fiatAmount: fiat,
      fiatCurrency: o.currency || "KES",
      createdAt: o.createdAt,
      source: "onramp",
      raw: o,
    });
  }
  for (const d of deposits) {
    rows.push({
      id: `deposit:${d.id || d.transactionHash}`,
      kind: "deposit",
      direction: "in",
      title: "Received",
      method: "Wallet transfer",
      status: d.processed === false ? "processing" : "completed",
      amount: Number(d.amount || 0),
      currency: "USDC",
      amountUsd: Number(d.amount || 0),
      counterparty: d.fromAddress,
      txHash: d.transactionHash,
      chain: "base",
      token: "USDC",
      createdAt: d.createdAt,
      source: "deposit",
      raw: d,
    });
  }
  for (const o of offramp) {
    const currency = o.currency || "KES";
    rows.push({
      id: `offramp:${o.id || o.transactionCode}`,
      kind: "payout",
      direction: "out",
      title: "Payout",
      method: PAYOUT_METHOD[currency] || "Payout",
      status: toAppStatus(o.status),
      rawStatus: o.providerStatus ?? o.status,
      amount: Number(o.amount || 0),
      currency,
      amountUsd: o.usdcDeducted ?? null,
      fee: o.fee ?? null,
      feeCurrency: currency,
      counterparty: o.public_name || null,
      reference: o.transactionCode,
      receiptNumber: o.receipt_number,
      txHash: o.transaction_hash || o.txHash,
      chain: o.chain,
      token: o.token,
      fiatAmount: Number(o.amount || 0),
      fiatCurrency: currency,
      createdAt: o.createdAt,
      source: "offramp",
      raw: o,
    });
  }
  for (const t of onchain) {
    rows.push({
      id: `onchain:${t.id || t.transactionHash}`,
      kind: "transfer",
      direction: t.type === "receive" ? "in" : "out",
      title: t.type === "receive" ? "Received" : "Sent",
      method: `Wallet transfer${t.chain ? ` · ${chainName(t.chain)}` : ""}`,
      status: t.transactionHash ? "completed" : "processing",
      amount: Number(t.amount || 0),
      currency: (t.token || "USDC").toUpperCase(),
      amountUsd: /^(USDC|USDT)$/i.test(t.token || "") ? Number(t.amount || 0) : null,
      counterparty: t.recipientAddress,
      txHash: t.transactionHash,
      chain: t.chain,
      token: t.token,
      createdAt: t.createdAt,
      source: "onchain",
      raw: t,
    });
  }
  return rows;
}

export function usePayments() {
  const ledger = useLedger();
  const onramp = useOnrampOrders();
  const offramp = useWithdrawalOrders();
  const onchain = useOnchainHistory();
  const deposits = useDeposits();
  const sources = [ledger, onramp, offramp, onchain, deposits];

  // Ledger + legacy feeds are merged, not either/or: the ledger only holds
  // transactions recorded since it shipped, so older history still comes
  // from the legacy feeds. Ledger rows win on duplicates (same tx hash or
  // provider reference).
  const data = useMemo<Payment[]>(() => {
    const arr = (v: unknown) => (Array.isArray(v) ? (v as any[]) : []);
    const fromLedger = Array.isArray(ledger.data) ? ledger.data.map(ledgerToPayment) : [];
    const seen = new Set<string>();
    // Keys a payment can be matched by: tx hash, provider reference, receipt
    // number and our order id (references change as providers report back).
    const keysOf = (p: Payment) => {
      const raw = (p.raw ?? {}) as any;
      return [
        p.txHash && `tx:${p.txHash.toLowerCase()}`,
        p.reference && `ref:${String(p.reference).toLowerCase()}`,
        p.receiptNumber && `ref:${String(p.receiptNumber).toLowerCase()}`,
        raw.counterparty?.receiptNumber && `ref:${String(raw.counterparty.receiptNumber).toLowerCase()}`,
        raw.orderId && `order:${String(raw.orderId).toLowerCase()}`,
        (p.source === "offramp" || p.source === "onramp") && raw.id && `order:${String(raw.id).toLowerCase()}`,
        p.source === "offramp" && raw.orderId && `order:${String(raw.orderId).toLowerCase()}`,
      ].filter(Boolean) as string[];
    };
    for (const p of fromLedger) keysOf(p).forEach((k) => seen.add(k));
    const legacy = legacyPayments(arr(onramp.data), arr(deposits.data), arr(offramp.data), arr(onchain.data)).filter((p) => !keysOf(p).some((k) => seen.has(k)));
    return [...fromLedger, ...legacy]
      .filter((r) => r.createdAt)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [ledger.data, onramp.data, offramp.data, onchain.data, deposits.data]);

  // Loading until any source answers; an error only when every source failed
  // and nothing is cached (so a network blip is not "No payments yet").
  const anySettled = sources.some((s) => s.isSuccess);
  const isLoading = !anySettled && sources.some((s) => s.isLoading || s.isFetching);
  const isError = !anySettled && data.length === 0 && sources.every((s) => s.isError);
  const refetch = () => Promise.all(sources.map((s) => s.refetch()));
  return { data, isLoading, isError, refetch, source: ledger.isSuccess ? ("ledger" as const) : ("legacy" as const) };
}

