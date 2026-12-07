/**
 * Hyperliquid, end to end: create the trading key, open the account by
 * depositing, move USDC between perp and spot, and withdraw back to the
 * Safe.
 *
 * The screen is built around one fact the user has to understand, so it
 * is stated rather than buried: Hyperliquid cannot be the Safe. It
 * authenticates by recovering an address from a signature, and a Safe has
 * no key to recover to, so the account is a separate trading key held on
 * this device and sealed under the passkey. Losing it loses the balance.
 *
 * Withdraw is deliberately as prominent as deposit. A one-way door is the
 * worst thing this page could ship.
 */

import { useState } from "react";
import { Navigate } from "react-router";
import { toast } from "sonner";
import { ArrowLeftRight, KeyRound, ShieldAlert, Wallet } from "lucide-react";
import {
  Button,
  Card,
  CardHeader,
  CopyButton,
  INPUT_CLASS,
  Page,
  PageHeader,
  Row,
  Rows,
  Segmented,
  Skeleton,
  formatMoney,
  shortHash,
} from "@/v2/ui";
import { MIN_DEPOSIT_USDC } from "@/v2/lib/hyperliquid/config";
import { hyperliquidUnlocked } from "@/v2/lib/hyperliquid/flag";
import type { OpenStep } from "@/v2/lib/hyperliquid/submit";
import {
  depositProblem,
  useArbitrumUsdc,
  useHyperliquidActions,
  useHyperliquidBalances,
  useSafeAddress,
  useTradingKey,
} from "@/v2/lib/hyperliquid/use-hyperliquid";

const STEP_COPY: Record<OpenStep, string> = {
  "creating-key": "Creating your trading key",
  "signing-permit": "Authorising the deposit",
  funding: "Moving USDC to your trading key",
  depositing: "Depositing into Hyperliquid",
  waiting: "Waiting for Hyperliquid to credit it",
  done: "Done",
};

function errText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.replace(/^Error:\s*/, "");
}

/**
 * The route. Access is decided once, outside the screen, so the screen
 * itself never renders a hook on a person who should not be here.
 */
export default function HyperliquidRoute() {
  if (!hyperliquidUnlocked()) return <Navigate to="/app" replace />;
  return <HyperliquidPage />;
}

