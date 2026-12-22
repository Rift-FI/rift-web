import { Picker } from "@/v2/ui/picker";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { FileDown, Receipt, Search, SlidersHorizontal } from "lucide-react";
import { APP_STATUSES, STATUS_LABEL, type AppStatus } from "@/v2/lib/status";
import { StatementSheet } from "@/v2/pages/statements/statement-sheet";
import useAnalytics from "@/hooks/use-analytics";
import { usePayments, type Payment } from "@/v2/lib/payments";
import { Button, Card, Page, Segmented, SkeletonRows } from "@/v2/ui";
import { PaymentDrawer, PaymentListItem, PaymentsTable } from "./components";

type Direction = "all" | "in" | "out";
const PAGE_SIZE = 25;

/**
 * Minimal list state (matches the mobile app): an optional icon well, one
 * short line, one CTA. No mascot, no poster headline, no paragraph.
 */
function StateBlock({ icon, title, action }: { icon?: React.ReactNode; title: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 px-6 py-12 text-center">
      {icon && <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-teal-50 text-accent-secondary">{icon}</span>}
      <p className="text-[18px] font-semibold text-ink">{title}</p>
      {action && <div>{action}</div>}
    </div>
  );
}

export default function Payments() {
  const navigate = useNavigate();
  const { logEvent } = useAnalytics();
  const [params, setParams] = useSearchParams();
  const { data, isLoading, isError, refetch } = usePayments();
  const [direction, setDirection] = useState<Direction>("all");
  const [status, setStatus] = useState<AppStatus | "all">("all");
  const [statementOpen, setStatementOpen] = useState(false);
  const [query, setQuery] = useState(params.get("q") || "");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [open, setOpen] = useState<Payment | null>(null);

  useEffect(() => {
    logEvent("PAGE_VISIT_PAYMENTS");
  }, []);

  // Keep the top-bar search and this filter in sync.
  useEffect(() => {
    setQuery(params.get("q") || "");
  }, [params]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.filter((p) => {
      if (direction !== "all" && p.direction !== direction) return false;
      if (status !== "all" && p.status !== status) return false;
      if (!q) return true;
      return [p.title, p.method, p.counterparty, p.handle, p.note, p.reference, p.receiptNumber, p.txHash, p.currency, String(p.amount)]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [data, direction, status, query]);

  const visible = filtered.slice(0, limit);
  const hasFilters = direction !== "all" || status !== "all" || !!query;

  const clearFilters = () => {
    setDirection("all");
    setStatus("all");
    setQuery("");
    setParams({}, { replace: true });
  };

  return (
    <Page width="wide">
      {/* Clean header: just the title + the Statement export on the right. */}
      <header className="mb-6 flex items-center justify-between gap-3">
        <h1 className="font-display text-[30px] font-extrabold leading-[1.05] tracking-[-0.02em] text-ink">Activity</h1>
        <Button variant="secondary" onClick={() => setStatementOpen(true)} data-testid="open-statement">
          <FileDown className="h-4 w-4" aria-hidden="true" />
          Statement
        </Button>
      </header>

      <Card>
        <div className="flex flex-col gap-3 border-b border-hairline p-4 md:flex-row md:items-center">
          <div className="md:w-[280px]">
            <Segmented
              size="sm"
              label="Direction"
              value={direction}
              onChange={(v) => {
                setDirection(v);
                setLimit(PAGE_SIZE);
              }}
              options={[
                { value: "all", label: "All" },
                { value: "in", label: "Incoming" },
                { value: "out", label: "Outgoing" },
              ]}
            />
          </div>
          <div className="flex flex-1 items-center gap-2">
            {/* Search pill + filter button (brand §5). */}
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Filter payments</span>
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(PAGE_SIZE);
                  const next = new URLSearchParams(params);
                  if (e.target.value) next.set("q", e.target.value);
                  else next.delete("q");
                  setParams(next, { replace: true });
                }}
                placeholder="Reference, address, amount"
                className="h-11 w-full rounded-full border border-hairline-strong bg-surface-subtle pl-10 pr-4 text-[14px] text-ink placeholder:text-ink-3/70 transition-colors focus:border-accent-solid focus:outline-none focus:ring-2 focus:ring-accent-solid"
              />
            </label>
            <div className="w-[150px] flex-shrink-0">
              <Picker
                value={status}
                onChange={(v) => {
                  setStatus(v as AppStatus | "all");
                  setLimit(PAGE_SIZE);
                }}
                label="Status"
                size="sm"
                testId="status-filter"
                triggerIcon={<SlidersHorizontal className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />}
                className="!h-11 !rounded-full"
                options={[{ value: "all", label: "All statuses" }, ...APP_STATUSES.map((st) => ({ value: st, label: STATUS_LABEL[st] }))]}
              />
            </div>
          </div>
        </div>

        {isLoading && data.length === 0 ? (
          <SkeletonRows rows={6} />
        ) : isError && data.length === 0 ? (
          <StateBlock
            title="Couldn’t load activity"
            action={
              <Button variant="secondary" onClick={() => refetch()} data-testid="payments-retry">
                Retry
              </Button>
            }
          />
        ) : filtered.length === 0 ? (
          hasFilters ? (
            <StateBlock
              title="Nothing matches"
              action={
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <StateBlock
              icon={<Receipt className="h-7 w-7" aria-hidden="true" />}
              title="No activity yet"
              action={<Button onClick={() => navigate("/app/add-funds")}>Add funds</Button>}
            />
          )
        ) : (
          <>
            <div className="hidden md:block">
              <PaymentsTable payments={visible} onOpen={setOpen} />
            </div>
            <ul className="divide-y divide-hairline md:hidden" aria-label="Payments">
              {visible.map((p) => (
                <PaymentListItem key={p.id} payment={p} onOpen={setOpen} />
              ))}
            </ul>
            <div className="flex items-center justify-between border-t border-hairline px-5 py-3 text-[13px] text-ink-3">
              <span className="tabular-numeric">
                {visible.length} of {filtered.length} payment{filtered.length === 1 ? "" : "s"}
              </span>
              {filtered.length > visible.length && (
                <Button variant="ghost" size="sm" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
                  Show more
                </Button>
              )}
            </div>
          </>
        )}
      </Card>

      <PaymentDrawer payment={open} onClose={() => setOpen(null)} />
      <StatementSheet open={statementOpen} onClose={() => setStatementOpen(false)} />
    </Page>
  );
}
