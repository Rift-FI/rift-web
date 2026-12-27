import { format } from "date-fns";
import { autoRefundMessage } from "@/lib/payoutRules";
import { ArrowDownLeft, ArrowUpRight, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import { explorerTxUrl, paymentTitle, type Payment } from "@/v2/lib/payments";
import { Button, CopyButton, SideSheet, StatusPill, formatMoney, shortHash } from "@/v2/ui";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { signedFetch } from "@/lib/device";
import { authHeaders, backendBaseUrl } from "@/lib/nonCustodial";
import { ReceiptCard, type ReceiptLine } from "@/v2/ui/receipt";

export function DirectionIcon({ direction, className }: { direction: Payment["direction"]; className?: string }) {
  const Icon = direction === "in" ? ArrowDownLeft : ArrowUpRight;
  return (
    <span
      aria-label={direction === "in" ? "Incoming" : "Outgoing"}
      className={cn(
        // Neutral surface-3 well; the arrow carries the money rule —
        // incoming = lime ↙, outgoing = ink ↗ (matches the mobile app).
        "flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-teal-100",
        direction === "in" ? "text-success" : "text-ink",
        className
      )}
    >
      <Icon className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
    </span>
  );
}

export function paymentAmount(p: Payment) {
  return formatMoney(p.direction === "in" ? p.amount : -p.amount, p.currency, { signed: true });
}

function counterpartyLabel(p: Payment) {
  if (!p.counterparty) return p.method;
  return /^0x[0-9a-f]{20,}$/i.test(p.counterparty) ? shortHash(p.counterparty) : p.counterparty;
}

/**
 * The sender’s message, when there is one, otherwise the usual subtitle.
 * A note is the point of the feed reading like a conversation, so it
 * outranks a repeat of the handle already shown above it.
 */
function subtitle(p: Payment) {
  if (p.note) return `“${p.note}”`;
  if (p.handle) return p.method;
  return counterpartyLabel(p);
}

/** Compact list row (mobile + home). */
export function PaymentListItem({ payment, onOpen }: { payment: Payment; onOpen: (p: Payment) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(payment)}
        data-testid="payment-row"
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-subtle cursor-pointer focus-visible:bg-surface-subtle"
      >
        <DirectionIcon direction={payment.direction} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[16px] font-semibold tracking-[-0.01em] text-ink">{paymentTitle(payment)}</p>
          <p className={cn("truncate text-[14px]", payment.note ? "text-ink-2" : "text-ink-3")}>{subtitle(payment)}</p>
        </div>
        <div className="flex flex-shrink-0 flex-col items-end gap-1">
          <span className={cn("whitespace-nowrap text-[16px] font-bold tabular-numeric", payment.direction === "in" ? "text-success" : "text-ink")}>
            {paymentAmount(payment)}
          </span>
          {payment.status !== "completed" ? (
            <StatusPill status={payment.status} />
          ) : (
            <span className="text-[12px] text-ink-3 tabular-numeric">{format(new Date(payment.createdAt), "d MMM, HH:mm")}</span>
          )}
        </div>
      </button>
    </li>
  );
}