function HyperliquidPage() {
  const owner = useSafeAddress();
  const { data: sealed, isLoading: keyLoading } = useTradingKey(owner);
  const { data: balances, isLoading: balLoading, refetch } = useHyperliquidBalances(sealed?.address);
  const { amount: arbUsdc, isLoading: arbLoading } = useArbitrumUsdc();

  const [step, setStep] = useState<OpenStep | null>(null);
  const actions = useHyperliquidActions(owner, setStep);

  const [deposit, setDeposit] = useState("");
  const [moveAmount, setMoveAmount] = useState("");
  const [moveDir, setMoveDir] = useState<"spot" | "perp">("spot");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [confirmForget, setConfirmForget] = useState(false);

  const depositError = depositProblem(deposit, arbUsdc);
  // "Empty" has to be conclusive, so an unloaded balance is not empty.
  const isEmpty =
    !balLoading &&
    Boolean(balances) &&
    balances!.perpUsd === 0 &&
    balances!.strandedUsdc === 0 &&
    balances!.spot.length === 0;
  const busy =
    actions.create.isPending ||
    actions.open.isPending ||
    actions.retry.isPending ||
    actions.move.isPending ||
    actions.withdraw.isPending;

  async function run(what: string, fn: () => Promise<unknown>) {
    try {
      await fn();
      toast.success(what);
      void refetch();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setStep(null);
    }
  }

  return (
    <Page>
      <PageHeader
        title="Hyperliquid"
        description="Trade on Hyperliquid, funded from your Rift balance. Gas is paid in USDC."
      />

      <Card className="border-amber-300/60 bg-amber-50/60 dark:border-amber-500/30 dark:bg-amber-500/5">
        <div className="flex gap-3 p-4" data-testid="hl-risk">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden />
          <div className="space-y-1 text-[13px] leading-relaxed">
            <p className="font-medium">This is a separate account from your Rift wallet.</p>
            <p className="text-muted-foreground">
              Hyperliquid identifies you by a signing key, and your Rift wallet is a smart
              contract with no key, so it cannot be used directly. Rift creates a trading key
              on this device, sealed with your passkey. If you lose this device and your
              passkey, anything left on Hyperliquid is gone. Keep only what you are trading.
            </p>
          </div>
        </div>
      </Card>

      {keyLoading ? (
        <Card>
          <div className="space-y-3 p-4">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-10 w-full" />
          </div>
        </Card>
      ) : !sealed ? (
        <Card>
          <CardHeader
            title="Create your trading key"
            description="One passkey prompt. The key is encrypted on this device and never leaves it."
          />
          <div className="p-4 pt-0">
            <Button
              data-testid="hl-create-key"
              disabled={busy || !owner}
              onClick={() => run("Trading key created", () => actions.create.mutateAsync())}
            >
              <KeyRound className="mr-2 h-4 w-4" aria-hidden />
              {actions.create.isPending ? "Waiting for your passkey" : "Create trading key"}
            </Button>
          </div>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader title="Your Hyperliquid account" />
            <div className="p-4 pt-0">
              <Rows>
                <Row label="Trading address">
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-[13px]" data-testid="hl-address">
                      {shortHash(sealed.address, 10, 8)}
                    </span>
                    <CopyButton value={sealed.address} label="Copy trading address" />
                  </span>
                </Row>
                <Row label="Perp balance" strong>
                  {balLoading ? "…" : formatMoney(balances?.perpUsd ?? 0, "USDC")}
                </Row>
                <Row label="Withdrawable now">
                  {balLoading ? "…" : formatMoney(balances?.withdrawable ?? 0, "USDC")}
                </Row>
                {(balances?.spot ?? []).map((s) => (
                  <Row key={s.coin} label={"Spot " + s.coin}>
                    {s.total}
                  </Row>
                ))}
              </Rows>
            </div>
          </Card>

          {(balances?.strandedUsdc ?? 0) > 0 && (
            <Card className="border-amber-300/60">
              <CardHeader
                title="A deposit did not land"
                description={
                  formatMoney(balances!.strandedUsdc, "USDC") +
                  " is sitting on your trading key. The bridge reports this kind of failure" +
                  " without reversing the transfer, so it needs a retry."
                }
              />
              <div className="p-4 pt-0">
                <Button
                  variant="secondary"
                  data-testid="hl-retry-deposit"
                  disabled={busy}
                  onClick={() =>
                    run("Deposit retried", () =>
                      actions.retry.mutateAsync(String(balances!.strandedUsdc)),
                    )
                  }
                >
                  Retry deposit
                </Button>
              </div>
            </Card>
          )}

          <Card>
            <CardHeader
              title="Add funds"
              description={
                "From your Arbitrum USDC. Minimum " +
                MIN_DEPOSIT_USDC +
                " USDC, because Hyperliquid destroys anything smaller instead of returning it."
              }
            />
            <div className="space-y-3 p-4 pt-0">
              <input
                className={INPUT_CLASS}
                data-testid="hl-deposit-amount"
                inputMode="decimal"
                placeholder="0.00"
                value={deposit}
                onChange={(e) => setDeposit(e.target.value)}
              />
              <p className="text-[12px] text-muted-foreground">
                {arbLoading
                  ? "Checking your balance"
                  : formatMoney(arbUsdc, "USDC") + " available on Arbitrum"}
              </p>
              {depositError && (
                <p className="text-[12px] text-destructive" data-testid="hl-deposit-error">
                  {depositError}
                </p>
              )}
              {step && (
                <p className="text-[12px] text-muted-foreground" data-testid="hl-step">
                  {STEP_COPY[step]}
                </p>
              )}
              <p className="text-[12px] text-muted-foreground">
                This takes two passkey approvals: one to move the USDC, one to deposit it.
              </p>
              <Button
                data-testid="hl-deposit"
                disabled={busy || !deposit || Boolean(depositError)}
                onClick={() => run("Deposit sent", () => actions.open.mutateAsync(deposit))}
              >
                <Wallet className="mr-2 h-4 w-4" aria-hidden />
                {actions.open.isPending ? "Working" : "Deposit"}
              </Button>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Move USDC"
              description="A deposit arrives on the perp side. Move it to spot to buy and hold assets."
            />
            <div className="space-y-3 p-4 pt-0">
              <Segmented
                label="Direction"
                value={moveDir}
                onChange={setMoveDir}
                options={[
                  { value: "spot", label: "To spot" },
                  { value: "perp", label: "To perp" },
                ]}
              />
              <input
                className={INPUT_CLASS}
                data-testid="hl-move-amount"
                inputMode="decimal"
                placeholder="0.00"
                value={moveAmount}
                onChange={(e) => setMoveAmount(e.target.value)}
              />
              <Button
                variant="secondary"
                data-testid="hl-move"
                disabled={busy || !Number(moveAmount)}
                onClick={() =>
                  run("USDC moved", () =>
                    actions.move.mutateAsync({
                      amount: moveAmount,
                      toPerp: moveDir === "perp",
                    }),
                  )
                }
              >
                <ArrowLeftRight className="mr-2 h-4 w-4" aria-hidden />
                {actions.move.isPending ? "Signing" : "Move"}
              </Button>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Withdraw to your Rift wallet"
              description="Signature only, no gas. Hyperliquid charges 1 USDC and takes a few minutes."
            />
            <div className="space-y-3 p-4 pt-0">
              <input
                className={INPUT_CLASS}
                data-testid="hl-withdraw-amount"
                inputMode="decimal"
                placeholder="0.00"
                value={withdrawAmount}
                onChange={(e) => setWithdrawAmount(e.target.value)}
              />
              <p className="text-[12px] text-muted-foreground">
                Goes to {shortHash(owner, 8, 6)}, your Rift wallet.
              </p>
              <Button
                variant="secondary"
                data-testid="hl-withdraw"
                disabled={busy || !Number(withdrawAmount)}
                onClick={() =>
                  run("Withdrawal requested", () => actions.withdraw.mutateAsync(withdrawAmount))
                }
              >
                {actions.withdraw.isPending ? "Signing" : "Withdraw"}
              </Button>
            </div>
          </Card>

          {/* Removing the key is removing the only way to reach the balance, so
              it is offered only once the account reads empty. The check is on
              live balances, not on a warning, because a warning is something a
              person can click through. */}
          {isEmpty && (
            <Card>
              <CardHeader
                title="Remove this trading key"
                description="Your account reads empty, so the key can go. Anything sent to the trading address afterwards is unreachable."
              />
              <div className="p-4 pt-0">
                {confirmForget ? (
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      data-testid="hl-forget-confirm"
                      disabled={busy}
                      onClick={() =>
                        run("Trading key removed", async () => {
                          await actions.forget.mutateAsync();
                          setConfirmForget(false);
                        })
                      }
                    >
                      Yes, remove it
                    </Button>
                    <Button variant="ghost" onClick={() => setConfirmForget(false)}>
                      Keep it
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="secondary"
                    data-testid="hl-forget"
                    disabled={busy}
                    onClick={() => setConfirmForget(true)}
                  >
                    Remove from this device
                  </Button>
                )}
              </div>
            </Card>
          )}
        </>
      )}
    </Page>
  );
}
