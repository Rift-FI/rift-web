import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import PasskeySetup from "./passkey-setup";
import useWalletStatus, { WALLET_STATUS_KEY } from "@/hooks/wallet/use-wallet-status";
import { PASSKEY_SETUP_REQUIRED_EVENT } from "@/lib/nonCustodial";
import {
  deferPasskeySetup,
  isPasskeyBlocked,
  passkeySetupDeferred,
  passkeysUnavailableHere,
} from "@/lib/passkeyBlocked";

/**
 * Mandatory passkey setup gate, mounted in the authenticated shells.
 *
 * Opens when /v1/wallet/status (or the login response's walletStatus)
 * says `needsPasskeySetup`, or when any signing route answers
 * 409 PASSKEY_SETUP_REQUIRED.
 *
 * Dismissible only once we know this browser cannot create a passkey (no
 * WebAuthn at all, or a previous unfixable failure) — see lib/passkeyBlocked
 * for why holding it open costs those people their balance and buys no
 * safety. Trying to move money raises PASSKEY_SETUP_REQUIRED again, which
 * clears the deferral and puts the ask back.
 */
export default function PasskeySetupGate() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: status } = useWalletStatus();
  const [forced, setForced] = useState(false);
  const [done, setDone] = useState(false);
  const [deferred, setDeferred] = useState(() => passkeySetupDeferred());
  // Not state: both answers are fixed for the life of the tab.
  const canEscape = passkeysUnavailableHere() || isPasskeyBlocked();

  useEffect(() => {
    const open = () => {
      setDone(false);
      setForced(true);
      setDeferred(false); // they just tried to do something that needs it
      queryClient.invalidateQueries({ queryKey: WALLET_STATUS_KEY });
    };
    window.addEventListener(PASSKEY_SETUP_REQUIRED_EVENT, open);
    return () => window.removeEventListener(PASSKEY_SETUP_REQUIRED_EVENT, open);
  }, [queryClient]);

  const show = !done && !deferred && (forced || status?.needsPasskeySetup === true);
  if (!show) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-midnight/70 backdrop-blur-[8px] p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Secure your wallet with a passkey"
    >
      <div className="flex w-full flex-col items-center gap-3">
        <PasskeySetup
          status={status}
          onDone={() => {
            setForced(false);
            setDone(true);
          }}
          // No email or phone on the account: no code can be sent, so step
          // aside (money still can't move) and open Support to add one.
          onContactSupport={() => {
            deferPasskeySetup();
            setDeferred(true);
            setForced(false);
            navigate("/app/support");
          }}
        />
        {canEscape ? (
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                deferPasskeySetup();
                setDeferred(true);
              }}
              className="rounded-full border border-hairline-strong bg-surface-subtle px-4 py-2 text-[14px] font-semibold text-ink transition-colors hover:bg-surface"
            >
              View my account for now
            </button>
            <p className="text-center text-[12px] text-cream/70">
              You can look around, but you will not be able to send money until a passkey is set up.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
