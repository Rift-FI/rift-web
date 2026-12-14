import { useEffect } from "react";
import { Share2 } from "lucide-react";
import { toast } from "sonner";
import useUser from "@/hooks/data/use-user";
import useAnalytics from "@/hooks/use-analytics";
import { Button, Card, CopyButton } from "@/v2/ui";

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
    <Card aria-labelledby="settings-invite-title">
      <div className="border-b border-hairline px-5 py-4">
        <h2 id="settings-invite-title" className="text-[15px] font-semibold text-ink">
          Invite friends
        </h2>
        <p className="mt-0.5 text-[13px] text-ink-3">
          Share your link. Whoever joins — on Android, iPhone or the web — is linked to you automatically.
        </p>
      </div>
      <div className="flex flex-col gap-3 px-5 py-4">
        <div className="flex items-center gap-2 rounded-lg border border-hairline bg-surface-subtle px-3 py-2.5">
          <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink">{link}</span>
          <span onClick={() => logEvent("REFERRAL_LINK_COPIED")}>
            <CopyButton value={link} label="Copy invite link" />
          </span>
        </div>
        <Button onClick={share} className="w-full sm:w-auto">
          <Share2 className="h-4 w-4" />
          Share invite
        </Button>
      </div>
    </Card>
  );
}

export default ReferralCard;
