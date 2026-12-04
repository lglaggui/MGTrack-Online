import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';

export interface ToastMessage {
  text: string;
  tone?: 'success' | 'error' | 'info';
}

export function useFloatingToast(durationMs = 3800) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const timerRef = useRef<number | null>(null);

  const dismiss = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setToast(null);
  }, []);

  const notify = useCallback(
    (text: string, tone?: ToastMessage['tone']) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      const inferredTone: ToastMessage['tone'] =
        tone ??
        (/unable|failed|error|cannot|invalid|denied|rejected|offline/i.test(text)
          ? /saved offline|offline:|queued/i.test(text)
            ? 'info'
            : 'error'
          : 'success');
      setToast({ text, tone: inferredTone });
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setToast(null);
      }, durationMs);
    },
    [durationMs]
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  return { toast, notify, dismiss };
}

interface FloatingToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export const FloatingToast: React.FC<FloatingToastProps> = ({ toast, onDismiss }) => {
  if (!toast) return null;

  const isError = toast.tone === 'error';
  const isInfo = toast.tone === 'info';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-md z-[1400] pointer-events-none flex justify-end no-print"
    >
      <div
        className={`pointer-events-auto w-full sm:w-auto px-4 py-2.5 rounded-xl border shadow-lg text-xs font-semibold flex items-center justify-between gap-3 ${
          isError
            ? 'bg-[#fff0ef] border-[#efc5c1] text-[#9e413d]'
            : isInfo
            ? 'bg-[#fffbeb] border-[#fde68a] text-[#92400e]'
            : 'bg-[#eaf7ef] border-[#cce7d2] text-[#225b37]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {isError ? (
            <AlertCircle className="w-4 h-4 shrink-0 text-[#dc2626]" />
          ) : (
            <CheckCircle2
              className={`w-4 h-4 shrink-0 ${isInfo ? 'text-[#d97706]' : 'text-[#0f766e]'}`}
            />
          )}
          <span className="leading-snug">{toast.text}</span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="min-w-[28px] min-h-[28px] rounded-lg hover:bg-black/5 flex items-center justify-center shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
