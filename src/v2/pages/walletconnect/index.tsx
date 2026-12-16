/**
 * WalletConnect Page
 * Connect to DApps like Uniswap, OpenSea, Aave, etc.
 * Polls for pending transaction requests and shows approval modal.
 */

import { useState, useEffect, useRef, Fragment } from "react";
import { motion, AnimatePresence } from "motion/react";
import { useNavigate } from "react-router";
import { Button as UiButton, Page, Row, Rows } from "@/v2/ui";
import { HoldToConfirm, MicroLabel, PosterTitle } from "@/v2/ui/brand";
import { backButton } from "@telegram-apps/sdk-react";
import { usePlatformDetection } from "@/utils/platform";
import WalletConnectScanner from "@/components/walletconnect/WalletConnectScanner";
import ConnectionRequestModal from "@/components/walletconnect/ConnectionRequestModal";
import ConnectedAppsManager from "@/components/walletconnect/ConnectedAppsManager";
import {
  useWalletConnectRequests,
  useWalletConnect,
} from "@/hooks/walletconnect/use-walletconnect";
import {
  formatMethod,
  CHAIN_ID_NAMES,
  type TransactionRequest,
} from "@/lib/walletconnect";
import {
  QrCode,
  ChevronLeft,
  Zap,
  X,
  Loader2,
  AlertTriangle,
} from "lucide-react";
import useAnalytics from "@/hooks/use-analytics";

type ViewMode = "scanner" | "apps" | "connection";

/** Destination of an eth_sendTransaction request, when there is one. */
function requestTo(r: TransactionRequest): string | null {
  const p = Array.isArray(r.params) ? (r.params as any[])[0] : (r.params as any);
  const to = p && typeof p === "object" ? p.to : null;
  return typeof to === "string" && /^0x[0-9a-fA-F]{40}$/.test(to) ? to : null;
}

