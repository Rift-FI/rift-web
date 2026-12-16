/**
 * WalletConnect Connection Modal
 * User picks a chain, then we pair with the DApp.
 */

import { useState } from "react";
import { motion } from "motion/react";
import { Button } from "@/v2/ui";
import { useWalletConnect } from "@/hooks/walletconnect/use-walletconnect";
import {
  WC_SUPPORTED_CHAINS,
  type WCSupportedChain,
} from "@/lib/walletconnect";
import { toast } from "sonner";
import { Globe, Check, X, ChevronDown, Loader2 } from "lucide-react";

interface ConnectionRequestModalProps {
  uri: string;
  isOpen: boolean;
  onClose: () => void;
}

export default function ConnectionRequestModal({
  uri,
  isOpen,
  onClose,
}: ConnectionRequestModalProps) {
  const [selectedChain, setSelectedChain] = useState<WCSupportedChain>("BASE");
  const [showChainPicker, setShowChainPicker] = useState(false);
  const { pairWithDApp, isPairing } = useWalletConnect();

  const selectedChainInfo = WC_SUPPORTED_CHAINS.find(
    (c) => c.value === selectedChain
  );

  const handleConnect = async () => {
    const token = localStorage.getItem("token");
    if (!token) {
      toast.error("Please log in first");
      return;
    }

    const result = await pairWithDApp(uri, selectedChain, token);
    if (result.success) {
      onClose();
    }
  };

  if (!isOpen) return null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-midnight/70 p-0 backdrop-blur-[8px] sm:items-center sm:p-4"
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0, y: 20 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.95, opacity: 0, y: 20 }}
        className="relative w-full max-w-sm rounded-t-hero border border-hairline bg-card p-6 shadow-modal sm:rounded-3xl"
      >
        {/* Header */}
        <div className="mb-5 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-violet-soft text-accent-primary">
            <Globe className="h-7 w-7" />
          </div>
          <h2 className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink">
            Connect to app
          </h2>
          <p className="mt-1 text-[14px] text-ink-3">
            Choose the network you want to use with this app
          </p>
        </div>

        {/* Chain selector */}
        <div className="mb-5">
          <p className="mb-2 text-[12px] font-medium text-ink-2">Network</p>
          <button
            onClick={() => setShowChainPicker(!showChainPicker)}
            className="flex w-full items-center justify-between rounded-2xl border border-hairline-strong bg-surface-subtle p-3.5 transition-colors hover:bg-surface cursor-pointer"
          >
            <span className="text-[14px] font-semibold text-ink">
              {selectedChainInfo?.label || selectedChain}
            </span>
            <ChevronDown
              className={`h-4 w-4 text-ink-3 transition-transform ${showChainPicker ? "rotate-180" : ""}`}
            />
          </button>

          {showChainPicker && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              className="mt-2 max-h-48 overflow-hidden overflow-y-auto rounded-2xl border border-hairline bg-card"
            >
              {WC_SUPPORTED_CHAINS.map((chain) => (
                <button
                  key={chain.value}
                  onClick={() => {
                    setSelectedChain(chain.value);
                    setShowChainPicker(false);
                  }}
                  className={`flex w-full items-center justify-between px-4 py-3 text-[14px] transition-colors cursor-pointer ${
                    chain.value === selectedChain
                      ? "bg-violet-soft font-semibold text-accent-primary"
                      : "text-ink hover:bg-surface-subtle"
                  }`}
                >
                  <span>{chain.label}</span>
                  {chain.value === selectedChain && <Check className="h-4 w-4" />}
                </button>
              ))}
            </motion.div>
          )}
        </div>

        {/* Info */}
        <div className="mb-5 rounded-2xl bg-surface-subtle p-3">
          <p className="text-[12.5px] leading-relaxed text-ink-2">
            The app will use your Rift smart wallet on {selectedChainInfo?.label}. All transactions are
            signed automatically — no extra approvals needed.
          </p>
        </div>

        {/* Actions */}
        <div className="flex gap-3">
          <Button onClick={onClose} variant="secondary" size="lg" className="flex-1" disabled={isPairing}>
            <X className="h-4 w-4" />
            Cancel
          </Button>
          <Button onClick={handleConnect} size="lg" className="flex-1" disabled={isPairing}>
            {isPairing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Connecting…
              </>
            ) : (
              <>
                <Check className="h-4 w-4" />
                Connect
              </>
            )}
          </Button>
        </div>

        {/* Security notice */}
        <div className="mt-3 rounded-xl bg-tint-pending p-2">
          <p className="text-center text-[12px] font-medium text-pending">
            Only connect to apps you trust
          </p>
        </div>
      </motion.div>
    </motion.div>
  );
}
