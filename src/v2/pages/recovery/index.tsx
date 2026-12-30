import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { ChevronRight, Loader2, ShieldCheck } from "lucide-react";
import { Button, Card, Page, PageHeader, SkeletonRows, StatusPill } from "@/v2/ui";
import { chainLabel } from "@/lib/passkeyUtils";
import { OPEN_CASE, enableRecovery, recoveryErrorMessage, useInvalidateRecovery, useRecovery } from "@/v2/lib/walletRecovery";
import { StopRecoveryCard } from "./shared";

/**
 * Settings → Security → Wallet recovery.
 *
 * Recovery is for losing EVERY passkey. Turning it on adds Rift's recovery
 * guardian to the wallet (one passkey approval). A recovery then needs a
 * code to the account's email/phone, an identity check and a new passkey,
 * and takes about 3.5 days, with the owner told at every step.
 */
export default function WalletRecoverySettings() {
  const { data, isLoading, error } = useRecovery({ poll: true });
  const invalidate = useInvalidateRecovery();
  const [enabling, setEnabling] = useState(false);
  const open = data?.case && OPEN_CASE.includes(data.case.status) ? data.case : null;

  const onEnable = async () => {
    setEnabling(true);
    try {
      await enableRecovery();
      toast.success("Recovery is on");
      invalidate();
    } catch (e: any) {
      toast.error(recoveryErrorMessage(e));
    } finally {
      setEnabling(false);
    }
  };

  const deployed = (data?.chains ?? []).filter((c) => c.deployed);

  return (
    <Page width="narrow">
      <PageHeader back="/app/settings/security/passkeys" title="Wallet recovery" />
      <div className="space-y-5">
        <p className="text-[15px] leading-relaxed text-ink-2">
          If you lose every passkey, you can get your wallet back with a code to your email or phone and an ID
          check. It takes about {data?.graceDays ? `${data.graceDays} days and ${data.vetoWindowHours ?? 12} hours` : "3.5 days"}, and we
          tell you at every step, so nobody can do it quietly.
        </p>

        {open && <StopRecoveryCard c={open} onDone={invalidate} />}

        <Card className="p-5" data-testid="recovery-status">
          {isLoading ? (
            <SkeletonRows rows={2} />
          ) : error ? (
            <p className="text-[14px] text-danger" role="alert">
              {recoveryErrorMessage(error)}
            </p>
          ) : !data?.available ? (
            <p className="text-[14px] text-ink-2">Wallet recovery isn't available yet.</p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-violet-soft text-accent-primary">
                    <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <p className="text-[16px] font-semibold text-ink">Recovery</p>
                </div>
                <StatusPill status={data.enabled ? "succeeded" : "neutral"} label={data.enabled ? "On" : "Off"} />
              </div>
              {deployed.length > 0 && (
                <ul className="mt-4 divide-y divide-hairline rounded-2xl border border-hairline text-[14px]">
                  {deployed.map((c) => (
                    <li key={c.chainId} className="flex items-center justify-between px-4 py-3">
                      <span className="text-ink">{chainLabel(c.chainId)}</span>
                      <span className={c.enabled ? "text-ink" : "text-ink-3"}>{c.enabled ? "Protected" : "Not yet"}</span>
                    </li>
                  ))}
                </ul>
              )}
              {!data.enabled && (
                <>
                  <p className="mt-4 text-[14px] leading-relaxed text-ink-2">
                    Turn it on now. You'll approve once with your passkey. It also switches on by itself the next time you send.
                  </p>
                  <Button size="lg" block className="mt-4" onClick={onEnable} disabled={enabling} data-testid="recovery-enable">
                    {enabling && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    Turn on recovery
                  </Button>
                </>
              )}
            </>
          )}
        </Card>

        {data?.available && !open && (
          <Link
            to="/app/recovery"
            className="flex items-center justify-between rounded-3xl border border-hairline bg-card px-5 py-4 text-[15px] font-semibold text-ink hover:bg-surface-subtle"
            data-testid="recovery-lost-link"
          >
            Lost all your passkeys? Recover your wallet
            <ChevronRight className="h-4 w-4 text-ink-3" aria-hidden="true" />
          </Link>
        )}
      </div>
    </Page>
  );
}