export default function WalletConnect() {
  const navigate = useNavigate();
  const { logEvent } = useAnalytics();
  const [viewMode, setViewMode] = useState<ViewMode>("apps");
  const [currentURI, setCurrentURI] = useState<string>("");
  const [activeRequest, setActiveRequest] = useState<TransactionRequest | null>(
    null
  );
  const handledIds = useRef<Set<number>>(new Set());
  const { isTelegram } = usePlatformDetection();

  // Track page visit
  useEffect(() => {
    logEvent("PAGE_VISIT_WALLETCONNECT");
  }, []);

  // Poll for pending requests while on this page
  const { data: pendingRequests } = useWalletConnectRequests(true);
  const { approveRequest, rejectRequest, isApproving, isRejecting } =
    useWalletConnect();

  // Show the first pending request automatically (skip already handled ones)
  useEffect(() => {
    if (pendingRequests && pendingRequests.length > 0 && !activeRequest) {
      const next = pendingRequests.find((r) => !handledIds.current.has(r.id));
      if (next) setActiveRequest(next);
    }
  }, [pendingRequests, activeRequest]);

  // Handle Telegram back button
  useEffect(() => {
    if (isTelegram) {
      if (backButton.isSupported()) {
        backButton.mount();
        backButton.show();

        const handleBackClick = () => {
          if (activeRequest) {
            setActiveRequest(null);
          } else if (viewMode === "scanner" || viewMode === "connection") {
            setViewMode("apps");
          }
        };

        backButton.onClick(handleBackClick);

        return () => {
          backButton.offClick(handleBackClick);
          backButton.hide();
        };
      }
    }
  }, [isTelegram, viewMode, activeRequest]);

  const handleURIDetected = (uri: string) => {
    logEvent("WALLETCONNECT_CONNECTION_INITIATED");
    setCurrentURI(uri);
    setViewMode("connection");
  };

  const handleConnectionClose = () => {
    setCurrentURI("");
    setViewMode("apps");
  };

  const handleApprove = async () => {
    if (!activeRequest) return;
    const token = localStorage.getItem("token");
    if (!token) return;

    logEvent("WALLETCONNECT_TRANSACTION_APPROVED", {
      peer_name: activeRequest.peerName,
      method: activeRequest.method,
      chain_id: activeRequest.chainId,
    });
    handledIds.current.add(activeRequest.id);
    await approveRequest(activeRequest.id, token, { method: activeRequest.method, chainId: Number(activeRequest.chainId) });
    setActiveRequest(null);
  };

  const handleReject = () => {
    if (!activeRequest) return;
    const token = localStorage.getItem("token");
    if (!token) return;

    logEvent("WALLETCONNECT_TRANSACTION_REJECTED", {
      peer_name: activeRequest.peerName,
      method: activeRequest.method,
      chain_id: activeRequest.chainId,
    });
    handledIds.current.add(activeRequest.id);
    rejectRequest(activeRequest.id, token);
    setActiveRequest(null);
  };

  const pendingCount = pendingRequests?.length || 0;
  const busy = isApproving || isRejecting;

  return (
    <Fragment>
      <Page width="narrow">
        {/* Brand header */}
        <header className="mb-6">
          <button
            type="button"
            onClick={() => navigate("/app/advanced")}
            className="-ml-1.5 mb-3 inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[13px] font-medium text-ink-3 hover:bg-surface-subtle hover:text-ink cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Back
          </button>
          <MicroLabel className="mb-2">CONNECTED APPS</MicroLabel>
          <PosterTitle as="h1" size="display-l">
            WalletConnect
          </PosterTitle>
          <p className="mt-2 max-w-md text-[14px] leading-relaxed text-ink-3">
            Use your Rift account with WalletConnect-compatible apps. Every request is approved with your
            passkey before anything runs.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {pendingCount > 0 && !activeRequest && (
              <UiButton
                variant="secondary"
                onClick={() => {
                  if (pendingRequests && pendingRequests.length > 0) setActiveRequest(pendingRequests[0]);
                }}
              >
                <Zap className="h-4 w-4 text-pending" />
                {pendingCount} pending
              </UiButton>
            )}
            {viewMode === "apps" && (
              <UiButton
                onClick={() => {
                  logEvent("WALLETCONNECT_SCAN_STARTED");
                  setViewMode("scanner");
                }}
              >
                <QrCode className="h-4 w-4" />
                New connection
              </UiButton>
            )}
          </div>
        </header>

        {/* Main content */}
        <AnimatePresence mode="wait">
          {viewMode === "apps" && (
            <motion.div
              key="apps"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              transition={{ duration: 0.2 }}
            >
              <ConnectedAppsManager />
            </motion.div>
          )}
        </AnimatePresence>
      </Page>

      {/* Scanner modal */}
      <WalletConnectScanner
        onURIDetected={handleURIDetected}
        onClose={() => setViewMode("apps")}
        isOpen={viewMode === "scanner"}
      />

      {/* Connection modal (with chain picker) */}
      {currentURI && (
        <ConnectionRequestModal
          uri={currentURI}
          isOpen={viewMode === "connection"}
          onClose={handleConnectionClose}
        />
      )}

      {/* Transaction approval review */}
      <AnimatePresence>
        {activeRequest && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[200] flex items-end justify-center bg-midnight/70 p-0 backdrop-blur-[8px] sm:items-center sm:p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 20 }}
              className="flex max-h-[92dvh] w-full max-w-md flex-col rounded-t-hero border border-hairline bg-card shadow-modal sm:rounded-3xl"
              data-testid="wc-request-sheet"
            >
              <div className="overflow-y-auto overscroll-contain px-5 pt-5 sm:px-6 sm:pt-6">
                {/* Header */}
                <div className="mb-4 text-center">
                  <div className="mx-auto mb-2 flex h-11 w-11 items-center justify-center rounded-full bg-tint-pending">
                    <Zap className="h-5 w-5 text-pending" />
                  </div>
                  <h2 className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink">
                    Transaction request
                  </h2>
                  <p className="mt-1 text-[14px] text-ink-3">
                    {activeRequest.peerName} wants to{" "}
                    {formatMethod(activeRequest.method).toLowerCase()}
                  </p>
                </div>

                {/* Details */}
                <div className="mb-5 rounded-3xl border border-hairline px-4 py-1">
                  <Rows>
                    <Row label="App">{activeRequest.peerName}</Row>
                    <Row label="Action">{formatMethod(activeRequest.method)}</Row>
                    <Row label="Network">
                      {CHAIN_ID_NAMES[activeRequest.chainId] || `Chain ${activeRequest.chainId}`}
                    </Row>
                    {requestTo(activeRequest) && (
                      <Row label="To">
                        <span
                          className="font-mono text-[12.5px] text-ink"
                          title={requestTo(activeRequest)!}
                          data-testid="wc-request-to"
                        >
                          {requestTo(activeRequest)}
                        </span>
                      </Row>
                    )}
                  </Rows>
                </div>

                {/* Warning */}
                <div className="mb-4 flex items-start gap-2.5 rounded-3xl border border-warning/35 bg-tint-pending p-3.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-pending" />
                  <p className="text-[12.5px] leading-relaxed text-ink">
                    Review carefully. You'll confirm with your passkey; once approved, this action cannot be undone.
                  </p>
                </div>
              </div>

              {/* Actions: always visible, never under the tab bar */}
              <div className="flex gap-3 rounded-b-none border-t border-hairline bg-card px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:rounded-b-3xl sm:px-6">
                <UiButton
                  variant="secondary"
                  size="lg"
                  onClick={handleReject}
                  className="flex-1"
                  disabled={busy}
                >
                  {isRejecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                  Reject
                </UiButton>
                <div className="flex-1">
                  <HoldToConfirm
                    label="Hold to approve"
                    disabled={busy}
                    testId="wc-approve-confirm"
                    onConfirm={handleApprove}
                  />
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Fragment>
  );
}
