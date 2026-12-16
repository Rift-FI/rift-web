import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import posthog from "posthog-js";
import { MonitorSmartphone, BadgeCheck, Check, ChevronRight, FileDown, KeyRound, LogOut, Pencil, Store, Wallet, X } from "lucide-react";
import { StatementSheet } from "@/v2/pages/statements/statement-sheet";
import { IdentitySheet } from "@/v2/pages/kyc/identity-sheet";
import { BeneficiariesCard } from "./beneficiaries";
import HandleCard from "./handle-card";
import { ReferralCard } from "./referral-card";
import useKYCStatus from "@/hooks/data/use-kyc-status";
import useUser from "@/hooks/data/use-user";
import useUpdateUser from "@/hooks/data/use-update-user";
import { useMyHandle } from "@/hooks/data/use-username";
import { UserAvatar, parseConfig } from "@/v2/ui/avatar";
import { AvatarCustomizer } from "@/v2/ui/avatar-customizer";
import useAnalytics from "@/hooks/use-analytics";
import PaymentAccountSetup from "@/components/ui/payment-account-setup";
import { Button, INPUT_CLASS, Page, PageHeader, StatusPill } from "@/v2/ui";
import { AddressDisplay, Blob, MascotSlot, MicroLabel } from "@/v2/ui/brand";
import { clearStorageForSignOut } from "@/v2/lib/sign-out";

/**
 * Settings: a profile hero, a grid of quick actions (the things people reach
 * for — payouts, identity, partners, security, statements), then the richer
 * cards (public @name, saved recipients, invites). Laid out wide and tiled so
 * it reads as a dashboard instead of one long narrow column.
 */