/** Desktop data table. */
export function PaymentsTable({ payments, onOpen }: { payments: Payment[]; onOpen: (p: Payment) => void }) {
  return (
    <table className="w-full table-fixed text-left text-[14px]">
      <thead>
        <tr className="border-b border-hairline text-[12px] font-medium text-ink-3">
          <th scope="col" className="w-[180px] px-5 py-2.5 text-right font-medium">Amount</th>
          <th scope="col" className="w-[160px] px-3 py-2.5 font-medium">Status</th>
          <th scope="col" className="px-3 py-2.5 font-medium">Description</th>
          <th scope="col" className="w-[200px] px-3 py-2.5 font-medium">Counterparty</th>
          <th scope="col" className="w-[140px] px-5 py-2.5 text-right font-medium">Date</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-hairline">
        {payments.map((p) => (
          <tr
            key={p.id}
            data-testid="payment-row"
            tabIndex={0}
            onClick={() => onOpen(p)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onOpen(p);
              }
            }}
            className="cursor-pointer transition-colors hover:bg-surface-subtle focus-visible:bg-surface-subtle focus-visible:outline-none"
          >
            <td className={cn("whitespace-nowrap px-5 py-3 text-right font-bold tabular-numeric", p.direction === "in" ? "text-success" : "text-ink")}>
              {paymentAmount(p)}
            </td>
            <td className="px-3 py-3">
              <StatusPill status={p.status} />
            </td>
            <td className="px-3 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <DirectionIcon direction={p.direction} className="h-6 w-6 [&>svg]:h-3.5 [&>svg]:w-3.5" />
                <span className="truncate font-medium text-ink">{paymentTitle(p)}</span>
                <span className="hidden min-w-0 truncate text-ink-3 xl:inline">&middot; {p.note ? `“${p.note}”` : p.method}</span>
              </div>
            </td>
            <td className="truncate px-3 py-3 text-ink-2">{counterpartyLabel(p)}</td>
            <td className="px-5 py-3 text-right text-ink-3 tabular-numeric">{format(new Date(p.createdAt), "d MMM, HH:mm")}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Receipt lines for a payment (shared by the drawer and post-transaction screens). */
export function paymentReceiptLines(p: Payment): ReceiptLine[] {
  const lines: ReceiptLine[] = [{ label: "Amount", value: formatMoney(p.amount, p.currency) }];
  if (p.fiatAmount != null && p.fiatCurrency && p.fiatCurrency !== p.currency) lines.push({ label: "Local amount", value: formatMoney(p.fiatAmount, p.fiatCurrency) });
  // A Rift payment sent as "500 KES" moved USDC. Name the token explicitly
  // rather than calling it a USD equivalent: it is the actual amount, not a
  // conversion for reference, and it is what reconciles against the chain.
  if (p.fiatIntent && p.amountUsd != null)
    lines.push({ label: "Sent as", value: formatMoney(p.amountUsd, p.token || "USDC") });
  else if (p.amountUsd != null && p.currency !== "USD" && !/USDC|USDT/.test(p.currency))
    lines.push({ label: "USD equivalent", value: formatMoney(p.amountUsd, "USD") });
  if (p.fee != null) lines.push({ label: "Fee", value: formatMoney(p.fee, p.feeCurrency || p.currency) });
  lines.push({ label: "Method", value: p.method });
  if (p.note) lines.push({ label: "Note", value: p.note, text: p.note });
  if (p.reference) lines.push({ label: "Reference", value: <span className="inline-flex items-center gap-1 font-mono text-[13px]">{p.reference}<CopyButton value={p.reference} label="Copy reference" /></span>, text: p.reference });
  if (p.receiptNumber) lines.push({ label: "Receipt no.", value: <span className="font-mono text-[13px]">{p.receiptNumber}</span>, text: p.receiptNumber });
  if (p.txHash)
    lines.push({
      label: "Transaction",
      value: (
        <a href={explorerTxUrl(p.txHash, p.chain)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-mono text-[13px] text-accent-primary hover:underline">
          {shortHash(p.txHash, 8, 6)}
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      ),
      text: p.txHash,
    });
  return lines;
}

/** Activity detail: the full receipt, rendered inline, with download. */
export function PaymentDrawer({ payment, onClose }: { payment: Payment | null; onClose: () => void }) {
  const p = payment;
  const party = p?.counterparty ? (/^0x[0-9a-f]{20,}$/i.test(p.counterparty) ? shortHash(p.counterparty, 8, 6) : p.counterparty) : undefined;
  return (
    <SideSheet open={!!p} onClose={onClose} testId="payment-drawer" title={p ? paymentTitle(p) : ""}>
      {p && (
        <div className="-mx-5 -my-5">
          <ReceiptCard
            bare
            title={paymentTitle(p)}
            amount={paymentAmount(p)}
            status={p.status}
            date={new Date(p.createdAt)}
            from={p.direction === "in" ? party : "You"}
            to={p.direction === "in" ? "You" : party}
            fromText={p.direction === "in" ? p.counterparty ?? "" : "You"}
            toText={p.direction === "in" ? "You" : p.counterparty ?? ""}
            lines={paymentReceiptLines(p)}
            reference={p.reference ?? p.txHash ?? p.id}
          />
          <AttentionNote payment={p} />
          <AutoRefundNote payment={p} />
          <RetryAction payment={p} />
          {!(p.raw as any)?.retryable || (p.raw as any)?.refundable ? <RefundAction payment={p} /> : null}
        </div>
      )}
    </SideSheet>
  );
}

/* ── Refund (failed Pretium payouts) ──────────────────────────────── */

/**
 * Failed Pretium payouts can be refunded: POST /v1/offramps/:id/refund
 * (the backend allows it once, for the owner, and only while `refundable`).
 */
export function RefundAction({ payment }: { payment: Payment }) {
  const raw = payment.raw as { refundable?: boolean; orderId?: string } | undefined;
  const qc = useQueryClient();
  const [state, setState] = useState<"idle" | "confirm" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState("");
  if (!raw?.refundable || !raw.orderId) return null;
  const run = async () => {
    setState("busy");
    try {
      const res = await signedFetch(`${backendBaseUrl()}/v1/offramps/${encodeURIComponent(raw.orderId!)}/refund`, { method: "POST", headers: authHeaders(), cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Couldn't start the refund. Try again later.");
      setState("done");
      setMessage(json?.status === "refunded" ? "Refunded to your wallet." : "We're refunding you. The money goes back to your wallet shortly.");
      void qc.invalidateQueries({ queryKey: ["ledger"] });
    } catch (e: any) {
      setState("error");
      setMessage(e?.message || "Couldn't start the refund. Try again later.");
    }
  };
  return (
    <div className="border-t border-hairline px-5 py-4" data-testid="refund-action">
      {state === "done" ? (
        <p className="text-[13px] text-ink-2" role="status">{message}</p>
      ) : state === "confirm" || state === "busy" ? (
        <div className="space-y-3">
          <p className="text-[13px] text-ink-2">Ask for a refund of this failed payment? The money goes back to your wallet.</p>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setState("idle")} disabled={state === "busy"}>Cancel</Button>
            <Button onClick={run} disabled={state === "busy"} data-testid="refund-confirm">
              {state === "busy" ? "Requesting…" : "Refund"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {state === "error" && <p className="text-[13px] text-danger" role="alert">{message}</p>}
          <Button variant="secondary" block onClick={() => setState("confirm")} data-testid="refund-button">
            Request refund
          </Button>
        </div>
      )}
    </div>
  );
}

/** Orders a person is resolving: reassure instead of an endless "Processing". */
export function AttentionNote({ payment }: { payment: Payment }) {
  const raw = payment.raw as { attention?: boolean } | undefined;
  if (!raw?.attention) return null;
  return (
    <div className="border-t border-hairline px-5 py-4" data-testid="attention-note">
      <p className="text-[13px] text-ink-2" role="status">We're checking this payment. Your money is safe and we'll update it shortly.</p>
    </div>
  );
}

/** Failed Paycrest payout: the provider refunds it on its own (see autoRefundMessage). */
export function AutoRefundNote({ payment }: { payment: Payment }) {
  const message = autoRefundMessage(payment);
  if (!message) return null;
  return (
    <div className="border-t border-hairline px-5 py-4" data-testid="auto-refund-note">
      <p className="text-[13px] text-ink-2" role="status">{message}</p>
    </div>
  );
}

/**
 * Rift-run payouts that failed while the money is still with us: send them
 * again (POST /v1/offramps/:id/retry). Shown above Refund, as the main action.
 */
export function RetryAction({ payment }: { payment: Payment }) {
  const raw = payment.raw as { retryable?: boolean; orderId?: string } | undefined;
  const qc = useQueryClient();
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState("");
  if (!raw?.retryable || !raw.orderId) return null;
  const run = async () => {
    setState("busy");
    try {
      const res = await signedFetch(`${backendBaseUrl()}/v1/offramps/${encodeURIComponent(raw.orderId!)}/retry`, { method: "POST", headers: authHeaders(), cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Couldn't retry this payment. Try again later.");
      setState("done");
      setMessage("We're sending it again. You'll see it update here.");
      void qc.invalidateQueries({ queryKey: ["ledger"] });
    } catch (e: any) {
      setState("error");
      setMessage(e?.message || "Couldn't retry this payment. Try again later.");
    }
  };
  return (
    <div className="border-t border-hairline px-5 py-4" data-testid="retry-action">
      {state === "done" ? (
        <p className="text-[13px] text-ink-2" role="status">{message}</p>
      ) : (
        <div className="space-y-2">
          <p className="text-[13px] text-ink-2">This payment didn't go through, but your money is safe with us. You can send it again.</p>
          {state === "error" && <p className="text-[13px] text-danger" role="alert">{message}</p>}
          <Button block onClick={run} disabled={state === "busy"} data-testid="retry-button">
            {state === "busy" ? "Sending…" : "Retry payment"}
          </Button>
        </div>
      )}
    </div>
  );
}
