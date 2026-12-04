import React, { useState } from 'react';
import { Check, Copy, Download, QrCode, Smartphone, X } from 'lucide-react';
import { apiDownloadFile } from '../client/api';
import { QrCodeImage } from './QrCodeImage';

export interface InstallGuideModalProps {
  isIOS: boolean;
  mobileAppUrl: string;
  copiedUrl: boolean;
  onCopy: () => void;
  onClose: () => void;
}

export const InstallGuideModal: React.FC<InstallGuideModalProps> = ({
  isIOS,
  mobileAppUrl,
  copiedUrl,
  onCopy,
  onClose,
}) => {
  const [downloadingKit, setDownloadingKit] = useState(false);
  const [kitError, setKitError] = useState<string | null>(null);

  const handleDownloadKit = async () => {
    setDownloadingKit(true);
    setKitError(null);
    try {
      await apiDownloadFile('/api/mobile/native-project.zip', 'mgtrack-capacitor-app.zip');
    } catch (err: unknown) {
      setKitError(err instanceof Error ? err.message : 'Unable to download native project ZIP.');
    } finally {
      setDownloadingKit(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1200] bg-slate-900/55 flex items-center justify-center p-4 text-left">
      <div className="bg-white border border-[#dce5ea] rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 text-[#0f172a] shadow-xl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#12334b] text-white flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-[#0f172a]">
                Install MGTrack on Phone, Tablet, iOS &amp; Smart TV
              </h3>
              <p className="text-[11px] text-[#5b6e7d]">
                Full-screen standalone app + offline storage + Capacitor APK/IPA wrapper kit
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install guide"
            className="p-1 text-[#5b6e7d] hover:text-[#0f172a] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 rounded-xl bg-[#f8fafb] border border-[#dce5ea] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#5b6e7d] inline-flex items-center gap-1.5">
              <QrCode className="w-3.5 h-3.5 text-[#0f766e]" />
              Scan QR or Copy Link (Phone, Tablet &amp; Smart TV)
            </div>
          </div>
          <div className="flex flex-col sm:flex-row items-center gap-3">
            <QrCodeImage
              url={mobileAppUrl}
              size={140}
              alt="Scan QR code to open MGTrack Mobile on Android or iOS"
              className="shrink-0"
            />
            <div className="flex-1 min-w-0 w-full space-y-2">
              <p className="text-[11px] text-[#475569] leading-relaxed">
                Point any Android or iPhone camera at this QR code to launch MGTrack Mobile directly, then tap <strong>Install App</strong> (Chrome) or <strong>Add to Home Screen</strong> (Safari).
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={mobileAppUrl}
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white font-mono text-[11px] text-[#334155]"
                />
                <button
                  type="button"
                  onClick={onCopy}
                  className="px-3 py-1.5 rounded-lg bg-[#12334b] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedUrl ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-2.5 text-xs text-[#334155]">
          {!isIOS && (
            <div className="p-3 rounded-xl border border-[#dce5ea] space-y-1.5">
              <div className="font-bold text-[#12334b]">Android Phone &amp; Tablet (Chrome / Edge)</div>
              <ol className="list-decimal pl-4 space-y-1 text-[#475569]">
                <li>Open the link above in Chrome on the Android phone or cab tablet.</li>
                <li>
                  Tap the browser menu <strong>(&#8942;)</strong> and choose{' '}
                  <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                </li>
                <li>Set Chrome battery usage to Unrestricted so GPS stays responsive.</li>
              </ol>
            </div>
          )}

          <div className="p-3 rounded-xl border border-[#dce5ea] space-y-1.5">
            <div className="font-bold text-[#12334b]">iPhone &amp; iPad (Safari iOS / iPadOS)</div>
            <ol className="list-decimal pl-4 space-y-1 text-[#475569]">
              <li>Open the link above in Safari.</li>
              <li>
                Tap the <strong>Share</strong> icon in the Safari toolbar.
              </li>
              <li>
                Tap <strong>Add to Home Screen</strong>, then launch MGTrack from the Home icon.
              </li>
            </ol>
          </div>

          <div className="p-3 rounded-xl border border-[#dce5ea] space-y-1.5">
            <div className="font-bold text-[#12334b]">Smart TVs (Android TV, Google TV, webOS, Tizen)</div>
            <ol className="list-decimal pl-4 space-y-1 text-[#475569]">
              <li>Open the Smart TV browser and visit the link above (or Live Map).</li>
              <li>
                Turn on <strong>TV Display Mode</strong> inside the app header to enlarge text &amp; wallboard map panes and navigate with D-pad arrow keys.
              </li>
            </ol>
          </div>

          <div className="p-3 rounded-xl border border-[#cce7d2] bg-[#f4fbf7] space-y-2">
            <div className="font-bold text-[#0f766e]">Native Android (.apk) &amp; iOS (.ipa) Project Bundle</div>
            <p className="text-[11px] text-[#334155] leading-relaxed">
              Includes the upgraded native Android background GPS service (3s adaptive Kalman filter, mock-GPS detection, SQLite offline queue, and boot auto-start). Because <code className="font-mono">.apk</code> compilation requires Android SDK / Gradle (not hosted on this web container), push the downloaded <code className="font-mono">.zip</code> to GitHub to auto-build <code className="font-mono">app-debug.apk</code> via Actions, or run <code className="font-mono">scripts/build-apk.sh</code> locally.
            </p>
            {kitError && (
              <div className="text-[11px] font-semibold text-[#dc2626]">{kitError}</div>
            )}
            <button
              type="button"
              onClick={handleDownloadKit}
              disabled={downloadingKit}
              className="w-full min-h-[40px] px-3 rounded-xl bg-[#12334b] hover:bg-[#1e425e] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" />
              {downloadingKit
                ? 'Packaging Capacitor ZIP…'
                : 'Download Capacitor APK/IPA Project (.zip)'}
            </button>
          </div>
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
