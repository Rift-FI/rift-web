import { useEffect } from "react";
import { Share2 } from "lucide-react";
import { toast } from "sonner";
import useUser from "@/hooks/data/use-user";
import useAnalytics from "@/hooks/use-analytics";
import { Button, CopyButton } from "@/v2/ui";
import { Blob, Doodle, MicroLabel } from "@/v2/ui/brand";

/**
 * Invite friends. Every user already has a unique referralCode (generated on
 * the backend at sign-up); we just surface it as a shareable smart link.
 * Attribution is captured automatically when the invitee signs up — see
 * wallet.riftfi.com/r/:code (v2/pages/invite) and the onboarding handlers that
 * apply `pending_referrer`.
 */
const INVITE_BASE = "https://wallet.riftfi.com/r/";

export function ReferralCard() {
  const { data: user } = useUser();
  const { logEvent } = useAnalytics();
  const code: string = (user as any)?.referralCode || "";
  const link = code ? `${INVITE_BASE}${code}` : "";

  useEffect(() => {
    if (code) logEvent("REFERRAL_CODE_VIEWED");
  }, [code]);

  const share = async () => {
    if (!link) return;
    const shareData = {
      title: "Join me on Rift",
      text: "Send and receive dollars, cash out to mobile money. Join me on Rift:",
      url: link,
    };
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share(shareData);
        logEvent("REFERRAL_LINK_SHARED", { method: "native" });
      } catch {
        /* user dismissed the share sheet */
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      logEvent("REFERRAL_LINK_SHARED", { method: "clipboard" });
      toast.success("Invite link copied");
    } catch {
      toast.error("Couldn't copy the link");
    }
  };

  if (!code) return null;

  return (
    <section
      aria-labelledby="settings-invite-title"
      className="relative overflow-hidden rounded-hero border-2 border-midnight bg-violet p-5 text-cream shadow-hard sm:p-6"
    >
      {/* Promo art bleeding off the top-right (original CSS/SVG, no stock). */}
      <Blob color="lime" variant={1} size={220} opacity={0.9} className="absolute -right-12 -top-16 z-0" />
      <Doodle kind="sparkle" color="cream" size={24} className="absolute right-6 top-5 z-0" />
      <Doodle kind="burst" color="cream" size={26} strokeWidth={2.5} className="absolute right-24 top-9 z-0 hidden sm:block" />

      <div className="relative z-10">
        <MicroLabel className="text-cream/70">INVITE</MicroLabel>
        <h2
          id="settings-invite-title"
          className="mt-1 font-display text-[28px] font-extrabold leading-[30px] tracking-[-0.02em] text-cream"
        >
          Invite friends.
        </h2>
        <p className="mt-2 max-w-md text-[13.5px] font-medium text-cream/80">
          Share your link. Whoever joins — on Android, iPhone or the web — is linked to you automatically.
        </p>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-pill border border-hairline bg-card px-3.5 py-2">
            <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink">{link}</span>
            <span onClick={() => logEvent("REFERRAL_LINK_COPIED")}>
              <CopyButton value={link} label="Copy invite link" />
            </span>
          </div>
          <Button onClick={share} className="flex-shrink-0">
            <Share2 className="h-4 w-4" />
            Share invite
          </Button>
        </div>
      </div>
    </section>
  );
}

export default ReferralCard;
