import React from 'react';
import { AlertTriangle, Zap } from 'lucide-react';

interface UnitTelemetryStripProps {
  batteryPct?: number | null;
  batteryCharging?: boolean | null;
  signalBars?: number | null;
  signalType?: string | null;
  signalRttMs?: number | null;
  isOnline?: boolean;
  accuracyM?: number | null;
  compact?: boolean;
}

export const UnitTelemetryStrip: React.FC<UnitTelemetryStripProps> = ({
  batteryPct = null,
  batteryCharging = null,
  signalBars = null,
  signalType = null,
  signalRttMs = null,
  isOnline = true,
  accuracyM = null,
  compact = false,
}) => {
  const effectiveBars = !isOnline
    ? 0
    : signalBars != null
    ? Math.max(0, Math.min(4, signalBars))
    : 3;

  const batteryKnown = batteryPct != null && Number.isFinite(batteryPct);
  const clampedBatt = batteryKnown ? Math.max(0, Math.min(100, Math.round(batteryPct))) : 0;
  const isCriticalLowBatt = batteryKnown && clampedBatt < 15 && !batteryCharging;

  const battColor = !batteryKnown
    ? '#64748b'
    : clampedBatt < 15
    ? '#dc2626'
    : clampedBatt <= 25
    ? '#d97706'
    : '#0f766e';

  const sigColor =
    effectiveBars === 0
      ? '#dc2626'
      : effectiveBars === 1
      ? '#dc2626'
      : effectiveBars === 2
      ? '#d97706'
      : '#0f766e';

  const netLabel = !isOnline ? 'No Signal' : signalType || (effectiveBars > 0 ? '4G' : 'No Signal');

  return (
    <div
      className={`inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono tabular-nums ${
        compact ? 'text-[11px]' : 'text-xs'
      }`}
      aria-label="Unit battery and cellular signal"
    >
      {/* Battery Indicator */}
      <span
        className="inline-flex items-center gap-1 font-semibold"
        style={{ color: battColor }}
        title={
          batteryKnown
            ? `Device battery ${clampedBatt}%${batteryCharging ? ' (Charging)' : ''}`
            : 'Device battery telemetry unavailable on this browser'
        }
      >
        <svg
          width="18"
          height="11"
          viewBox="0 0 20 12"
          fill="none"
          aria-hidden="true"
          className="shrink-0"
        >
          <rect
            x="1"
            y="1.5"
            width="15"
            height="9"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <rect x="17" y="4" width="2" height="4" rx="0.8" fill="currentColor" />
          {batteryKnown && (
            <rect
              x="2.8"
              y="3.3"
              width={Math.max(1.5, (11.4 * clampedBatt) / 100)}
              height="5.4"
              rx="0.8"
              fill="currentColor"
            />
          )}
        </svg>
        {batteryCharging && <Zap className="w-3 h-3 shrink-0" />}
        {isCriticalLowBatt && <AlertTriangle className="w-3 h-3 shrink-0" />}
        <span>
          {batteryKnown
            ? `${clampedBatt}%${isCriticalLowBatt ? ' Low (<15%)' : clampedBatt < 20 && !batteryCharging ? ' Low' : ''}`
            : 'Batt —'}
        </span>
      </span>

      <span className="text-[#cbd5e1]" aria-hidden="true">
        ·
      </span>

      {/* Cellular / Network Signal Indicator */}
      <span
        className="inline-flex items-center gap-1 font-semibold"
        style={{ color: sigColor }}
        title={
          signalRttMs != null
            ? `${netLabel} (${effectiveBars}/4 bars · ${signalRttMs}ms latency)`
            : `${netLabel} (${effectiveBars}/4 signal bars)`
        }
      >
        <svg
          width="15"
          height="12"
          viewBox="0 0 16 12"
          fill="none"
          aria-hidden="true"
          className="shrink-0"
        >
          {[
            { x: 1, h: 3, bar: 1 },
            { x: 5, h: 5.5, bar: 2 },
            { x: 9, h: 8, bar: 3 },
            { x: 13, h: 10.5, bar: 4 },
          ].map((b) => (
            <rect
              key={b.bar}
              x={b.x}
              y={11.5 - b.h}
              width="2.4"
              height={b.h}
              rx="0.6"
              fill={effectiveBars >= b.bar ? 'currentColor' : '#cbd5e1'}
            />
          ))}
        </svg>
        <span>
          {netLabel}
          {!compact && isOnline && signalRttMs != null ? ` ${signalRttMs}ms` : ''}
        </span>
      </span>

      {!compact && accuracyM != null && Number.isFinite(accuracyM) && (
        <>
          <span className="text-[#cbd5e1]" aria-hidden="true">
            ·
          </span>
          <span
            className={`font-semibold ${
              accuracyM <= 15 ? 'text-[#0f766e]' : accuracyM <= 35 ? 'text-[#475569]' : 'text-[#b45309]'
            }`}
            title="Live GPS lock accuracy radius"
          >
            GPS ±{Math.round(accuracyM)}m
          </span>
        </>
      )}
    </div>
  );
};
