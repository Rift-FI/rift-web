import { useNavigate } from "react-router";
import { useState, useEffect } from "react";
import { motion } from "motion/react";
import { SlCheck } from "react-icons/sl";
import RiftLoader from "@/components/ui/rift-loader";
import { FiChevronRight } from "react-icons/fi";
import { IoNotificationsOutline } from "react-icons/io5";
import { DollarSign } from "lucide-react";
import useAnalytics from "@/hooks/use-analytics";
import { useFlow } from "../context";
import { useNotifications } from "@/contexts/NotificationContext";
import ActionButton from "@/components/ui/action-button";
import { PosterTitle, MicroLabel, Emphasis } from "@/v2/ui/brand";
import { toast } from "sonner";
import rift from "@/lib/rift";
import useDesktopDetection from "@/hooks/use-desktop-detection";
import PasskeySetup from "@/components/passkey/passkey-setup";
import useWalletStatus from "@/hooks/wallet/use-wallet-status";
import { useMyHandle } from "@/hooks/data/use-username";
import HandleClaimForm from "@/v2/pages/profile/handle-claim-form";
import { dismissHandlePrompt } from "@/v2/shell/handle-prompt-state";

import { landingPath } from "@/lib/afterAuth";
export default function Created() {
  const { signInMutation, signUpMutation } = useFlow();
  const loading = signInMutation?.isPending || signUpMutation?.isPending;
  const error = signInMutation?.error || signUpMutation?.error;
  const { logEvent } = useAnalytics();
  const { enableNotifications, isLoading: notifLoading } = useNotifications();
  const [notificationAsked, setNotificationAsked] = useState(false);
  const isDesktop = useDesktopDetection();
  // New accounts have no wallet until their first passkey is registered
  // (spec §2c) — the setup screen is the next step of onboarding.
  const { data: walletStatus } = useWalletStatus(!loading && !error);
  const [passkeyDone, setPasskeyDone] = useState(false);
  const needsPasskey = !loading && !error && walletStatus?.needsPasskeySetup === true && !passkeyDone;
  // Then the username, before the notification ask: it is the one thing a new
  // account needs from the person, and asking here is the only moment they
  // have nothing else to do.
  const { data: myHandle } = useMyHandle();
  const [handleDone, setHandleDone] = useState(false);
  const needsHandle =
    !loading && !error && !needsPasskey && !handleDone && !!myHandle && !myHandle.username;

  const navigate = useNavigate();

  // Referrer is now saved immediately after signup in the signup step itself
  // (code.tsx, email-code.tsx, username-password.tsx)

  const handleBuyUSDC = () => {
    logEvent("WALLET_CREATED");
    logEvent("ONBOARDING_BUY_USDC_CLICKED");
    navigate("/app/add-funds");
  };

  const handleSkipToHome = () => {
    logEvent("WALLET_CREATED");
    logEvent("ONBOARDING_SKIP_TO_HOME");
    navigate(landingPath());
  };

  const handleEnableNotifications = async () => {
    setNotificationAsked(true);
    const result = await enableNotifications();

    if (result.success) {
      toast.success("🔔 Notifications enabled!", {
        description: "You'll receive updates about your transactions",
      });
      logEvent("NOTIFICATIONS_ENABLED_ONBOARDING");
    } else {
      toast.error("Couldn't enable notifications", {
        description:
          result.error || "You can enable them later in Profile settings",
      });
    }
  };

  const handleSkipNotifications = () => {
    setNotificationAsked(true);
    logEvent("NOTIFICATIONS_SKIPPED_ONBOARDING");
  };

  if (needsPasskey) {
    return (
      <div className={`w-full h-full flex items-center justify-center ${isDesktop ? "p-8" : "p-5"}`}>
        <PasskeySetup status={walletStatus} onDone={() => setPasskeyDone(true)} />
      </div>
    );
  }

  if (needsHandle) {
    return (
      <div className={`w-full h-full flex items-center justify-center ${isDesktop ? "p-8" : "p-5"}`}>
        <div
          className={`w-full ${isDesktop ? "max-w-md bg-card rounded-2xl shadow-lg border border-hairline px-8 py-8" : ""}`}
          data-testid="onboarding-handle-step"
        >
          <SlCheck className="text-3xl text-success" />
          <h2 className="mt-3 font-display text-[22px] font-extrabold tracking-[-0.02em] text-ink">Pick your username</h2>
          <p className="mt-1 mb-4 text-[13.5px] text-ink-3">People send you money with your username.</p>
          <HandleClaimForm
            suggestions={myHandle?.suggestions}
            autoFocus={isDesktop}
            cta="Continue"
            onClaimed={() => {
              logEvent("ONBOARDING_HANDLE_CLAIMED");
              setHandleDone(true);
            }}
            footer={
              <button
                onClick={() => {
                  logEvent("ONBOARDING_HANDLE_SKIPPED");
                  /*
                    Record the dismissal, or the shell's own prompt opens the
                    moment this flow reaches /app - asking the same question
                    twice about three seconds apart, which is exactly the nag
                    the session-scoped dismissal exists to prevent. This step
                    lives under /auth, outside ConsoleShell, so nothing else
                    writes the key for us.
                  */
                  dismissHandlePrompt();
                  setHandleDone(true);
                }}
                data-testid="onboarding-handle-skip"
                className="rounded-md px-2 py-1.5 text-[13px] font-medium text-ink-3 transition-colors hover:text-ink"
              >
                Skip for now
              </button>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className={`w-full h-full ${isDesktop ? "flex items-center justify-center p-8" : ""}`}>
      <motion.div
        initial={{ x: 4, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        transition={{ duration: 0.2, ease: "easeInOut" }}
        className={`flex flex-col items-center justify-between w-full h-full ${isDesktop ? "max-w-xl bg-card rounded-2xl shadow-lg border border-hairline h-auto min-h-[480px] px-12 py-10" : "p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"}`}
      >
        <div />
        <div className={`w-full flex flex-col items-center justify-center ${isDesktop ? "py-4" : "p-5"}`}>
          {loading ? (
            <WalletCreating />
          ) : (
            <>{error ? <WalletCreationFailed /> : <WalletCreated />}</>
          )}
        </div>

        <div className={`flex flex-col items-center justify-center w-full gap-3 ${isDesktop ? "max-w-sm" : ""}`}>
          {!loading && !error && !notificationAsked && (
            <>
              <div className="w-full bg-violet-soft rounded-3xl p-4 mb-2">
                <div className="flex items-start gap-3">
                  <IoNotificationsOutline className="text-accent-primary text-2xl flex-shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-ink mb-1">
                      Stay updated with notifications
                    </p>
                    <p className="text-xs text-ink-2">
                      Get instant alerts for transactions, payments, and important
                      account activities
                    </p>
                  </div>
                </div>
              </div>

              <ActionButton
                onClick={handleEnableNotifications}
                disabled={notifLoading}
                className="gap-1 w-full"
              >
                {notifLoading ? "Enabling..." : "Enable Notifications"}
              </ActionButton>

              <button
                onClick={handleSkipNotifications}
                className="text-sm text-ink-3 hover:text-ink transition-colors"
              >
                Skip for now
              </button>
            </>
          )}

          {!loading && !error && notificationAsked && (
            <>
              <div className="w-full bg-lime-soft rounded-3xl p-4 mb-2">
                <div className="flex items-start gap-3">
                  <DollarSign className="text-accent-primary text-xl flex-shrink-0 mt-0.5 w-5 h-5" />
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-ink mb-1">
                      Buy your first USDC
                    </p>
                    <p className="text-xs text-ink-2">
                      Top up your account and get USDC — a digital dollar backed 1:1 by USD. Hold, spend, or send it anywhere.
                    </p>
                  </div>
                </div>
              </div>

              <ActionButton
                onClick={handleBuyUSDC}
                className="gap-1 w-full"
              >
                Buy USDC <FiChevronRight className="text-lg" />
              </ActionButton>

              <button
                onClick={handleSkipToHome}
                className="text-sm text-ink-3 hover:text-ink transition-colors"
              >
                I'll do this later
              </button>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
}

function WalletCreated() {
  return (
    <div className="w-full flex flex-col items-center text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-lime-soft">
        <SlCheck className="text-3xl text-success" />
      </span>
      <MicroLabel className="mt-4">All set</MicroLabel>
      <PosterTitle size="display-m" as="p" className="mt-2 text-ink">
        You&apos;re <Emphasis mark="squiggle" color="lime">in.</Emphasis>
      </PosterTitle>
      <p className="text-ink-3 mt-2">
        You&apos;re one step away from holding dollars.
      </p>
    </div>
  );
}

function WalletCreating() {
  return (
    <div className="w-full">
      <div className="flex items-center justify-center my-2">
        <RiftLoader message="Setting up your account..." />
      </div>

      <p className="font-display text-xl font-extrabold tracking-[-0.02em] text-center text-ink">Creating your wallet</p>

      <p className="text-ink-3 text-center">
        Doing some cryptographic magic...
      </p>
    </div>
  );
}

function WalletCreationFailed() {
  const { gotBack } = useFlow();
  return (
    <div className="w-full flex flex-col items-center justify-center text-center">
      <p className="font-display text-xl font-extrabold tracking-[-0.02em] text-ink">Wallet creation failed</p>

      <p className="text-ink-3">
        Sorry, an unexpected error occurred...
      </p>

      <button
        onClick={() => gotBack()}
        className="font-semibold text-accent-primary cursor-pointer active:scale-95 mt-4"
      >
        Go back &amp; try again
      </button>
    </div>
  );
}
