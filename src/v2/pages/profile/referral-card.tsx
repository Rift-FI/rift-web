import { useEffect, useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";
import { toast } from "sonner";
import useUser from "@/hooks/data/use-user";
import useAnalytics from "@/hooks/use-analytics";
import { Button } from "@/v2/ui";

/**
 * Invite friends. Every user already has a unique referralCode (generated on
 * the backend at sign-up); we just surface it as a shareable smart link.
 * Attribution is captured automatically when the invitee signs up — see
 * wallet.riftfi.com/r/:code (v2/pages/invite) and the onboarding handlers that
 * apply `pending_referrer`.
 *
 * Brand v3: the Rift teal "background" card (#0A5B6B) with light text and a lime
 * CTA — no cream, no outline/shadow, no blob/sparkle. Matches mobile InviteCard.
 */
const INVITE_BASE = "https://wallet.riftfi.com/r/";

/* Rift "background" palette, shared with mobile InviteCard. */
const RIFT_BG = "#0A5B6B";
const CTA = "#B8F24A";
const CTA_INK = "#131417";

export function ReferralCard() {
  const { data: user } = useUser();
  const { logEvent } = useAnalytics();
  const code: string = (user as any)?.referralCode || "";
  const link = code ? `${INVITE_BASE}${code}` : "";
  const [copied, setCopied] = useState(false);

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

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      logEvent("REFERRAL_LINK_COPIED");
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy the link");
    }
  };

  if (!code) return null;

  return (
    <section
      aria-labelledby="settings-invite-title"
      className="rounded-hero p-5 sm:p-6"
      style={{ backgroundColor: RIFT_BG }}
    >
      <h2
        id="settings-invite-title"
        className="font-display text-[22px] font-extrabold leading-[26px] tracking-[-0.02em] text-[#EAF2F1]"
      >
        Invite friends
      </h2>
      <p className="mt-1 max-w-md text-[13.5px] leading-[19px] text-[#EAF2F1]/75">
        Share your link. Whoever joins — Android, iPhone or web — is linked to you automatically.
      </p>

      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-2xl border border-[#EAF2F1]/20 bg-[#EAF2F1]/[0.12] px-3.5 py-2.5">
          <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-[#EAF2F1]">{link}</span>
          <button
            type="button"
            aria-label={copied ? "Copied" : "Copy invite link"}
            onClick={copy}
            className="inline-flex h-7 w-7 flex-shrink-0 cursor-pointer items-center justify-center rounded-full text-[#EAF2F1] transition-colors hover:bg-[#EAF2F1]/[0.12]"
          >
            {copied ? <Check className="h-3.5 w-3.5" style={{ color: CTA }} /> : <Copy className="h-3.5 w-3.5" />}
          </button>
        </div>
        <Button
          onClick={share}
          className="flex-shrink-0 hover:opacity-90"
          style={{ backgroundColor: CTA, color: CTA_INK }}
        >
          <Share2 className="h-4 w-4" />
          Share invite
        </Button>
      </div>
    </section>
  );
}

export default ReferralCard;
