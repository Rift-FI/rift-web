/**
 * First-run username prompt.
 *
 * Mirrors the notification-email nudge: anyone signed in without a username
 * gets asked for one when they open the app. Unlike that one it is escapable —
 * a username is not a security requirement — but "Not now" only lasts the
 * session, so the next open asks again.
 *
 * Shown on the home screen only — see handle-prompt-state for why that is an
 * allow-list rather than "everywhere except Settings".
 */
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { AtSign, X } from "lucide-react";
import { useMyHandle } from "@/hooks/data/use-username";
import useWalletStatus from "@/hooks/wallet/use-wallet-status";
import { passkeySetupDeferred } from "@/lib/passkeyBlocked";
import { SpeechBubble } from "@/v2/ui/brand";
import HandleClaimForm from "@/v2/pages/profile/handle-claim-form";
import { dismissHandlePrompt, handlePromptDismissed, shouldPromptForHandle } from "./handle-prompt-state";

export default function HandlePrompt({ enabled = true }: { enabled?: boolean }) {
  const location = useLocation();
  const { data, isLoading } = useMyHandle();
  const { data: wallet } = useWalletStatus();
  const [dismissed, setDismissed] = useState(() => handlePromptDismissed());
  const [claimed, setClaimed] = useState(false);

  const open = shouldPromptForHandle({
    enabled,
    loading: isLoading,
    username: data ? data.username ?? null : undefined,
    // Deferred counts as "not on screen". needsPasskeySetup stays true for
    // somebody who tapped "View my account for now" in a webview that cannot
    // make passkeys - PasskeySetupGate stops rendering, so suppressing on the
    // raw flag would leave that cohort never asked for a username at all.
    needsPasskeySetup: wallet?.needsPasskeySetup === true && !passkeySetupDeferred(),
    dismissed,
    claimed,
    pathname: location.pathname,
  });

  // Escape closes it. It claims aria-modal, so it owes the keyboard an exit;
  // the email gate has none because that one is not dismissible at all.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  function close() {
    dismissHandlePrompt();
    setDismissed(true);
  }

  return (
    <div
      className="fixed inset-0 z-[55] flex items-end justify-center overflow-y-auto overscroll-contain bg-midnight/70 backdrop-blur-[8px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="handle-prompt-title"
      data-testid="handle-prompt"
      onMouseDown={(e) => {
        // Backdrop only: a mousedown that started inside the card is a drag,
        // not a dismissal.
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="my-auto w-full max-w-[420px] flex-shrink-0 rounded-t-[36px] border border-hairline bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-modal sm:rounded-3xl sm:p-6 sm:pb-6">
        <span aria-hidden="true" className="mx-auto mb-4 block h-1 w-10 rounded-full bg-ink/20 sm:hidden" />
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-violet-soft">
            <AtSign className="h-4 w-4 text-accent-primary" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="handle-prompt-title" className="font-display text-[22px] font-bold leading-tight tracking-[-0.02em] text-ink">
              Pick your username
            </h2>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Not now"
            data-testid="handle-prompt-close"
            className="-mr-1 -mt-1 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-surface-subtle hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <SpeechBubble tail="top-left" className="mt-3">
          People pay you by your @name.
        </SpeechBubble>

        <div className="mt-4">
          {/*
            No autoFocus. This opens by itself the moment the app does, and
            focusing the input there throws up the keyboard on a phone before
            the person has read what they are being asked.
          */}
          <HandleClaimForm
            suggestions={data?.suggestions}
            onClaimed={() => setClaimed(true)}
            footer={
              <button
                type="button"
                onClick={close}
                data-testid="handle-prompt-later"
                className="rounded-md px-2 py-1.5 text-[13px] font-medium text-ink-3 transition-colors hover:text-ink"
              >
                Not now
              </button>
            }
          />
        </div>
      </div>
    </div>
  );
}
