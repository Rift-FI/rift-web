/**
 * WalletConnect QR Scanner Component
 * Handles QR code scanning and manual URI input
 */

import { useState, useRef, useEffect } from 'react';
import { motion } from 'motion/react';
import { Button, Segmented } from '@/v2/ui';
import { Input } from '@/components/ui/input';
import { validateWCURI } from '@/lib/walletconnect';
import { toast } from 'sonner';
import { Camera, Edit3, Scan, X } from 'lucide-react';
import { BrowserQRCodeReader } from '@zxing/library';

interface WalletConnectScannerProps {
  onURIDetected: (uri: string) => void;
  onClose: () => void;
  isOpen: boolean;
}

type ScanMode = 'camera' | 'manual';

export default function WalletConnectScanner({
  onURIDetected,
  onClose,
  isOpen
}: WalletConnectScannerProps) {
  const [scanMode, setScanMode] = useState<ScanMode>('camera');
  const [uri, setUri] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Camera permission and stream management
  const requestCameraPermission = async () => {
    try {
      setCameraError(null);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'environment', // Use back camera on mobile
          width: { ideal: 640 },
          height: { ideal: 480 }
        }
      });

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        streamRef.current = stream;
      }

      return true;
    } catch (error) {

      setCameraError('Camera access required for QR scanning');
      setScanMode('manual');
      return false;
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  // QR Code detection using @zxing/library
  const scanQRCode = async () => {
    if (!videoRef.current) return;

    try {
      setIsScanning(true);

      const codeReader = new BrowserQRCodeReader();

      // Try to decode from the video element
      const result = await codeReader.decodeOnceFromVideoDevice(undefined, videoRef.current);

      if (result && result.getText()) {
        const scannedText = result.getText();

        if (validateWCURI(scannedText)) {
          onURIDetected(scannedText);
          toast.success('QR code scanned successfully!');
        } else {
          toast.error('Scanned QR code is not a valid WalletConnect URI');
        }
      }

    } catch (error: unknown) {


      // If no QR code found or error occurred
      const errorMessage = error instanceof Error ? error.message : '';
      const errorName = error instanceof Error ? error.name : '';

      if (errorMessage?.includes('No QR code found') || errorName === 'NotFoundException') {
        toast.info('No QR code detected. Make sure the QR code is clearly visible.');
      } else {
        toast.error('Failed to scan QR code. Please try manual input.');
      }
    } finally {
      setIsScanning(false);
    }
  };

  const handleManualSubmit = () => {
    if (!uri.trim()) {
      toast.error('Please enter a WalletConnect URI');
      return;
    }

    if (!validateWCURI(uri.trim())) {
      toast.error('Invalid WalletConnect URI format');
      return;
    }

    onURIDetected(uri.trim());
  };

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      setUri(text);

      if (validateWCURI(text)) {
        onURIDetected(text);
      }
    } catch {
      toast.error('Failed to read from clipboard');
    }
  };

  // Initialize camera when switching to camera mode
  useEffect(() => {
    if (isOpen && scanMode === 'camera') {
      requestCameraPermission();
    }
  }, [isOpen, scanMode]);

  // Cleanup camera when component unmounts or closes
  useEffect(() => {
    return () => stopCamera();
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-midnight/70 p-0 backdrop-blur-[8px] sm:items-center sm:p-4 md:left-[calc((100vw-28rem)/2)] md:right-[calc((100vw-28rem)/2)]"
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        className="relative w-full max-w-md rounded-t-hero border border-hairline bg-card p-6 shadow-modal sm:rounded-3xl"
      >
        {/* Header */}
        <div className="mb-6 flex items-center justify-between">
          <h2 className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink">Connect to app</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-surface-subtle hover:text-ink cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode Toggle */}
        <div className="mb-6">
          <Segmented<ScanMode>
            label="Scan mode"
            value={scanMode}
            onChange={setScanMode}
            options={[
              { value: 'camera', label: 'Scan QR', icon: <Camera className="h-4 w-4" /> },
              { value: 'manual', label: 'Enter URI', icon: <Edit3 className="h-4 w-4" /> },
            ]}
          />
        </div>

        {/* Scanner Content */}
        {scanMode === 'camera' ? (
          <div className="space-y-4">
            {cameraError ? (
              <div className="py-8 text-center">
                <div className="mb-2 font-semibold text-pending">Camera unavailable</div>
                <p className="mb-4 text-[14px] text-ink-3">{cameraError}</p>
                <Button onClick={() => setScanMode('manual')} variant="secondary">
                  Use manual input
                </Button>
              </div>
            ) : (
              <>
                <div className="relative aspect-square overflow-hidden rounded-3xl bg-surface-subtle">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="h-full w-full object-cover"
                  />

                  {/* Scanning Overlay */}
                  <div className="absolute inset-0 flex items-center justify-center">
                    <div className="relative h-48 w-48 rounded-lg border-2 border-accent-solid">
                      <div className="absolute left-0 top-0 h-6 w-6 rounded-tl-lg border-l-4 border-t-4 border-accent-solid" />
                      <div className="absolute right-0 top-0 h-6 w-6 rounded-tr-lg border-r-4 border-t-4 border-accent-solid" />
                      <div className="absolute bottom-0 left-0 h-6 w-6 rounded-bl-lg border-b-4 border-l-4 border-accent-solid" />
                      <div className="absolute bottom-0 right-0 h-6 w-6 rounded-br-lg border-b-4 border-r-4 border-accent-solid" />
                    </div>
                  </div>
                </div>

                <div className="text-center">
                  <p className="mb-4 text-[14px] text-ink-3">
                    Point your camera at the QR code to connect
                  </p>
                  <Button onClick={scanQRCode} disabled={isScanning} block size="lg">
                    <Scan className="h-4 w-4" />
                    {isScanning ? 'Scanning…' : 'Scan QR code'}
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <label className="mb-2 block text-[13px] font-medium text-ink-2">
                WalletConnect URI
              </label>
              <Input
                value={uri}
                onChange={(e) => setUri(e.target.value)}
                placeholder="wc:…"
                className="font-mono text-sm"
              />
            </div>

            <div className="flex gap-3">
              <Button onClick={handlePasteFromClipboard} variant="secondary" size="lg" className="flex-1">
                Paste from clipboard
              </Button>
              <Button onClick={handleManualSubmit} disabled={!uri.trim()} size="lg" className="flex-1">
                Connect
              </Button>
            </div>

            <div className="text-[12px] text-ink-3">
              <p>Paste the WalletConnect URI from the app you want to connect to.</p>
              <p className="mt-1">The URI should start with "wc:" followed by connection details.</p>
            </div>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
