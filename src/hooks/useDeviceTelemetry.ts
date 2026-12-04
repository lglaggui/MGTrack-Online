import { useCallback, useEffect, useState } from 'react';

export interface LiveDeviceTelemetry {
  batteryPct: number | null;
  batteryCharging: boolean | null;
  signalBars: number;
  signalType: string;
  signalRttMs: number | null;
  isOnline: boolean;
}

interface BatteryManagerLike extends EventTarget {
  level: number;
  charging: boolean;
}

interface NetworkInformationLike extends EventTarget {
  effectiveType?: 'slow-2g' | '2g' | '3g' | '4g';
  type?: string;
  rtt?: number;
  downlink?: number;
}

function computeSignalFromEnvironment(
  online: boolean,
  conn: NetworkInformationLike | undefined,
  measuredRttMs: number | null
): { bars: number; label: string; rttMs: number | null } {
  if (!online) {
    return { bars: 0, label: 'No Signal', rttMs: null };
  }

  const rtt =
    conn?.rtt && conn.rtt > 0
      ? Math.round(conn.rtt)
      : measuredRttMs != null
      ? Math.round(measuredRttMs)
      : null;

  const eff = conn?.effectiveType;
  const connType = conn?.type;

  let label = 'Online';
  if (connType === 'wifi') label = 'Wi-Fi';
  else if (eff === '4g') label = '4G';
  else if (eff === '3g') label = '3G';
  else if (eff === '2g' || eff === 'slow-2g') label = '2G';
  else if (connType === 'cellular') label = 'Cellular';

  let bars = 4;
  if (eff === 'slow-2g') bars = 1;
  else if (eff === '2g') bars = 2;
  else if (eff === '3g') bars = 3;
  else if (eff === '4g') bars = 4;

  if (rtt !== null) {
    if (rtt >= 700) bars = Math.min(bars, 1);
    else if (rtt >= 350) bars = Math.min(bars, 2);
    else if (rtt >= 160) bars = Math.min(bars, 3);
  }

  return { bars, label, rttMs: rtt };
}

export function useDeviceTelemetry(
  enabled: boolean,
  options?: { liteMode?: boolean }
): LiveDeviceTelemetry {
  const liteMode = Boolean(options?.liteMode);
  const [batteryPct, setBatteryPct] = useState<number | null>(null);
  const [batteryCharging, setBatteryCharging] = useState<boolean | null>(null);
  const [measuredRttMs, setMeasuredRttMs] = useState<number | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [signalState, setSignalState] = useState<{
    bars: number;
    label: string;
    rttMs: number | null;
  }>(() => {
    if (typeof navigator === 'undefined') {
      return { bars: 4, label: '4G', rttMs: null };
    }
    const navConn = (
      navigator as unknown as {
        connection?: NetworkInformationLike;
        mozConnection?: NetworkInformationLike;
        webkitConnection?: NetworkInformationLike;
      }
    );
    const conn = navConn.connection || navConn.mozConnection || navConn.webkitConnection;
    return computeSignalFromEnvironment(navigator.onLine, conn, null);
  });

  const refreshSignal = useCallback(
    (onlineOverride?: boolean, rttOverride?: number | null) => {
      if (typeof navigator === 'undefined') return;
      const onlineNow = onlineOverride ?? navigator.onLine;
      setIsOnline(onlineNow);
      const navConn = navigator as unknown as {
        connection?: NetworkInformationLike;
        mozConnection?: NetworkInformationLike;
        webkitConnection?: NetworkInformationLike;
      };
      const conn = navConn.connection || navConn.mozConnection || navConn.webkitConnection;
      setSignalState(
        computeSignalFromEnvironment(onlineNow, conn, rttOverride ?? measuredRttMs)
      );
    },
    [measuredRttMs]
  );

  // Battery Status API listener
  useEffect(() => {
    if (!enabled || typeof navigator === 'undefined') return;
    let cancelled = false;
    let battRef: BatteryManagerLike | null = null;
    const navBatt = navigator as unknown as {
      getBattery?: () => Promise<BatteryManagerLike>;
    };

    const syncBattery = () => {
      if (!battRef || cancelled) return;
      setBatteryPct(Math.max(0, Math.min(100, Math.round(battRef.level * 100))));
      setBatteryCharging(Boolean(battRef.charging));
    };

    if (navBatt.getBattery) {
      navBatt
        .getBattery()
        .then((b) => {
          if (cancelled) return;
          battRef = b;
          syncBattery();
          b.addEventListener('levelchange', syncBattery);
          b.addEventListener('chargingchange', syncBattery);
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      if (battRef) {
        battRef.removeEventListener('levelchange', syncBattery);
        battRef.removeEventListener('chargingchange', syncBattery);
      }
    };
  }, [enabled]);

  // Network Information API + lightweight RTT heartbeat probe (throttled in Lite Mode)
  useEffect(() => {
    if (!enabled || typeof navigator === 'undefined') return;

    const navConn = navigator as unknown as {
      connection?: NetworkInformationLike;
      mozConnection?: NetworkInformationLike;
      webkitConnection?: NetworkInformationLike;
    };
    const conn = navConn.connection || navConn.mozConnection || navConn.webkitConnection;

    const onOnline = () => refreshSignal(true);
    const onOffline = () => refreshSignal(false);
    const onConnChange = () => refreshSignal();

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    conn?.addEventListener?.('change', onConnChange);
    refreshSignal();

    const probeSignal = async () => {
      if (!navigator.onLine) {
        refreshSignal(false);
        return;
      }
      const start = performance.now();
      try {
        await fetch('/api/auth/status', { method: 'GET', cache: 'no-store' });
        const rtt = Math.max(5, Math.round(performance.now() - start));
        setMeasuredRttMs(rtt);
        refreshSignal(true, rtt);
      } catch {
        refreshSignal(false);
      }
    };

    if (!liteMode || !(conn?.rtt && conn.rtt > 0)) {
      probeSignal();
    }
    const timer = window.setInterval(probeSignal, liteMode ? 120_000 : 30_000);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      conn?.removeEventListener?.('change', onConnChange);
      window.clearInterval(timer);
    };
  }, [enabled, liteMode, refreshSignal]);

  return {
    batteryPct,
    batteryCharging,
    signalBars: signalState.bars,
    signalType: signalState.label,
    signalRttMs: signalState.rttMs,
    isOnline,
  };
}