export default function Settings() {
  const navigate = useNavigate();
  const { logEvent } = useAnalytics();
  const { data: user, isLoading: userLoading } = useUser();
  const updateUserMutation = useUpdateUser();
  const { data: myHandle } = useMyHandle();
  const [showPaymentSetup, setShowPaymentSetup] = useState(false);
  const [statementOpen, setStatementOpen] = useState(false);
  const [identityOpen, setIdentityOpen] = useState(false);
  const kyc = useKYCStatus();
  const [displayName, setDisplayName] = useState("");
  const [isEditingName, setIsEditingName] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);

  useEffect(() => {
    logEvent("PAGE_VISIT_PROFILE");
  }, []);

  const userDisplayName: string | undefined = user?.displayName || user?.display_name;
  useEffect(() => {
    if (userDisplayName && !isEditingName) setDisplayName(userDisplayName);
  }, [userDisplayName]);

  const paymentAccountRaw = user?.paymentAccount || user?.payment_account;
  const paymentAccountLabel = (() => {
    if (!paymentAccountRaw) return null;
    try {
      const account = JSON.parse(paymentAccountRaw);
      return `${account.institution} · ${account.accountIdentifier}`;
    } catch {
      return "Configured";
    }
  })();
  const walletAddress: string = (user as any)?.evmAddress || (user as any)?.address || localStorage.getItem("address") || "";
  const signInContact = user?.email || user?.phoneNumber || user?.externalId || "";
  const kycLabel = kyc.isLoading ? "Checking…" : kyc.isKYCVerified ? "All set" : kyc.isUnderReview ? "Under review" : "Not verified";
  // When verified, a bare word badge reads flat — show a brand tick instead
  // (same lime disc + midnight check as the "on Rift" mark), keeping the
  // accessible "Verified" label for screen readers.
  const kycBadge = kyc.isLoading ? undefined : kyc.isKYCVerified ? (
    <span
      className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-midnight bg-accent-solid text-on-accent"
      role="img"
      aria-label="Verified"
      title="Verified"
    >
      <Check className="h-3.5 w-3.5" aria-hidden="true" />
    </span>
  ) : (
    <StatusPill status={kyc.isUnderReview ? "processing" : "expired"} label={kyc.isUnderReview ? "Review" : "Not set"} />
  );

  const handleUpdatePaymentAccount = async (paymentAccount: string) => {
    try {
      await updateUserMutation.mutateAsync({ paymentAccount });
      toast.success("Withdrawal account updated");
    } catch {
      toast.error("Failed to update withdrawal account");
    }
  };

  const handleUpdateDisplayName = async () => {
    if (!displayName.trim()) {
      toast.error("Business name cannot be empty");
      return;
    }
    try {
      await updateUserMutation.mutateAsync({ displayName: displayName.trim() });
      setIsEditingName(false);
      toast.success("Business name updated");
    } catch {
      toast.error("Failed to update business name");
    }
  };

  const onLogOut = () => {
    logEvent("SIGN_OUT", { reason: "manual_logout" });
    posthog.reset();
    clearStorageForSignOut();
    navigate("/auth");
  };

  const avatarSeed = myHandle?.username || walletAddress || "rift";
  const storedAvatar = parseConfig((user as any)?.avatarConfig ?? (user as any)?.avatar_config);

  return (
    <Page width="default">
      <PageHeader title="Settings" />

      <div className="space-y-8">
        {/* ── Profile hero (cream takeover) ──────────────────────────── */}
        <section className="relative overflow-hidden rounded-hero border-2 border-midnight bg-cream p-5 text-midnight shadow-hard sm:p-6">
          {/* Decorative lime blob bleeding off the right, behind the mascot. */}
          <Blob color="lime" variant={2} size={280} opacity={0.5} className="absolute -right-12 -top-20 z-0" />
          {/* Crown mascot breaking out top-right (settings pose, smug). */}
          <div className="pointer-events-none absolute right-4 top-4 z-10 hidden sm:block">
            <MascotSlot pose="settings" size={104} />
          </div>

          <div className="relative z-10 sm:pr-32">
            <MicroLabel className="text-midnight/60">YOUR ACCOUNT</MicroLabel>

            <div className="mt-3 flex min-w-0 items-start gap-4">
              <button
                type="button"
                onClick={() => setAvatarOpen(true)}
                aria-label="Customise your avatar"
                className="group relative flex-shrink-0 cursor-pointer rounded-full"
              >
                <UserAvatar seed={avatarSeed} config={storedAvatar} displayName={userDisplayName} size={56} />
                <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-midnight bg-accent-solid text-on-accent shadow-hard transition-transform group-hover:scale-105">
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                </span>
              </button>
              <div className="min-w-0 flex-1">
                {isEditingName ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleUpdateDisplayName()}
                      placeholder="Your business name"
                      aria-label="Business name"
                      className={`${INPUT_CLASS} !h-10`}
                      autoFocus
                    />
                    <Button onClick={handleUpdateDisplayName} disabled={updateUserMutation.isPending} aria-label="Save name">
                      <Check className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="secondary"
                      aria-label="Cancel"
                      onClick={() => {
                        setIsEditingName(false);
                        setDisplayName(userDisplayName || "");
                      }}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate font-display text-[24px] font-extrabold leading-tight tracking-[-0.02em] text-midnight">
                        {userLoading ? "…" : userDisplayName || "Your business"}
                      </h2>
                      <button
                        type="button"
                        aria-label="Edit business name"
                        onClick={() => setIsEditingName(true)}
                        className="flex-shrink-0 rounded-full p-1 text-midnight/40 transition-colors hover:bg-midnight/5 hover:text-midnight cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      {kycBadge}
                    </div>
                    <p className="mt-0.5 truncate text-[13px] text-midnight/60">{signInContact || "No sign-in on file"}</p>
                  </>
                )}

                {walletAddress && (
                  <div className="mt-3">
                    <AddressDisplay address={walletAddress} label="account address" />
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ── Payouts & identity ─────────────────────────────────────── */}
        <section>
          <MicroLabel as="p" className="mb-3 block px-1">PAYOUTS &amp; IDENTITY</MicroLabel>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <ActionTile
              icon={<Wallet className="h-[18px] w-[18px]" />}
              title="Payout account"
              description={paymentAccountLabel || "Add where you cash out"}
              onClick={() => setShowPaymentSetup(true)}
              badge={paymentAccountLabel ? undefined : <StatusPill status="pending" label="Not set" />}
            />
            <ActionTile
              icon={<BadgeCheck className="h-[18px] w-[18px]" />}
              title="Identity"
              description={kycLabel}
              onClick={() => !kyc.isKYCVerified && !kyc.isUnderReview && setIdentityOpen(true)}
              badge={kycBadge}
            />
            <ActionTile
              icon={<Store className="h-[18px] w-[18px]" />}
              title="Partner dashboard"
              description="Earn 0.30% of everything referrals move"
              onClick={() => navigate("/link-partner")}
            />
          </div>
        </section>

        {/* ── Security & records ─────────────────────────────────────── */}
        <section>
          <MicroLabel as="p" className="mb-3 block px-1">SECURITY &amp; RECORDS</MicroLabel>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <ActionTile
              icon={<KeyRound className="h-[18px] w-[18px]" />}
              title="Passkeys"
              description="Approve payments and recover your wallet"
              onClick={() => navigate("/app/settings/security/passkeys")}
            />
            <ActionTile
              icon={<MonitorSmartphone className="h-[18px] w-[18px]" />}
              title="Devices"
              description="Phones and computers that can move money"
              onClick={() => navigate("/app/settings/devices")}
            />
            <ActionTile
              icon={<FileDown className="h-[18px] w-[18px]" />}
              title="Statements"
              description="PDF or CSV, by email or download"
              onClick={() => setStatementOpen(true)}
            />
          </div>
        </section>

        {/* ── Public @name ───────────────────────────────────────────── */}
        <HandleCard displayName={userDisplayName} />

        {/* ── Recipients + invites ───────────────────────────────────── */}
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          <BeneficiariesCard />
          <ReferralCard />
        </div>

        <div className="flex flex-col items-start gap-3 border-t border-hairline pt-6 sm:flex-row sm:items-center sm:justify-between">
          <Button variant="secondary" onClick={onLogOut} className="!text-danger">
            <LogOut className="h-4 w-4" />
            Sign out
          </Button>
        </div>
      </div>

      <AvatarCustomizer
        open={avatarOpen}
        onClose={() => setAvatarOpen(false)}
        seed={avatarSeed}
        initialConfig={storedAvatar}
        displayName={userDisplayName}
      />
      <StatementSheet open={statementOpen} onClose={() => setStatementOpen(false)} />
      <IdentitySheet open={identityOpen} onClose={() => setIdentityOpen(false)} />
      <PaymentAccountSetup
        isOpen={showPaymentSetup}
        onClose={() => setShowPaymentSetup(false)}
        onSave={handleUpdatePaymentAccount}
        currentPaymentAccount={paymentAccountRaw}
      />
    </Page>
  );
}

function ActionTile({
  icon,
  title,
  description,
  onClick,
  badge,
}: {
  icon: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  onClick: () => void;
  badge?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex items-center gap-3 rounded-3xl border border-hairline bg-card p-4 text-left transition-[background-color,transform] duration-150 hover:bg-surface-subtle active:scale-[0.99] cursor-pointer"
    >
      <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-accent-primary">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-ink">{title}</span>
        {description && <span className="block truncate text-[12.5px] text-ink-3">{description}</span>}
      </span>
      {badge ? (
        <span className="flex-shrink-0">{badge}</span>
      ) : (
        <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3 transition-colors group-hover:text-ink-2" aria-hidden="true" />
      )}
    </button>
  );
}
