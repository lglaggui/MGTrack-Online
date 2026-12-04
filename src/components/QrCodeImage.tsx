import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

interface QrCodeImageProps {
  url: string;
  size?: number;
  alt?: string;
  className?: string;
}

export const QrCodeImage: React.FC<QrCodeImageProps> = ({
  url,
  size = 208,
  alt = 'Scannable QR code to open MGTrack on phone',
  className = '',
}) => {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!url || !isSafeHttpUrl(url)) {
      setDataUrl(null);
      setError('Invalid link URL');
      return;
    }

    setError(null);
    QRCode.toDataURL(url, {
      width: size * 2,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#12334b',
        light: '#ffffff',
      },
    })
      .then((generated) => {
        if (!cancelled) {
          setDataUrl(generated);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDataUrl(null);
          setError('Unable to generate QR code');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [url, size]);

  if (error) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-xl border border-[#efc5c1] bg-[#fff5f5] flex items-center justify-center p-3 text-center text-[11px] font-semibold text-[#dc2626] ${className}`}
      >
        {error}
      </div>
    );
  }

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-xl border border-[#dce5ea] bg-[#f4f7f9] animate-pulse ${className}`}
      />
    );
  }

  return (
    <img
      src={dataUrl}
      alt={alt}
      width={size}
      height={size}
      className={`rounded-xl border border-[#dce5ea] bg-white p-1.5 shadow-sm select-none ${className}`}
    />
  );
};
