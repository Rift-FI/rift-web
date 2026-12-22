/**
 * Connected Apps Manager
 * Shows and manages active WalletConnect sessions
 */

import { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Button } from "@/v2/ui";
import { useWalletConnect } from "@/hooks/walletconnect/use-walletconnect";
import { CHAIN_ID_NAMES, type ActiveSession } from "@/lib/walletconnect";
import { toast } from "sonner";
import {
  Globe,
  RefreshCw,
  ExternalLink,
  Shield,
  Trash2,
  Loader2,
} from "lucide-react";

function SessionItem({
  session,
  onDisconnect,
  isDisconnecting,
}: {
  session: ActiveSession;
  onDisconnect: (topic: string) => void;
  isDisconnecting: boolean;
}) {
  const chainName = CHAIN_ID_NAMES[session.chainId] || `Chain ${session.chainId}`;

  const handleDisconnect = () => {
    const confirmed = confirm(`Disconnect from ${session.peerName}?`);
    if (confirmed) {
      onDisconnect(session.topic);
    }
  };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      className="rounded-3xl border border-hairline bg-card p-4"
    >
      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-teal-50 text-accent-secondary">
          <Globe className="h-5 w-5" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[15px] font-semibold text-ink">
              {session.peerName}
            </h3>
            {session.peerUrl && (
              <button
                onClick={() => window.open(session.peerUrl, "_blank")}
                className="flex-shrink-0 rounded-md p-0.5 text-ink-3 transition-colors hover:bg-surface-subtle hover:text-ink cursor-pointer"
                aria-label="Open app site"
              >
                <ExternalLink className="h-3 w-3" />
              </button>
            )}
          </div>
          <p className="mt-0.5 text-[13px] text-ink-3">{chainName}</p>
          {session.smartWalletAddress && (
            <p className="mt-0.5 font-mono text-[12px] text-ink-3">
              {session.smartWalletAddress.slice(0, 6)}…
              {session.smartWalletAddress.slice(-4)}
            </p>
          )}
        </div>

        <button
          onClick={handleDisconnect}
          disabled={isDisconnecting}
          className="rounded-lg p-2 text-danger transition-colors hover:bg-danger/10 disabled:opacity-50 cursor-pointer"
          title="Disconnect"
        >
          {isDisconnecting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Trash2 className="h-4 w-4" />
          )}
        </button>
      </div>
    </motion.div>
  );
}

export default function ConnectedAppsManager() {
  const {
    sessions,
    sessionsLoading,
    disconnectSession: disconnect,
    isDisconnecting,
    refreshSessions,
  } = useWalletConnect();

  const [disconnectingTopics, setDisconnectingTopics] = useState<Set<string>>(
    new Set()
  );

  const handleDisconnect = (topic: string) => {
    const token = localStorage.getItem("token");
    if (!token) {
      toast.error("Please log in to manage connections");
      return;
    }

    setDisconnectingTopics((prev) => new Set([...prev, topic]));
    disconnect(topic, token);

    // Clean up tracking after a bit (the query invalidation handles the actual refresh)
    setTimeout(() => {
      setDisconnectingTopics((prev) => {
        const next = new Set(prev);
        next.delete(topic);
        return next;
      });
    }, 2000);
  };

  return (
    <div className="w-full">
      {/* Header */}
      <div className="mb-5 mt-2 flex items-center justify-between">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Connected apps</h2>
          <p className="text-[13px] text-ink-3">
            {sessions.length} active connection
            {sessions.length !== 1 ? "s" : ""}
          </p>
        </div>
        <Button
          onClick={() => {
            refreshSessions();
            toast.success("Refreshed");
          }}
          variant="secondary"
          size="sm"
          aria-label="Refresh connections"
        >
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      {/* Sessions list */}
      <div className="space-y-2">
        <AnimatePresence mode="popLayout">
          {sessionsLoading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-ink-3" />
            </div>
          ) : sessions.length === 0 ? (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="flex flex-col items-center gap-3 py-12 text-center"
            >
              <div className="flex h-[72px] w-[72px] items-center justify-center rounded-2xl bg-teal-50 text-accent-secondary">
                <Globe className="h-[30px] w-[30px]" />
              </div>
              <h3 className="font-display text-[20px] leading-6 tracking-[-0.02em] text-ink">
                No apps yet
              </h3>
              <p className="mx-auto max-w-xs text-[13.5px] leading-[19px] text-ink-3">
                Connect to apps like Uniswap, OpenSea and Aave with WalletConnect. Tap New connection to
                get started.
              </p>
            </motion.div>
          ) : (
            sessions.map((session) => (
              <SessionItem
                key={session.topic}
                session={session}
                onDisconnect={handleDisconnect}
                isDisconnecting={
                  disconnectingTopics.has(session.topic) || isDisconnecting
                }
              />
            ))
          )}
        </AnimatePresence>
      </div>

      {/* Security tips */}
      {sessions.length > 0 && (
        <div className="mt-5 rounded-3xl bg-teal-50 p-4">
          <div className="flex items-start gap-3">
            <Shield className="mt-0.5 h-5 w-5 flex-shrink-0 text-accent-secondary" />
            <div>
              <p className="mb-1 text-[14px] font-bold text-ink">How it works</p>
              <ul className="space-y-1 text-[13px] text-ink-2">
                <li>Each request from a connected app needs your passkey</li>
                <li>Each connection is tied to one network</li>
                <li>Disconnect apps you no longer use</li>
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
