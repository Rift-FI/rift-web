import { useEffect } from "react";
import { useNavigate, useParams } from "react-router";
import { Loader2 } from "lucide-react";
import { Blob, MicroLabel } from "@/v2/ui/brand";

/**
 * Smart invite link: wallet.riftfi.com/r/:code
 *
 * This is the single URL a user shares from Settings → Invite friends. What
 * happens when someone opens it depends on where they open it:
 *
 *  - Android, app installed → the OS opens the app via the verified app-link
 *    (see mobile app.json intentFilters for wallet.riftfi.com) BEFORE this
 *    page ever loads. The app reads the code from the link itself.
 *  - Android, app NOT installed → the browser loads this page; we hand the
 *    code to the Play Store through the Install Referrer so it survives the
 *    install and the app can read it on first launch.
 *  - iOS / desktop → stay on the web wallet; stash the code and send them to
 *    onboarding, which already applies `pending_referrer` on sign-up.
 *
 * Either way the referrer is captured automatically — the user never types a
 * code. We always stash it in localStorage first so nothing is lost if the
 * redirect is slow or blocked.
 */
const ANDROID_PACKAGE = "xyz.riftfi.wallet";

function isAndroid(): boolean {
  return typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);
}

export default function Invite() {
  const { code } = useParams();
  const navigate = useNavigate();

  useEffect(() => {
    // Referral codes are 8-char alphanumeric (rand_string(8).toUpperCase() on
    // the backend). Normalise defensively and cap length.
    const clean = (code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);

    if (clean) {
      try {
        localStorage.setItem("pending_referrer", clean);
      } catch {
        /* storage disabled — the ?referrer= fallback below still carries it */
      }
    }

    if (clean && isAndroid()) {
      // App not installed (an installed app would have opened before this ran).
      // The Install Referrer survives the Play Store install; the app parses
      // `code=` out of it on first launch.
      const referrer = encodeURIComponent(`code=${clean}`);
      window.location.replace(
        `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}&referrer=${referrer}`,
      );
      return;
    }

    // iOS / desktop → web onboarding. Pass the code on the URL too so the
    // existing start.tsx handler picks it up even if storage was blocked.
    navigate(clean ? `/auth?referrer=${encodeURIComponent(clean)}` : "/auth", { replace: true });
  }, [code, navigate]);

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-canvas px-6 text-center">
      <Blob color="lime" variant={1} size={340} className="absolute -left-24 -top-24" opacity={0.16} />
      <Blob color="violet" variant={3} size={300} className="absolute -bottom-24 -right-24" opacity={0.16} />
      <div className="relative z-10 flex flex-col items-center gap-4">
        <div className="flex h-[72px] w-[72px] items-center justify-center rounded-2xl bg-teal-50 text-accent-secondary">
          <Loader2 className="h-[30px] w-[30px] animate-spin" aria-hidden="true" />
        </div>
        <MicroLabel>You're invited</MicroLabel>
        <p className="text-[15px] font-medium text-ink-2">Taking you to Rift…</p>
      </div>
    </div>
  );
}
