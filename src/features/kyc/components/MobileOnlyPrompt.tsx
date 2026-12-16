import { useState } from "react";
import { motion } from "motion/react";
import { FiSmartphone, FiCamera, FiCopy, FiCheck } from "react-icons/fi";
import { QRCodeSVG } from "qrcode.react";
import { MicroLabel } from "@/v2/ui/brand";

interface Props {
  currentUrl?: string;
  selectedCountry?: { name: string; flag: string } | null;
}

export default function MobileOnlyPrompt({
  currentUrl,
  selectedCountry,
}: Props) {
  // Construct URL using the current origin so sandbox users stay on
  // wallet.sandbox.riftfi.com instead of getting redirected to prod.
  const getKYCUrl = () => {
    if (currentUrl) return currentUrl;
    const path = window.location.pathname;
    const search = window.location.search;
    const origin = window.location.origin || "https://wallet.riftfi.xyz";
    return `${origin}${path}${search}`;
  };
  const url = getKYCUrl();
  const [copied, setCopied] = useState(false);
  const [qrError, setQrError] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {

    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex flex-col items-center justify-center w-full h-full p-5"
    >
      <div className="max-w-md w-full space-y-6 text-center">
        {/* Icon */}
        <div className="flex justify-center">
          <div className="relative">
            <div className="w-20 h-20 rounded-2xl bg-violet-soft flex items-center justify-center">
              <FiSmartphone className="w-10 h-10 text-accent-primary" />
            </div>
            <div className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-card flex items-center justify-center border-2 border-accent-primary">
              <FiCamera className="w-4 h-4 text-accent-primary" />
            </div>
          </div>
        </div>

        {/* Text */}
        <div className="space-y-2">
          <MicroLabel>Identity · Step 2 of 3</MicroLabel>
          <h2 className="font-display text-[28px] font-bold tracking-[-0.02em] text-ink">Continue on your phone</h2>
          <p className="text-ink-2">
            Complete your{" "}
            {selectedCountry
              ? `${selectedCountry.flag} ${selectedCountry.name}`
              : ""}{" "}
            identity verification using your mobile device's camera.
          </p>
        </div>

        {/* QR Code */}
        <div className="space-y-4">
          <div className="text-center">
            <p className="text-[14px] font-semibold text-ink mb-1">
              Scan with your phone camera
            </p>
            <p className="text-[12px] text-ink-3">
              Or use any QR code scanner app
            </p>
          </div>
          <div className="flex justify-center">
            {/* QR stays black-on-white for reliable scanning in any theme. */}
            <div className="p-6 bg-white rounded-3xl border border-hairline shadow-hard">
              {!qrError ? (
                <QRCodeSVG
                  value={url}
                  size={Math.min(180, window.innerWidth - 120)}
                  level="H"
                  includeMargin={false}
                  fgColor="#000000"
                  bgColor="#FFFFFF"
                  onError={() => setQrError(true)}
                />
              ) : (
                <div className="w-[180px] h-[180px] flex flex-col items-center justify-center text-center text-midnight/60">
                  <FiSmartphone className="w-12 h-12 mb-2" />
                  <p className="text-sm">QR Code Error</p>
                  <p className="text-xs">Use link below</p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Copy link */}
        <div className="space-y-3">
          <p className="text-[14px] text-ink-3 text-center">
            Can't scan? Copy the link instead:
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={url}
              readOnly
              className="flex-1 px-4 py-3 rounded-lg border border-hairline bg-surface-subtle text-[13px] font-mono text-ink-2"
              onClick={(e) => e.currentTarget.select()}
            />
            <button
              onClick={handleCopy}
              className={`px-4 py-3 rounded-full text-[14px] font-semibold transition-all duration-200 flex items-center gap-2 cursor-pointer ${
                copied
                  ? "bg-lime-soft text-success"
                  : "bg-accent-solid text-on-accent hover:bg-accent-solid-hover"
              }`}
            >
              {copied ? (
                <>
                  <FiCheck className="w-4 h-4" />
                  Copied!
                </>
              ) : (
                <>
                  <FiCopy className="w-4 h-4" />
                  Copy
                </>
              )}
            </button>
          </div>
        </div>

        {/* Instructions */}
        <div className="bg-surface-subtle border border-hairline rounded-2xl p-4 space-y-2 text-left">
          <h3 className="text-[14px] font-semibold text-ink">
            Before you continue:
          </h3>
          <ul className="text-[12.5px] text-ink-2 space-y-1.5">
            {[
              "Have your phone ready",
              `Get your ${selectedCountry?.name || ""} ID document`.trim(),
              "Find good lighting",
              "Allow camera access when prompted",
            ].map((tip) => (
              <li key={tip} className="flex items-center gap-2">
                <span aria-hidden="true" className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-accent-primary" />
                {tip}
              </li>
            ))}
          </ul>
        </div>

        {/* Device info for debugging */}
        <div className="text-[12px] text-ink-3/70 text-center">
          <details className="inline">
            <summary className="cursor-pointer hover:text-ink-3">
              Device info
            </summary>
            <p className="mt-1">
              Screen: {window.innerWidth}×{window.innerHeight}
            </p>
            <p>Touch: {"ontouchstart" in window ? "Yes" : "No"}</p>
            <p>UA: {navigator.userAgent.substring(0, 50)}...</p>
          </details>
        </div>
      </div>
    </motion.div>
  );
}
