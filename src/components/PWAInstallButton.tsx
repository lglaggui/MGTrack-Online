import React, { Suspense, lazy, useState } from 'react';
import { Download, Monitor, Share, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

const InstallGuideModal = lazy(() =>
  import('./InstallGuideModal').then((m) => ({ default: m.InstallGuideModal }))
);

interface PWAInstallButtonProps {
  compact?: boolean;
  showAlways?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  showAlways = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (isInstalled && !showAlways) {
    return null;
  }

  const mobileAppUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/?app=mobile` : '/?app=mobile';

  const renderModal = () =>
    showGuide ? (
      <Suspense fallback={null}>
        <InstallGuideModal
          isIOS={isIOS}
          mobileAppUrl={mobileAppUrl}
          copiedUrl={copiedUrl}
          onCopy={() => {
            navigator.clipboard?.writeText(mobileAppUrl);
            setCopiedUrl(true);
            window.setTimeout(() => setCopiedUrl(false), 2000);
          }}
          onClose={() => setShowGuide(false)}
        />
      </Suspense>
    ) : null;

  if (isInstalled && showAlways) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#eaf7ef] border border-[#cce7d2] text-xs font-bold text-[#0f766e]">
          <Smartphone className="w-4 h-4" /> Installed on Home Screen
        </div>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="min-h-[40px] px-3 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#12334b] cursor-pointer"
        >
          TV, Tablet &amp; APK/IPA Kit
        </button>
        {renderModal()}
      </div>
    );
  }

  const handleAction = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowGuide(true);
  };

  if (!isInstallable && !isIOS && !showAlways && compact) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
          title="Install MGTrack on Android, iPhone, iPad, Tablet, or Smart TV"
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">App &amp; TV</span>
        </button>
        {renderModal()}
      </>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleAction}
          className={`inline-flex items-center gap-1.5 rounded-xl bg-[#075fc5] hover:bg-[#054da3] text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
            compact ? 'px-2.5 py-1.5 text-xs' : 'min-h-[44px] px-4 text-xs'
          }`}
        >
          {isIOS ? <Share className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
          {isInstallable ? 'Install App' : isIOS ? 'Install on iPhone / iPad' : 'Install / TV & APK Kit'}
        </button>
        {!compact && (
          <button
            type="button"
            onClick={() => setShowGuide(true)}
            className="min-h-[44px] px-3.5 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#12334b] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Monitor className="w-3.5 h-3.5 text-[#0f766e]" />
            APK / IPA Kit &amp; TV Setup
          </button>
        )}
      </div>

      {renderModal()}
    </>
  );
};
