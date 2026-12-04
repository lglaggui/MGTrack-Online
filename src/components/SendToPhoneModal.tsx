import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  QrCode,
  Smartphone,
  Truck,
  UserCheck,
  X,
} from 'lucide-react';
import { apiDownloadFile } from '../client/api';
import { isSafeHttpUrl, QrCodeImage } from './QrCodeImage';

export interface SendToPhoneModalProps {
  title?: string;
  phoneLabel: string;
  crewName?: string | null;
  truckPlate?: string | null;
  autoAuthUrl: string;
  deviceId?: number | null;
  onClose: () => void;
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const SendToPhoneModal: React.FC<SendToPhoneModalProps> = ({
  title = 'Send MGTrack App to Phone',
  phoneLabel,
  crewName,
  truckPlate,
  autoAuthUrl,
  deviceId = null,
  onClose,
  onNotify,
}) => {
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadErr, setDownloadErr] = useState<string | null>(null);

  const safeUrl = isSafeHttpUrl(autoAuthUrl) ? autoAuthUrl : '';

  const handleCopy = async () => {
    if (!safeUrl) return;
    try {
      await navigator.clipboard.writeText(safeUrl);
      setCopied(true);
      onNotify?.(`Copied Auto-Auth link for ${phoneLabel}.`, 'success');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify?.(safeUrl, 'info');
    }
  };

  const handleDownloadApkKit = async () => {
    setDownloading(true);
    setDownloadErr(null);
    try {
      const slug = (truckPlate || phoneLabel || 'unit')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      await apiDownloadFile(
        deviceId ? `/api/mobile/native-project.zip?device_id=${deviceId}` : '/api/mobile/native-project.zip',
        `mgtrack-${slug || 'unit'}-android-apk-kit.zip`
      );
      onNotify?.(`Downloaded pre-paired Android APK builder ZIP for ${phoneLabel}.`, 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to download Android APK kit.';
      setDownloadErr(msg);
      onNotify?.(msg, 'error');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[1250] bg-slate-900/60 flex items-center justify-center p-3 sm:p-4 text-left"
    >
      <div className="bg-white border border-[#dce5ea] rounded-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto p-5 space-y-4 text-[#0f172a] shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#0f766e] text-white flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-[#0f172a]">{title}</h3>
              <p className="text-[11px] text-[#5b6e7d]">
                Zero-password setup via QR scan or native Android APK bundle
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close phone install dialog"
            className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-[#f4f7f9] flex items-center justify-center text-[#5b6e7d] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Paired Device Summary */}
        <div className="p-3 rounded-xl bg-[#f8fafb] border border-[#dce5ea] flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-bold text-[#12334b]">
            <Smartphone className="w-3.5 h-3.5 text-[#0f766e]" />
            {phoneLabel}
          </span>
          {crewName && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#eaf7ef] border border-[#cce7d2] text-[#0f766e] font-semibold text-[11px]">
              <UserCheck className="w-3 h-3" />
              {crewName}
            </span>
          )}
          {truckPlate && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#eff6ff] border border-[#bfdbfe] text-[#075fc5] font-mono font-bold text-[11px]">
              <Truck className="w-3 h-3" />
              {truckPlate}
            </span>
          )}
        </div>

        {/* Option 1: Instant QR Scan -> Chrome WebAPK */}
        <div className="p-3.5 rounded-xl border border-[#cce7d2] bg-[#f4fbf7] space-y-3">
          <div className="text-xs font-bold text-[#0f766e]">
            Option 1 — Instant Install on Android Phone (Camera Scan, No PC Needed)
          </div>
          <div className="flex flex-col sm:flex-row items-center gap-4">
            <QrCodeImage
              url={safeUrl}
              size={184}
              alt={`QR code for ${phoneLabel}`}
              className="shrink-0"
            />
            <ol className="list-decimal pl-4 space-y-1.5 text-xs text-[#334155]">
              <li>
                Open the Android phone&apos;s <strong>Camera</strong> (or Google Lens) and point it at this QR code.
              </li>
              <li>
                Tap the link banner — it opens MGTrack and <strong>signs in automatically</strong> for this handset.
              </li>
              <li>
                Tap <strong>Install App</strong> (or Chrome menu <strong>⋮</strong> &rarr; <strong>Install app</strong>) to add the home-screen app icon.
              </li>
              <li>
                Set App Battery to <strong>Unrestricted</strong> &amp; Location to <strong>Allow all the time</strong> for accurate HelloTracks-grade tracking.
              </li>
            </ol>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              type="text"
              readOnly
              value={safeUrl}
              aria-label="Phone Auto-Auth link"
              className="flex-1 min-w-0 px-2.5 py-2 rounded-lg border border-[#dce5ea] bg-white font-mono text-[11px] text-[#334155]"
            />
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="min-h-[36px] px-3 rounded-lg bg-[#12334b] hover:bg-[#1e425e] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied!' : 'Copy Link'}
            </button>
          </div>
        </div>

        {/* Option 2: Native Android APK Kit */}
        <div className="p-3.5 rounded-xl border border-[#bfdbfe] bg-[#f8fbff] space-y-2">
          <div className="text-xs font-bold text-[#12334b]">
            Option 2 — Pre-Paired Native Android APK Kit (.zip)
          </div>
          <p className="text-[11px] text-[#475569] leading-relaxed">
            For locked-screen background GPS &amp; boot auto-start (3s adaptive Kalman filter + SQLite offline queue). Because compiling a signed <code className="font-mono">.apk</code> binary requires Android SDK / Gradle (not hosted inside this web server), unzip this kit into a private GitHub repo and run the included <strong>Build MGTrack Android APK</strong> Action to download <code className="font-mono">app-debug.apk</code>, or build locally via <code className="font-mono">scripts/build-apk.sh</code>.
          </p>
          {downloadErr && (
            <div className="text-[11px] font-semibold text-[#dc2626]">{downloadErr}</div>
          )}
          <button
            type="button"
            onClick={() => void handleDownloadApkKit()}
            disabled={downloading}
            className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#075fc5] hover:bg-[#064ea3] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            {downloading ? 'Packaging Pre-Paired APK Kit…' : 'Download Pre-Paired Android APK Kit (.zip)'}
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full h-11 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-bold cursor-pointer"
        >
          Done
        </button>
      </div>
    </div>
  );
};
