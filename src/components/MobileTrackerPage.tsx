import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  Download,
  Feather,
  HelpCircle,
  Lock,
  Map as MapIcon,
  MapPin,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  Navigation,
  Pause,
  PhoneCall,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Signal,
  Smartphone,
  Truck,
  WifiOff,
  X,
} from 'lucide-react';
import { apiDownloadFile, apiFetch, connectTrackingWs, getSessionToken } from '../client/api';
import { useDisplayMode } from '../client/displayMode';
import { useLiteMode } from '../client/liteMode';
import {
  appendLocalRoutePoint,
  computeLocalRouteDistanceKm,
  downloadLocalRouteBackupJson,
  enqueueOfflineAction,
  evaluateLocalGeofenceHit,
  evaluateSmartSyncGate,
  flushOfflineOutbox,
  getLocalDailyRoute,
  getOfflineRoutePack,
  getOfflineSessionProfile,
  getOutboxCount,
  getSmartSyncPolicy,
  prewarmRouteTiles,
  saveOfflineRoutePack,
  saveSmartSyncPolicy,
  syncAllLocalRoutesForDevice,
  type LocalRecordedPoint,
  type SmartSyncPolicy,
  type SyncPolicyMode,
} from '../client/offlineRouteDb';
import {
  hasUserPermission,
} from '../shared/permissions';
import {
  createGpsMotionState,
  filterAndSmoothGpsFix,
  haversineMetersShared,
  type GpsMotionTrackerState,
  type GpsPrevFix,
} from '../shared/gpsFilter';
import {
  classifyCurrentState,
  SPEED_BAND_META,
} from '../shared/routeSpeedSegments';
import type {
  DailyDelivery,
  Device,
  DispatchMessage,
  DispatchMessageCategory,
  FleetTruck,
  Geofence,
  LocationPoint,
  MotionState,
  OfflineRoutePack,
  PaymentMethod,
  RoadStepInstruction,
  TrackSummary,
  User,
} from '../shared/types';
import { FloatingToast, useFloatingToast } from './FloatingToast';
import { PWAInstallButton } from './PWAInstallButton';
import { SendToPhoneModal } from './SendToPhoneModal';
import { UnitTelemetryStrip } from './UnitTelemetryStrip';
import { UserAvatar } from './UserAvatar';
import { useDeviceTelemetry } from '../hooks/useDeviceTelemetry';

const MobileRouteMap = lazy(() =>
  import('./MobileRouteMap').then((m) => ({ default: m.MobileRouteMap }))
);

function manilaToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function manilaTimestamp(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .format(new Date())
    .slice(0, 19);
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDwell(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

async function compressPhotoFile(file: File, liteMode = false): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const maxDim = liteMode ? 480 : 720;
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to process photo.');
  ctx.drawImage(bitmap, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', liteMode ? 0.5 : 0.72);
}

interface MobileTrackerPageProps {
  user: User;
  initialDeviceId?: number | null;
  requestedView?: { view: 'stops' | 'map' | 'dispatch' | 'sync'; nonce: number } | null;
  onOpenHelp?: () => void;
  onStatusSync?: (info: {
    trackingEnabled: boolean;
    supervisorPinConfigured: boolean;
    deviceId: number | null;
  }) => void;
  onDeviceRegistered?: (device: Device) => void;
}

function detectDefaultHandsetLabel(fallbackName: string): string {
  if (typeof navigator === 'undefined') return `${fallbackName} Phone`;
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return `Android · ${fallbackName}`;
  if (/iPhone/i.test(ua)) return `iPhone · ${fallbackName}`;
  if (/iPad/i.test(ua)) return `iPad · ${fallbackName}`;
  return `${fallbackName} Phone`;
}

const QUICK_STATUS_BUTTONS: Array<{
  label: string;
  category: DispatchMessageCategory;
  body: string;
}> = [
  { label: 'Traffic Delay', category: 'delay', body: 'Delayed due to heavy highway traffic.' },
  { label: 'Store Closed', category: 'customer_closed', body: 'Arrived at customer store but gate is closed.' },
  { label: 'Truck Trouble', category: 'mechanical', body: 'Mechanical / tire issue — requesting dispatch support.' },
  { label: 'Need Extra Stock', category: 'stock_request', body: 'Running low on full cylinders — need restock instructions.' },
  { label: 'Call Me ASAP', category: 'emergency', body: 'Urgent — please call driver on duty.' },
];

export const MobileTrackerPage: React.FC<MobileTrackerPageProps> = ({
  user,
  initialDeviceId = null,
  requestedView = null,
  onOpenHelp,
  onStatusSync,
  onDeviceRegistered,
}) => {
  const today = manilaToday();
  const isDriver = user.role === 'driver_agent';
  const canOptInTrack = !isDriver && hasUserPermission(user, 'can_toggle_own_tracking');
  const isViewer = user.role === 'manager_viewer';
  const isReadOnlyViewer = isViewer && !canOptInTrack;

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [tracks, setTracks] = useState<TrackSummary[]>([]);
  const [geofences, setGeofences] = useState<Geofence[]>([]);
  const [deliveries, setDeliveries] = useState<DailyDelivery[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<number | null>(initialDeviceId);
  const [personalDeviceId, setPersonalDeviceId] = useState<number | null>(initialDeviceId);
  const [trackingEnabled, setTrackingEnabled] = useState<boolean>(isDriver);
  const [trackingInitialized, setTrackingInitialized] = useState(false);
  const [pairedDeviceToken, setPairedDeviceToken] = useState<string>(() => {
    try {
      return window.localStorage.getItem('mgtrack_paired_device_token') || '';
    } catch {
      return '';
    }
  });
  const [isPhonePaired, setIsPhonePaired] = useState<boolean>(() => {
    try {
      return Boolean(window.localStorage.getItem('mgtrack_paired_device_token'));
    } catch {
      return false;
    }
  });
  const [sendPhoneModalOpen, setSendPhoneModalOpen] = useState(false);
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [registerLabel, setRegisterLabel] = useState<string>(() =>
    detectDefaultHandsetLabel(user.full_name)
  );
  const [registerTruckPlate, setRegisterTruckPlate] = useState('');
  const [availableTrucks, setAvailableTrucks] = useState<FleetTruck[]>([]);
  const [registeringPhone, setRegisteringPhone] = useState(false);
  const [smartSyncPolicy, setSmartSyncPolicy] = useState<SmartSyncPolicy>(() => getSmartSyncPolicy());
  const [geoWarning, setGeoWarning] = useState<string | null>(null);
  const [outboxCount, setOutboxCount] = useState<number>(0);
  const [localRoutePoints, setLocalRoutePoints] = useState<LocalRecordedPoint[]>([]);
  const [unsyncedPointsCount, setUnsyncedPointsCount] = useState<number>(0);
  const [localDistanceKm, setLocalDistanceKm] = useState<number>(0);
  const [syncingNow, setSyncingNow] = useState<boolean>(false);
  const [batchCountdownSec, setBatchCountdownSec] = useState<number>(30);
  const { toast, notify, dismiss } = useFloatingToast(3800);

  const updateSmartSyncPolicy = useCallback(
    (patch: Partial<SmartSyncPolicy>, toastMsg?: string) => {
      setSmartSyncPolicy((prev) => {
        const saved = saveSmartSyncPolicy({ ...prev, ...patch });
        try {
          (
            window as unknown as {
              MgTrackNative?: { setSmartSyncPolicy?: (json: string) => void };
            }
          ).MgTrackNative?.setSmartSyncPolicy?.(JSON.stringify(saved));
        } catch {
          // Ignore native bridge unavailability in standard browser sessions
        }
        if (toastMsg) notify(toastMsg);
        return saved;
      });
    },
    [notify]
  );

  // Mobile App Tabs, Stop Filter, Precision GPS, Multi-Display Mode & Map Layer Controls
  const [mobileView, setMobileView] = useState<'stops' | 'map' | 'dispatch' | 'sync'>('stops');
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const { displayProfile, setProfile: setGlobalDisplayProfile } = useDisplayMode();
  const isPhonePreview = displayProfile === 'phone';
  const tvMode = displayProfile === 'tv' || displayProfile === 'tablet';
  const [stopFilter, setStopFilter] = useState<'pending' | 'all'>('pending');
  const [precisionMode, setPrecisionMode] = useState<'standard' | 'high_precision'>(() => {
    try {
      return window.localStorage.getItem('mgtrack_gps_precision_v1') === 'high_precision'
        ? 'high_precision'
        : 'standard';
    } catch {
      return 'standard';
    }
  });
  const [movementNoiseThresholdM, setMovementNoiseThresholdM] = useState<5 | 7 | 10>(() => {
    try {
      const saved = Number(window.localStorage.getItem('mgtrack_noise_threshold_m_v1'));
      if (saved === 5 || saved === 7 || saved === 10) return saved;
    } catch {
      // Ignore storage restrictions
    }
    return 7;
  });
  const updateMovementNoiseThreshold = (val: 5 | 7 | 10) => {
    setMovementNoiseThresholdM(val);
    try {
      window.localStorage.setItem('mgtrack_noise_threshold_m_v1', String(val));
    } catch {
      // Ignore storage restrictions
    }
    notify(`Movement Noise Threshold set to ${val} m (12 s window).`);
  };
  const [isDesktopWideMap, setIsDesktopWideMap] = useState<boolean>(() => {
    if (typeof window === 'undefined' || isPhonePreview) return false;
    return window.innerWidth >= (tvMode ? 768 : 1024);
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isPhonePreview) {
      setIsDesktopWideMap(false);
      return;
    }
    const minW = tvMode ? 768 : 1024;
    const mq = window.matchMedia(`(min-width: ${minW}px)`);
    const update = () => setIsDesktopWideMap(mq.matches);
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, [tvMode, isPhonePreview]);

  useEffect(() => {
    if (requestedView) {
      setMobileView(requestedView.view);
    }
  }, [requestedView]);

  const toggleTvMode = () => {
    const next = tvMode ? 'auto' : 'tv';
    setGlobalDisplayProfile(next);
    try {
      window.localStorage.setItem('mgtrack_tv_mode', next === 'tv' ? '1' : '0');
    } catch {
      // Ignore storage restrictions
    }
  };

  const [liteMode, setLiteMode] = useLiteMode();
  const deviceTelemetry = useDeviceTelemetry(true, { liteMode });
  const deviceTelemetryRef = useRef(deviceTelemetry);
  deviceTelemetryRef.current = deviceTelemetry;
  const smartSyncDecision = useMemo(
    () =>
      evaluateSmartSyncGate(
        {
          isOnline,
          batteryPct: deviceTelemetry.batteryPct,
          batteryCharging: deviceTelemetry.batteryCharging,
          signalBars: deviceTelemetry.signalBars,
          signalType: deviceTelemetry.signalType,
          signalRttMs: deviceTelemetry.signalRttMs,
        },
        smartSyncPolicy
      ),
    [
      isOnline,
      deviceTelemetry.batteryPct,
      deviceTelemetry.batteryCharging,
      deviceTelemetry.signalBars,
      deviceTelemetry.signalType,
      deviceTelemetry.signalRttMs,
      smartSyncPolicy,
    ]
  );
  const smartSyncDecisionRef = useRef(smartSyncDecision);
  smartSyncDecisionRef.current = smartSyncDecision;
  const lastTelemetryPushRef = useRef<{ atMs: number; sig: string }>({ atMs: 0, sig: '' });
  const lastLowBattDispatchAtRef = useRef<number>(0);

  // Offline Route Pack & Turn-by-Turn
  const [offlinePack, setOfflinePack] = useState<OfflineRoutePack | null>(null);
  const [packSavedAt, setPackSavedAt] = useState<number | null>(null);
  const [savingOffline, setSavingOffline] = useState(false);

  // Shift Lock & Anti-Tamper Guards
  const [supervisorPinConfigured, setSupervisorPinConfigured] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Zero-Intervention Geofence Dwell Timer
  const [localFenceHit, setLocalFenceHit] = useState<{
    geofence: Geofence;
    distanceM: number;
  } | null>(null);
  const [arrivedSinceMs, setArrivedSinceMs] = useState<number | null>(null);
  const [dwellSeconds, setDwellSeconds] = useState<number>(0);

  // Management Comms Drawer & Hotline
  const [managementPhone, setManagementPhone] = useState('+63 917 555 0100');
  const [commsOpen, setCommsOpen] = useState(false);
  const [messages, setMessages] = useState<DispatchMessage[]>([]);
  const [msgText, setMsgText] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);

  // POD Delivery Modal
  const [podStop, setPodStop] = useState<DailyDelivery | null>(null);
  const [fullOut, setFullOut] = useState('20');
  const [emptyIn, setEmptyIn] = useState('20');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [podNote, setPodNote] = useState('');
  const [podPhoto, setPodPhoto] = useState<string | null>(null);
  const [hasSig, setHasSig] = useState(false);
  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  // Pin New Customer Modal
  const [pinCustomerOpen, setPinCustomerOpen] = useState(false);
  const [pinName, setPinName] = useState('');
  const [pinNotes, setPinNotes] = useState('');

  const watchIdRef = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const lastTamperSentRef = useRef<number>(0);
  const syncInFlightRef = useRef<boolean>(false);
  const lastBatchSyncAtMsRef = useRef<number>(0);
  const nextBatchAtMsRef = useRef<number>(Date.now() + 30_000);
  const lastSensorFixRef = useRef<GpsPrevFix | null>(null);
  const motionStateRef = useRef<GpsMotionTrackerState>(createGpsMotionState());
  const hasWsConnectedRef = useRef<boolean>(false);
  const needsWsResyncRef = useRef<boolean>(false);
  const [motionDiagnostics, setMotionDiagnostics] = useState<{
    motionState: MotionState;
    walkDistanceM: number;
    anchorLat: number | null;
    anchorLon: number | null;
    jitterFilteredCount: number;
    lastReason: string | null;
  }>({
    motionState: 'parked',
    walkDistanceM: 0,
    anchorLat: null,
    anchorLon: null,
    jitterFilteredCount: 0,
    lastReason: null,
  });
  const sortAnchorRef = useRef<{ lat: number; lon: number } | null>(null);
  const localFenceHitRef = useRef<{ geofence: Geofence; distanceM: number } | null>(null);
  const lastPositionRef = useRef<{ lat: number; lon: number }>({
    lat: 16.842816,
    lon: 121.7424524,
  });

  const myOwnTrack = useMemo(
    () => tracks.find((t) => t.user_id === user.id) || null,
    [tracks, user.id]
  );

  const canTrackSelf = isDriver || (canOptInTrack && trackingEnabled);

  const activeTrack = useMemo(() => {
    if (isReadOnlyViewer) return null;
    if (isDriver) {
      return (
        tracks.find((t) => t.user_id === user.id) ||
        tracks.find((t) => t.device_id === selectedDeviceId && t.user_id === user.id) ||
        null
      );
    }
    if (isViewer) {
      return (
        myOwnTrack ||
        tracks.find((t) => t.device_id === selectedDeviceId) ||
        tracks[0] ||
        null
      );
    }
    return (
      tracks.find((t) => t.device_id === selectedDeviceId) ||
      myOwnTrack ||
      tracks[0] ||
      null
    );
  }, [tracks, selectedDeviceId, user.id, isDriver, isViewer, isReadOnlyViewer, myOwnTrack]);

  const trackingDeviceId = isReadOnlyViewer
    ? null
    : isDriver
    ? activeTrack?.device_id ?? personalDeviceId ?? initialDeviceId ?? null
    : myOwnTrack?.device_id ?? personalDeviceId ?? initialDeviceId ?? null;

  const effectiveDeviceId = isReadOnlyViewer
    ? null
    : canOptInTrack && trackingEnabled
    ? trackingDeviceId ?? activeTrack?.device_id ?? selectedDeviceId
    : activeTrack?.device_id ?? (isDriver ? null : selectedDeviceId);

  useEffect(() => {
    onStatusSync?.({
      trackingEnabled: isDriver ? trackingEnabled : false,
      supervisorPinConfigured,
      deviceId: isDriver ? effectiveDeviceId : null,
    });
  }, [trackingEnabled, supervisorPinConfigured, effectiveDeviceId, isDriver, onStatusSync]);

  // Persist GPS precision mode choice
  const togglePrecisionMode = useCallback(() => {
    setPrecisionMode((prev) => {
      const next = prev === 'high_precision' ? 'standard' : 'high_precision';
      try {
        window.localStorage.setItem('mgtrack_gps_precision_v1', next);
      } catch {
        // ignore storage errors
      }
      notify(
        next === 'high_precision'
          ? 'Walk / Off-Road Precision GPS enabled (captures yard & doorway footpaths).'
          : 'Standard Highway GPS smoothing restored.'
      );
      return next;
    });
  }, [notify]);

  const toggleLiteMode = useCallback(() => {
    const next = !liteMode;
    setLiteMode(next);
    notify(
      next
        ? 'Lite / Low-Data Mode ON — 60s GPS batching, Street tiles, no tile pre-downloads & animations off.'
        : 'Standard Full-Feature Mode restored.'
    );
  }, [liteMode, setLiteMode, notify]);

  // Sync real-time battery & cellular signal telemetry from tracked field/staff phone
  useEffect(() => {
    if (!canTrackSelf || !trackingDeviceId || !deviceTelemetry.isOnline) return;
    if (!smartSyncDecision.allowedGpsUpload) return;
    const sig = `${deviceTelemetry.batteryPct}|${deviceTelemetry.batteryCharging}|${deviceTelemetry.signalBars}|${deviceTelemetry.signalType}`;
    const now = Date.now();
    const minIntervalMs = liteMode ? 60_000 : 15_000;
    const shouldSend =
      lastTelemetryPushRef.current.atMs === 0 ||
      sig !== lastTelemetryPushRef.current.sig ||
      now - lastTelemetryPushRef.current.atMs >= minIntervalMs;
    if (!shouldSend) return;

    lastTelemetryPushRef.current = { atMs: now, sig };
    apiFetch('/api/live-location/telemetry', {
      method: 'POST',
      body: JSON.stringify({
        device_id: trackingDeviceId,
        battery_pct: deviceTelemetry.batteryPct,
        battery_charging: deviceTelemetry.batteryCharging,
        signal_bars: deviceTelemetry.signalBars,
        signal_type: deviceTelemetry.signalType,
        signal_rtt_ms: deviceTelemetry.signalRttMs,
      }),
    }).catch(() => {});
  }, [
    canTrackSelf,
    trackingDeviceId,
    smartSyncDecision.allowedGpsUpload,
    liteMode,
    deviceTelemetry.isOnline,
    deviceTelemetry.batteryPct,
    deviceTelemetry.batteryCharging,
    deviceTelemetry.signalBars,
    deviceTelemetry.signalType,
    deviceTelemetry.signalRttMs,
  ]);

  // Monitor battery < 15% (while unplugged) and immediately warn dispatcher + driver
  useEffect(() => {
    if (!isDriver || !effectiveDeviceId) return;
    const pct = deviceTelemetry.batteryPct;
    const charging = Boolean(deviceTelemetry.batteryCharging);
    if (charging || (pct !== null && pct >= 20)) {
      lastLowBattDispatchAtRef.current = 0;
      return;
    }
    if (pct === null || pct >= 15) return;

    const now = Date.now();
    if (now - lastLowBattDispatchAtRef.current < 300_000) return;
    lastLowBattDispatchAtRef.current = now;

    notify(`Low battery (${pct}%) — dispatcher alerted. Plug phone into cab charger.`);

    const payload = {
      device_id: effectiveDeviceId,
      kind: 'low_battery',
      battery_pct: pct,
      details: `Driver phone battery dropped to ${pct}% while unplugged.`,
      latitude: lastPositionRef.current.lat,
      longitude: lastPositionRef.current.lon,
    };

    if (navigator.onLine) {
      apiFetch('/api/live-location/tamper-event', {
        method: 'POST',
        body: JSON.stringify(payload),
      }).catch(() => {
        enqueueOfflineAction({
          kind: 'tamper',
          url: '/api/live-location/tamper-event',
          method: 'POST',
          body: payload,
          createdAtMs: now,
        })
          .then(() => refreshOutboxCount())
          .catch(() => {});
      });
    } else {
      enqueueOfflineAction({
        kind: 'tamper',
        url: '/api/live-location/tamper-event',
        method: 'POST',
        body: payload,
        createdAtMs: now,
      })
        .then(() => refreshOutboxCount())
        .catch(() => {});
    }
  }, [
    isDriver,
    effectiveDeviceId,
    deviceTelemetry.batteryPct,
    deviceTelemetry.batteryCharging,
    notify,
  ]);

  const refreshOutboxCount = useCallback(async () => {
    const count = await getOutboxCount();
    setOutboxCount(count);
  }, []);

  const refreshLocalDailyStats = useCallback(
    async (devId?: number | null) => {
      if (!devId) return;
      const local = await getLocalDailyRoute(devId, today);
      setLocalRoutePoints(local.record?.points || []);
      setUnsyncedPointsCount(local.unsyncedCount);
      setLocalDistanceKm(local.distanceKm);
    },
    [today]
  );

  const loadData = useCallback(async () => {
    try {
      const [locRes, delRes, secRes] = await Promise.all([
        apiFetch<{ tracks: TrackSummary[]; geofences: Geofence[] }>(
          `/api/live-locations?date=${encodeURIComponent(today)}`
        ),
        apiFetch<{ deliveries: DailyDelivery[] }>(
          `/api/deliveries?date=${encodeURIComponent(today)}`
        ),
        apiFetch<{ management_phone: string; supervisor_pin_configured: boolean }>(
          '/api/security/settings'
        ),
      ]);
      setTracks(locRes.tracks);
      setGeofences(locRes.geofences);
      setDeliveries(delRes.deliveries);
      setManagementPhone(secRes.management_phone);
      setSupervisorPinConfigured(secRes.supervisor_pin_configured);

      const mine = isDriver
        ? locRes.tracks.find((t) => t.user_id === user.id) || null
        : locRes.tracks.find((t) => t.device_id === selectedDeviceId) ||
          locRes.tracks[0] ||
          null;
      const myOwn = locRes.tracks.find((t) => t.user_id === user.id) || null;
      if (myOwn) {
        setPersonalDeviceId(myOwn.device_id);
      }

      if (mine) {
        if (mine.latest) {
          lastPositionRef.current = {
            lat: mine.latest.latitude,
            lon: mine.latest.longitude,
          };
          if (!lastSensorFixRef.current) {
            lastSensorFixRef.current = {
              latitude: mine.latest.latitude,
              longitude: mine.latest.longitude,
              accuracy_m: mine.latest.accuracy_m,
              timeMs: Date.now() - 10_000,
            };
          }
        }
        if (
          motionStateRef.current.anchorLat === null &&
          mine.anchor_latitude != null &&
          mine.anchor_longitude != null
        ) {
          motionStateRef.current.anchorLat = mine.anchor_latitude;
          motionStateRef.current.anchorLon = mine.anchor_longitude;
          motionStateRef.current.motionState = mine.motion_state ?? 'parked';
          motionStateRef.current.walkDistanceM = mine.walk_distance_m ?? 0;
          motionStateRef.current.jitterSuppressedCount = mine.jitter_suppressed_count ?? 0;
        }
        setMotionDiagnostics({
          motionState: mine.motion_state ?? motionStateRef.current.motionState,
          walkDistanceM: mine.walk_distance_m ?? motionStateRef.current.walkDistanceM,
          anchorLat: mine.anchor_latitude ?? motionStateRef.current.anchorLat,
          anchorLon: mine.anchor_longitude ?? motionStateRef.current.anchorLon,
          jitterFilteredCount:
            mine.jitter_suppressed_count ?? motionStateRef.current.jitterSuppressedCount,
          lastReason: mine.last_filter_reason ?? motionStateRef.current.lastFilterReason,
        });
        setSelectedDeviceId(mine.device_id);
        await refreshLocalDailyStats(myOwn?.device_id ?? mine.device_id);
        if (!trackingInitialized) {
          if (isDriver) {
            setTrackingEnabled(mine.tracking_paused_at ? false : true);
          } else {
            setTrackingEnabled(Boolean(myOwn?.is_sharing_live));
          }
          setTrackingInitialized(true);
        }
      } else {
        setSelectedDeviceId(null);
        if (!trackingInitialized) {
          setTrackingEnabled(Boolean(myOwn?.is_sharing_live));
          setTrackingInitialized(true);
        }
      }
    } catch {
      if (isReadOnlyViewer) {
        if (!trackingInitialized) {
          setTrackingEnabled(false);
          setTrackingInitialized(true);
        }
        return;
      }
      // Offline cold-start / signal-loss fallback: reconstruct stops, geofences & local daily route
      const sessionProfile = await getOfflineSessionProfile();
      const fallbackDevId =
        selectedDeviceId ?? initialDeviceId ?? sessionProfile?.device?.id ?? (isDriver ? null : 1);
      if (!fallbackDevId) {
        if (!trackingInitialized) {
          setTrackingEnabled(false);
          setTrackingInitialized(true);
        }
        return;
      }
      const [cached, local] = await Promise.all([
        getOfflineRoutePack(fallbackDevId, today),
        getLocalDailyRoute(fallbackDevId, today),
      ]);
      const localPts = local.record?.points || [];
      setLocalRoutePoints(localPts);
      setUnsyncedPointsCount(local.unsyncedCount);
      setLocalDistanceKm(local.distanceKm);

      if (cached) {
        setOfflinePack(cached.pack);
        setPackSavedAt(cached.savedAtMs);
        setDeliveries((prev) => (prev.length > 0 ? prev : cached.pack.stops));
        setGeofences((prev) => (prev.length > 0 ? prev : cached.pack.geofences));
        setManagementPhone(cached.pack.management_phone);
        setSupervisorPinConfigured(cached.pack.supervisor_pin_configured);
      }

      const resolvedDevId = cached?.pack.device_id ?? fallbackDevId;
      setSelectedDeviceId((prev) => prev ?? resolvedDevId);
      if (!trackingInitialized) setTrackingInitialized(true);

      const mappedPoints: LocationPoint[] = localPts.map((pt, idx) => ({
        id: idx + 1,
        device_id: resolvedDevId,
        user_id: user.id,
        latitude: pt.latitude,
        longitude: pt.longitude,
        accuracy_m: pt.accuracy_m,
        speed_mps: pt.speed_mps,
        heading_deg: pt.heading_deg ?? null,
        recorded_at: pt.recorded_at,
        source: 'browser',
      }));
      const latestPt = mappedPoints[mappedPoints.length - 1] ?? null;
      if (latestPt) {
        lastPositionRef.current = { lat: latestPt.latitude, lon: latestPt.longitude };
      }

      const syntheticTrack: TrackSummary = {
        device_id: resolvedDevId,
        user_id: user.id,
        user_name: user.full_name,
        device_label: sessionProfile?.device?.device_label || 'Offline Mobile Unit',
        truck_plate:
          cached?.pack.truck_plate ||
          sessionProfile?.device?.truck_plate ||
          local.record?.truckPlate ||
          'Driver Unit',
        unit_label: sessionProfile?.device?.unit_label || null,
        role: user.role,
        last_seen_at: latestPt?.recorded_at ?? null,
        active_geofence_id: null,
        active_geofence_label: null,
        speed_mps: latestPt?.speed_mps ?? 0,
        accuracy_m: latestPt?.accuracy_m ?? null,
        is_sharing_live: false,
        tracking_paused_at: null,
        latest: latestPt,
        points: mappedPoints,
      };
      setTracks((prev) => (prev.length > 0 ? prev : [syntheticTrack]));
    }
    await refreshOutboxCount();
  }, [
    today,
    selectedDeviceId,
    initialDeviceId,
    user.id,
    user.full_name,
    isDriver,
    isReadOnlyViewer,
    trackingInitialized,
    refreshOutboxCount,
    refreshLocalDailyStats,
  ]);

  const loadMessages = useCallback(
    async (devId?: number | null) => {
      try {
        const qs = devId ? `?device_id=${devId}` : '';
        const res = await apiFetch<{
          messages: DispatchMessage[];
          management_phone: string;
        }>(`/api/messages${qs}`);
        setMessages(res.messages);
        if (res.management_phone) setManagementPhone(res.management_phone);
      } catch {
        // Offline safe
      }
    },
    []
  );

  // Save/Download Route Offline into IndexedDB + warm map tiles
  const handleSaveRouteOffline = useCallback(
    async (silent = false) => {
      if (isReadOnlyViewer) return;
      const targetDev = effectiveDeviceId;
      if (!targetDev || !navigator.onLine) {
        if (!silent) notify('Connect briefly to download latest route onto phone.');
        return;
      }
      if (!silent) setSavingOffline(true);
      try {
        const res = await apiFetch<{ pack: OfflineRoutePack }>(
          `/api/mobile/offline-pack?device_id=${targetDev}&date=${encodeURIComponent(today)}`
        );
        await saveOfflineRoutePack(res.pack);
        setOfflinePack(res.pack);
        setPackSavedAt(Date.now());
        setManagementPhone(res.pack.management_phone);
        setSupervisorPinConfigured(res.pack.supervisor_pin_configured);
        const warmed = liteMode ? 0 : await prewarmRouteTiles(res.pack.planned_road.coordinates);
        if (!silent) {
          notify(
            `Route saved offline (${res.pack.stops.length} stops · ${(
              res.pack.planned_road.distance_m / 1000
            ).toFixed(1)} km${liteMode ? ' · tile prefetch skipped in Lite Mode' : ` · ${warmed} map tiles cached`}).`
          );
        }
      } catch (err: unknown) {
        if (!silent) {
          notify(err instanceof Error ? err.message : 'Unable to save offline route.');
        }
      } finally {
        if (!silent) setSavingOffline(false);
      }
    },
    [effectiveDeviceId, today, isReadOnlyViewer, liteMode, notify]
  );

  // Initial load + IndexedDB cache hydration + WebSocket stream with reconnect resync
  useEffect(() => {
    loadData();
    const disconnect = connectTrackingWs(
      (msg) => {
        if (msg.type === 'location:update') {
          setTracks((prev) =>
            prev.map((t) => (t.device_id === msg.track.device_id ? msg.track : t))
          );
        } else if (msg.type === 'delivery:update') {
          setDeliveries((prev) =>
            prev.map((d) => (d.id === msg.delivery.id ? msg.delivery : d))
          );
        } else if (msg.type === 'message:created') {
          setMessages((prev) => {
            if (prev.some((m) => m.id === msg.message.id)) return prev;
            return [msg.message, ...prev].slice(0, 120);
          });
          if (msg.message.sender_role !== 'driver_agent') {
            notify(`Dispatch: ${msg.message.body}`);
          }
        }
      },
      {
        onStatusChange: (connected) => {
          if (connected) {
            if (needsWsResyncRef.current) {
              needsWsResyncRef.current = false;
              loadData();
            }
            hasWsConnectedRef.current = true;
          } else if (hasWsConnectedRef.current) {
            needsWsResyncRef.current = true;
          }
        },
      }
    );
    return disconnect;
  }, [user.id, loadData, notify]);

  const BATCH_SYNC_INTERVAL_MS = Math.max(
    liteMode ? 60_000 : 20_000,
    smartSyncDecision.recommendedIntervalMs
  );

  const syncAllOfflineData = useCallback(
    async (manual = false) => {
      if (!navigator.onLine) {
        if (manual) notify('Phone is still offline — daily route remains safely saved locally.');
        return;
      }
      const gate = evaluateSmartSyncGate(deviceTelemetryRef.current, smartSyncPolicy);
      if (!manual && !gate.allowedGpsUpload && !gate.allowedOutboxUpload) {
        nextBatchAtMsRef.current = Date.now() + gate.recommendedIntervalMs;
        setBatchCountdownSec(Math.round(gate.recommendedIntervalMs / 1000));
        return;
      }
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      if (manual) setSyncingNow(true);
      try {
        const targetId = canTrackSelf ? trackingDeviceId : null;
        let uploadedPts = 0;
        if (targetId && (manual || gate.allowedGpsUpload)) {
          const batchRes = await syncAllLocalRoutesForDevice(
            targetId,
            manual ? undefined : { maxPoints: gate.maxPointsPerCycle }
          );
          uploadedPts = batchRes.uploaded;
          await refreshLocalDailyStats(targetId);
        }
        const outboxRes =
          manual || gate.allowedOutboxUpload
            ? await flushOfflineOutbox()
            : { synced: 0, remaining: outboxCount };
        await refreshOutboxCount();
        lastBatchSyncAtMsRef.current = Date.now();
        const nextIntervalMs = Math.max(
          liteMode ? 60_000 : 20_000,
          gate.recommendedIntervalMs
        );
        nextBatchAtMsRef.current = Date.now() + nextIntervalMs;
        setBatchCountdownSec(Math.round(nextIntervalMs / 1000));

        const totalSynced = uploadedPts + outboxRes.synced;
        if (totalSynced > 0) {
          if (manual || outboxRes.synced > 0) {
            notify(
              `Synced ${uploadedPts} GPS fix(es)${
                outboxRes.synced > 0 ? ` and ${outboxRes.synced} queued action(s)` : ''
              } to dispatch.`
            );
          }
          await loadData();
        } else if (manual) {
          notify('Daily route is already up to date on server.');
        }
      } finally {
        syncInFlightRef.current = false;
        if (manual) setSyncingNow(false);
      }
    },
    [
      canTrackSelf,
      trackingDeviceId,
      smartSyncPolicy,
      liteMode,
      outboxCount,
      refreshLocalDailyStats,
      refreshOutboxCount,
      loadData,
      notify,
    ]
  );

  // Auto-load & persist Offline Route Pack + local route stats whenever device changes
  useEffect(() => {
    if (!effectiveDeviceId) return;
    getOfflineRoutePack(effectiveDeviceId, today).then((cached) => {
      if (cached) {
        setOfflinePack(cached.pack);
        setPackSavedAt(cached.savedAtMs);
      }
    });
    refreshLocalDailyStats(effectiveDeviceId);
    loadMessages(effectiveDeviceId);
    if (navigator.onLine) {
      handleSaveRouteOffline(true);
    }
  }, [effectiveDeviceId, today, loadMessages, handleSaveRouteOffline, refreshLocalDailyStats]);

  // Connectivity listener + 30-second IndexedDB route batch & outbox flush scheduler
  useEffect(() => {
    const onOnlineEvent = async () => {
      setIsOnline(true);
      await syncAllOfflineData(false);
    };
    const onOfflineEvent = () => setIsOnline(false);
    const onFlushHidden = () => {
      if (document.visibilityState === 'hidden' && navigator.onLine) {
        syncAllOfflineData(false);
      }
    };
    const onPageHideFlush = () => {
      if (navigator.onLine) {
        syncAllOfflineData(false);
      }
    };

    window.addEventListener('online', onOnlineEvent);
    window.addEventListener('offline', onOfflineEvent);
    window.addEventListener('pagehide', onPageHideFlush);
    document.addEventListener('visibilitychange', onFlushHidden);

    const timer = window.setInterval(() => {
      const onlineNow = navigator.onLine;
      setIsOnline(onlineNow);
      const remainingSec = Math.max(
        0,
        Math.ceil((nextBatchAtMsRef.current - Date.now()) / 1000)
      );
      setBatchCountdownSec(remainingSec);
      if (remainingSec <= 0) {
        nextBatchAtMsRef.current = Date.now() + BATCH_SYNC_INTERVAL_MS;
        if (onlineNow) {
          syncAllOfflineData(false);
        }
      }
    }, 1000);
    return () => {
      window.removeEventListener('online', onOnlineEvent);
      window.removeEventListener('offline', onOfflineEvent);
      window.removeEventListener('pagehide', onPageHideFlush);
      document.removeEventListener('visibilitychange', onFlushHidden);
      window.clearInterval(timer);
    };
  }, [syncAllOfflineData, BATCH_SYNC_INTERVAL_MS]);

  // Screen Wake Lock keeping cab display awake while driver tracking is active
  useEffect(() => {
    const acquireWakeLock = async () => {
      if (!isDriver || !trackingEnabled || document.visibilityState !== 'visible') return;
      const wl = (
        navigator as unknown as {
          wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> };
        }
      ).wakeLock;
      if (!wl) return;
      try {
        wakeLockRef.current = await wl.request('screen');
        setWakeLockActive(true);
      } catch {
        setWakeLockActive(false);
      }
    };

    if (isDriver && trackingEnabled) {
      acquireWakeLock();
    } else if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
      setWakeLockActive(false);
    }

    const onVis = () => {
      if (document.visibilityState === 'visible' && isDriver && trackingEnabled) {
        acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [isDriver, trackingEnabled]);

  // Anti-Tamper / Uncloseable Guards (beforeunload warning + background/close beacon)
  useEffect(() => {
    if (!isDriver || !trackingEnabled) return;

    const sendTamperBeacon = (kind: 'app_closed' | 'gps_disabled', details: string) => {
      const now = Date.now();
      if (now - lastTamperSentRef.current < 25_000) return;
      lastTamperSentRef.current = now;

      const payload = {
        device_id: effectiveDeviceId,
        kind,
        details,
        latitude: lastPositionRef.current.lat,
        longitude: lastPositionRef.current.lon,
      };

      const token = getSessionToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'MGTrack',
      };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      fetch('/api/live-location/tamper-event', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        credentials: 'include',
        keepalive: true,
      }).catch(() => {
        enqueueOfflineAction({
          kind: 'tamper',
          url: '/api/live-location/tamper-event',
          method: 'POST',
          body: payload,
          createdAtMs: now,
        }).catch(() => {});
      });
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isDriver) return;
      sendTamperBeacon('app_closed', 'Driver attempted to close or reload active shift tab.');
      e.preventDefault();
      e.returnValue = '';
    };

    const handlePageHide = () => {
      if (!isDriver) return;
      sendTamperBeacon('app_closed', 'Shift app closed or navigated away mid-route.');
    };

    const handleVisibilityChange = () => {
      if (!isDriver) return;
      if (document.visibilityState === 'hidden') {
        sendTamperBeacon('app_closed', 'Driver minimized or switched away from active shift screen.');
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [trackingEnabled, isDriver, effectiveDeviceId]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      notify('Fullscreen unsupported in this embedded view.');
    }
  };

  // Persistent Local-First Push GPS Fix helper (saves every fix in IndexedDB; batch uploads every 30s)
  const pushGpsFix = useCallback(
    async (
      lat: number,
      lon: number,
      speedMps = 0,
      accuracyM = 8,
      immediateFlush = false,
      motionMeta?: {
        headingDeg?: number | null;
        motionState?: MotionState;
        walkDistanceM?: number;
        anchorLatitude?: number | null;
        anchorLongitude?: number | null;
        jitterSuppressedCount?: number;
      }
    ) => {
      if (!canTrackSelf || isReadOnlyViewer) return;
      const targetId = trackingDeviceId;
      if (!targetId) return;
      lastPositionRef.current = { lat, lon };

      // Immediate local geofence hit detection with 20m exit hysteresis (prevents banner flicker on edge)
      const activeGfList = geofences.length > 0 ? geofences : offlinePack?.geofences || [];
      let hit = evaluateLocalGeofenceHit(lat, lon, activeGfList);
      if (!hit && localFenceHitRef.current) {
        const prevFence = localFenceHitRef.current.geofence;
        const distOut = haversineMetersShared(lat, lon, prevFence.latitude, prevFence.longitude);
        if (distOut <= prevFence.radius_m + 20) {
          hit = { geofence: prevFence, distanceM: Math.round(distOut) };
        }
      }
      localFenceHitRef.current = hit;
      setLocalFenceHit(hit);

      const liveTel = deviceTelemetryRef.current;
      const batteryPct: number | null = liveTel.batteryPct;
      const batteryCharging: boolean | null = liveTel.batteryCharging;

      const nowMs = Date.now();
      const recordedAt = manilaTimestamp();
      const clientId = `web-${targetId}-${nowMs}-${Math.random().toString(36).slice(2, 6)}`;
      const truckPlate = activeTrack?.truck_plate || offlinePack?.truck_plate || null;
      const resolvedHeading =
        motionMeta?.headingDeg != null && Number.isFinite(motionMeta.headingDeg)
          ? Math.round(((motionMeta.headingDeg % 360) + 360) % 360)
          : null;

      // Step 1: Write every coordinate into IndexedDB recorded_routes FIRST (local-first batching)
      const localRecord = await appendLocalRoutePoint(targetId, today, truckPlate, {
        client_id: clientId,
        latitude: lat,
        longitude: lon,
        accuracy_m: accuracyM,
        speed_mps: speedMps,
        heading_deg: resolvedHeading,
        recorded_at: recordedAt,
        client_timestamp_ms: nowMs,
        battery_pct: batteryPct,
        battery_charging: batteryCharging,
        signal_bars: liveTel.signalBars,
        signal_type: liveTel.signalType,
        signal_rtt_ms: liveTel.signalRttMs,
        precision_mode: precisionMode,
        movement_noise_threshold_m: movementNoiseThresholdM,
        motion_state: motionMeta?.motionState,
        walk_distance_m: motionMeta?.walkDistanceM,
        geofence_name: hit?.geofence.name ?? null,
        synced: false,
      });
      const unsyncedTotal = localRecord.points.filter((p) => !p.synced).length;
      setLocalRoutePoints(localRecord.points);
      setUnsyncedPointsCount(unsyncedTotal);
      setLocalDistanceKm(computeLocalRouteDistanceKm(localRecord.points));

      // Optimistically update local track preview & speed clues immediately (offline & online)
      const ptObj: LocationPoint = {
        id: localRecord.points.length,
        device_id: targetId,
        user_id: user.id,
        latitude: lat,
        longitude: lon,
        accuracy_m: accuracyM,
        speed_mps: speedMps,
        heading_deg: resolvedHeading,
        recorded_at: recordedAt,
        source: 'browser',
        motion_state: motionMeta?.motionState,
        walk_distance_m: motionMeta?.walkDistanceM,
      };
      setTracks((prev) => {
        const idx = prev.findIndex((t) => t.device_id === targetId);
        if (idx === -1) return prev;
        const copy = [...prev];
        const t = copy[idx];
        copy[idx] = {
          ...t,
          speed_mps: speedMps,
          accuracy_m: accuracyM,
          heading_deg: resolvedHeading ?? t.heading_deg,
          battery_pct: batteryPct ?? t.battery_pct,
          battery_charging: batteryCharging ?? t.battery_charging,
          signal_bars: liveTel.signalBars,
          signal_type: liveTel.signalType,
          signal_rtt_ms: liveTel.signalRttMs,
          last_seen_at: recordedAt,
          active_geofence_id: hit?.geofence.id ?? null,
          active_geofence_label: hit?.geofence.name ?? null,
          motion_state: motionMeta?.motionState ?? t.motion_state,
          walk_distance_m: motionMeta?.walkDistanceM ?? t.walk_distance_m,
          anchor_latitude: motionMeta?.anchorLatitude ?? t.anchor_latitude,
          anchor_longitude: motionMeta?.anchorLongitude ?? t.anchor_longitude,
          jitter_suppressed_count:
            motionMeta?.jitterSuppressedCount ?? t.jitter_suppressed_count,
          latest: ptObj,
          points: [...t.points, ptObj].slice(-1200),
        };
        return copy;
      });

      // Step 2: Flush immediately ONLY when Smart Background Sync gate allows GPS uploads,
      // and either manual Ping GPS, first fix of session, or batch threshold reached.
      const gate = smartSyncDecisionRef.current;
      const flushThreshold = Math.min(25, Math.max(15, gate.maxPointsPerCycle || 25));
      const shouldFlushNow =
        navigator.onLine &&
        gate.allowedGpsUpload &&
        (immediateFlush || lastBatchSyncAtMsRef.current === 0 || unsyncedTotal >= flushThreshold);

      if (shouldFlushNow) {
        await syncAllOfflineData(false);
      }
    },
    [
      canTrackSelf,
      isReadOnlyViewer,
      trackingDeviceId,
      geofences,
      offlinePack?.geofences,
      offlinePack?.truck_plate,
      activeTrack?.truck_plate,
      precisionMode,
      movementNoiseThresholdM,
      today,
      user.id,
      syncAllOfflineData,
    ]
  );

  // Auto-Start HelloTracks-Grade Browser Geolocation Watch + Wake Re-Lock + Adaptive Stall Watchdog
  useEffect(() => {
    if (!canTrackSelf || !trackingInitialized || !trackingDeviceId || isReadOnlyViewer) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    if (!trackingEnabled) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    if (!('geolocation' in navigator)) {
      setGeoWarning('GPS sensor unavailable on this desktop browser · use Ping GPS to test.');
      return;
    }

    let lastRawFixAtMs = Date.now();
    let adaptiveTargetMs = liteMode ? 15_000 : 4_000;

    const processSensorPosition = (pos: GeolocationPosition) => {
      const nowMs = Date.now();
      lastRawFixAtMs = nowMs;
      const acc = pos.coords.accuracy ?? 12;
      let speed = pos.coords.speed ?? 0;
      const sensorHeading =
        pos.coords.heading != null && Number.isFinite(pos.coords.heading) && pos.coords.heading >= 0
          ? pos.coords.heading
          : null;
      const prevSensor = lastSensorFixRef.current;

      const filtered = filterAndSmoothGpsFix(
        prevSensor,
        {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy_m: acc,
          speed_mps: speed,
          heading_deg: sensorHeading,
          source: 'browser',
          timeMs: nowMs,
        },
        {
          maxAccuracyM: precisionMode === 'high_precision' ? 60 : 75,
          allowFirstCoarseUpToM: 220,
          precisionMode,
          motionState: motionStateRef.current,
          movementNoiseThresholdM,
        }
      );

      adaptiveTargetMs = liteMode
        ? Math.max(12_000, filtered.recommendedSampleMs)
        : filtered.recommendedSampleMs;

      setMotionDiagnostics({
        motionState: filtered.motionState,
        walkDistanceM: filtered.walkDistanceM,
        anchorLat: filtered.anchorLatitude,
        anchorLon: filtered.anchorLongitude,
        jitterFilteredCount: filtered.jitterSuppressedCount,
        lastReason: filtered.accepted ? null : filtered.reason,
      });

      if (!filtered.accepted) {
        if (filtered.reason === 'low_accuracy' && !prevSensor) {
          setGeoWarning(`Waiting for accurate GPS lock (current ±${Math.round(acc)}m)…`);
        } else if (filtered.reason === 'stationary_jitter' || filtered.reason === 'multipath_bounce') {
          setGeoWarning(null);
          setTracks((prev) =>
            prev.map((t) =>
              t.device_id === effectiveDeviceId
                ? {
                    ...t,
                    motion_state: filtered.motionState,
                    walk_distance_m: filtered.walkDistanceM,
                    jitter_suppressed_count: filtered.jitterSuppressedCount,
                    last_filter_reason: filtered.reason,
                  }
                : t
            )
          );
        }
        return;
      }

      // Compute fallback instantaneous speed when browser omits coords.speed
      if ((!pos.coords.speed || pos.coords.speed <= 0.05) && prevSensor) {
        const dtSec = (nowMs - prevSensor.timeMs) / 1000;
        if (dtSec >= 1 && dtSec <= 120) {
          const distM = haversineMetersShared(
            prevSensor.latitude,
            prevSensor.longitude,
            filtered.latitude,
            filtered.longitude
          );
          speed = Math.min(34, Number((distM / dtSec).toFixed(2)));
        }
      }

      setGeoWarning(null);
      lastSensorFixRef.current = {
        latitude: filtered.latitude,
        longitude: filtered.longitude,
        accuracy_m: acc,
        heading_deg: filtered.headingDeg,
        timeMs: nowMs,
      };
      pushGpsFix(filtered.latitude, filtered.longitude, speed, acc, false, {
        headingDeg: filtered.headingDeg,
        motionState: filtered.motionState,
        walkDistanceM: filtered.walkDistanceM,
        anchorLatitude: filtered.anchorLatitude,
        anchorLongitude: filtered.anchorLongitude,
        jitterSuppressedCount: filtered.jitterSuppressedCount,
      });
    };

    const handleSensorError = (err: GeolocationPositionError) => {
      if (err.code === err.PERMISSION_DENIED) {
        setGeoWarning('Browser GPS permission denied · report sent to dispatch.');
        if (isDriver) {
          apiFetch('/api/live-location/tamper-event', {
            method: 'POST',
            body: JSON.stringify({
              device_id: effectiveDeviceId,
              kind: 'gps_disabled',
              details: 'Driver revoked or denied browser location permission.',
              latitude: lastPositionRef.current.lat,
              longitude: lastPositionRef.current.lon,
            }),
          }).catch(() => {});
        }
      }
    };

    const geoOptions: PositionOptions = {
      enableHighAccuracy: liteMode ? precisionMode === 'high_precision' : true,
      maximumAge: liteMode ? 8_000 : 0,
      timeout: liteMode ? 15_000 : 10_000,
    };

    watchIdRef.current = navigator.geolocation.watchPosition(
      processSensorPosition,
      handleSensorError,
      geoOptions
    );

    // Immediate fresh GPS re-lock when phone wakes or Chrome returns to foreground
    const requestFreshFix = () => {
      try {
        navigator.geolocation.getCurrentPosition(
          processSensorPosition,
          () => {},
          { enableHighAccuracy: true, maximumAge: 0, timeout: 8_000 }
        );
      } catch {
        // Ignore restricted browser geolocation calls
      }
    };

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        requestFreshFix();
      }
    };

    // Adaptive HelloTracks watchdog: nudges GPS if watchPosition stalls while moving or parked
    const watchdogTimer = window.setInterval(() => {
      const elapsed = Date.now() - lastRawFixAtMs;
      const stallLimit = Math.max(8_000, adaptiveTargetMs * 2);
      if (elapsed >= stallLimit && document.visibilityState === 'visible') {
        requestFreshFix();
      }
    }, 5_000);

    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('focus', requestFreshFix);

    return () => {
      window.clearInterval(watchdogTimer);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('focus', requestFreshFix);
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [
    trackingEnabled,
    trackingInitialized,
    trackingDeviceId,
    canTrackSelf,
    isDriver,
    effectiveDeviceId,
    isReadOnlyViewer,
    precisionMode,
    movementNoiseThresholdM,
    liteMode,
    pushGpsFix,
  ]);

  const gfMap = useMemo(() => {
    const src = geofences.length > 0 ? geofences : offlinePack?.geofences || [];
    return new Map(src.map((g) => [g.id, g]));
  }, [geofences, offlinePack?.geofences]);

  const sortedStops = useMemo(() => {
    const activePlate = activeTrack?.truck_plate || offlinePack?.truck_plate || null;
    const srcDeliveries = deliveries.length > 0 ? deliveries : offlinePack?.stops || [];
    const truckStops = srcDeliveries.filter(
      (d) =>
        !activePlate ||
        (d.truck_plate || '').toLowerCase() === activePlate.toLowerCase()
    );
    const curLat = activeTrack?.latest?.latitude ?? lastPositionRef.current.lat;
    const curLon = activeTrack?.latest?.longitude ?? lastPositionRef.current.lon;

    // Anchor sorting coordinate to >150m movements so GPS drift never swaps stop cards mid-tap
    if (
      !sortAnchorRef.current ||
      haversineMetersShared(
        sortAnchorRef.current.lat,
        sortAnchorRef.current.lon,
        curLat,
        curLon
      ) > 150
    ) {
      sortAnchorRef.current = { lat: curLat, lon: curLon };
    }
    const anchor = sortAnchorRef.current;

    return truckStops
      .map((stop) => {
        const gf = stop.geofence_id ? gfMap.get(stop.geofence_id) : null;
        const distKm = gf
          ? haversineKm(curLat, curLon, gf.latitude, gf.longitude)
          : null;
        const sortDistKm = gf
          ? haversineKm(anchor.lat, anchor.lon, gf.latitude, gf.longitude)
          : null;
        return { stop, gf, distKm, sortDistKm };
      })
      .sort((a, b) => {
        const aDone = a.stop.status === 'completed' ? 1 : 0;
        const bDone = b.stop.status === 'completed' ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        return (a.sortDistKm ?? 9999) - (b.sortDistKm ?? 9999);
      });
  }, [deliveries, offlinePack, activeTrack, gfMap]);

  // Detect active customer stop for zero-intervention 1-tap POD confirmation
  const detectedAtCustomer = useMemo(() => {
    const activeGfId = localFenceHit?.geofence.id ?? activeTrack?.active_geofence_id ?? null;
    if (!activeGfId) return null;
    const match = sortedStops.find(
      (s) => s.stop.geofence_id === activeGfId && s.stop.status !== 'completed'
    );
    if (!match) return null;
    return match;
  }, [localFenceHit, activeTrack?.active_geofence_id, sortedStops]);

  useEffect(() => {
    if (detectedAtCustomer) {
      const storageKey = `mgtrack_arrived_since_${today}_${effectiveDeviceId ?? 0}_${detectedAtCustomer.stop.id}`;
      let startMs = Date.now();
      try {
        const stored = window.localStorage.getItem(storageKey);
        const parsed = stored ? Number(stored) : NaN;
        if (Number.isFinite(parsed) && parsed > 0 && Date.now() - parsed <= 8 * 3600_000) {
          startMs = parsed;
        } else {
          window.localStorage.setItem(storageKey, String(startMs));
        }
      } catch {
        // ignore storage errors
      }
      setArrivedSinceMs(startMs);
      setDwellSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    } else {
      setArrivedSinceMs(null);
      setDwellSeconds(0);
    }
  }, [detectedAtCustomer?.stop.id, today, effectiveDeviceId]);

  useEffect(() => {
    if (!arrivedSinceMs) return;
    const iv = window.setInterval(() => {
      setDwellSeconds(Math.max(0, Math.floor((Date.now() - arrivedSinceMs) / 1000)));
    }, 1000);
    return () => window.clearInterval(iv);
  }, [arrivedSinceMs]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pinModalOpen) setPinModalOpen(false);
      else if (pinCustomerOpen) setPinCustomerOpen(false);
      else if (podStop) setPodStop(null);
      else if (commsOpen) setCommsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pinModalOpen, pinCustomerOpen, podStop, commsOpen]);

  const executeToggleTracking = async (
    next: boolean,
    opts?: { supervisor_pin?: string; emergency_override?: boolean }
  ) => {
    const devId = trackingDeviceId;
    if (isDriver && !devId) return;
    try {
      const res = await apiFetch<{ ok: boolean; device?: { id: number } }>(
        '/api/live-location/tracking-toggle',
        {
          method: 'POST',
          body: JSON.stringify({
            device_id: devId || undefined,
            enabled: next,
            latitude: activeTrack?.latest?.latitude ?? lastPositionRef.current.lat,
            longitude: activeTrack?.latest?.longitude ?? lastPositionRef.current.lon,
            supervisor_pin: opts?.supervisor_pin,
            emergency_override: opts?.emergency_override,
          }),
        }
      );
      if (res.device?.id) {
        setPersonalDeviceId(res.device.id);
      }
      setTrackingEnabled(next);
      setPinModalOpen(false);
      setPinInput('');
      setPinError(null);
      notify(
        next
          ? canOptInTrack
            ? 'Live GPS sharing ON — your device is now visible on the Live Map.'
            : 'Live GPS tracking resumed.'
          : canOptInTrack
          ? 'Location sharing turned OFF (opt-in paused).'
          : 'Live tracking paused (Dispatcher notified).'
      );
      loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to change tracking state.';
      if (pinModalOpen) setPinError(msg);
      else notify(msg);
    }
  };

  const openRegisterPhoneModal = useCallback(() => {
    setRegisterLabel(activeTrack?.device_label || detectDefaultHandsetLabel(user.full_name));
    setRegisterTruckPlate(activeTrack?.truck_plate || '');
    setRegisterModalOpen(true);
    if (isDriver && availableTrucks.length === 0 && navigator.onLine) {
      apiFetch<{ trucks: FleetTruck[] }>('/api/fleet')
        .then((res) => {
          setAvailableTrucks(res.trucks.filter((t) => t.status === 'active'));
        })
        .catch(() => {});
    }
  }, [activeTrack?.device_label, activeTrack?.truck_plate, availableTrucks.length, isDriver, user.full_name]);

  const handleSelfRegisterPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegisteringPhone(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        device: Device;
        device_token: string;
        created: boolean;
      }>('/api/devices/self-register', {
        method: 'POST',
        body: JSON.stringify({
          device_label: registerLabel.trim() || detectDefaultHandsetLabel(user.full_name),
          platform:
            typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '')
              ? 'android'
              : 'mobile_web',
          truck_plate: isDriver ? registerTruckPlate.trim() || null : null,
          enable_tracking: true,
        }),
      });
      try {
        window.localStorage.setItem('mgtrack_paired_device_token', res.device_token);
        const bridge = (
          window as unknown as {
            MgTrackNative?: {
              configureDevice?: (
                apiBaseUrl: string,
                deviceToken: string,
                truckPlate: string,
                wifiOnly: boolean
              ) => void;
              setSmartSyncPolicy?: (policyJson: string) => void;
            };
          }
        ).MgTrackNative;
        const wifiOnly =
          smartSyncPolicy.mode === 'wifi_only' || smartSyncPolicy.mode === 'charging_wifi';
        bridge?.configureDevice?.(
          window.location.origin,
          res.device_token,
          res.device.truck_plate || '',
          wifiOnly
        );
        bridge?.setSmartSyncPolicy?.(JSON.stringify(smartSyncPolicy));
      } catch {
        // Ignore browser storage/native bridge errors
      }
      setPairedDeviceToken(res.device_token);
      setIsPhonePaired(true);
      setPersonalDeviceId(res.device.id);
      setSelectedDeviceId(res.device.id);
      setTrackingEnabled(true);
      setRegisterModalOpen(false);
      onDeviceRegistered?.(res.device);
      notify('This phone is now registered & live tracking is active!');
      await loadData();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to register this phone.');
    } finally {
      setRegisteringPhone(false);
    }
  };

  const handleToggleTracking = async () => {
    if (!isDriver && !canOptInTrack) return;
    if (!trackingEnabled) {
      await executeToggleTracking(true);
      return;
    }
    if (isDriver && supervisorPinConfigured) {
      setPinInput('');
      setPinError(null);
      setPinModalOpen(true);
      return;
    }
    await executeToggleTracking(false);
  };

  const handleStepSimulatedGps = async () => {
    if (!canTrackSelf) return;
    if (!trackingEnabled) {
      notify(
        canOptInTrack
          ? 'Turn on "Share My Location" first to send live GPS updates.'
          : 'Live tracking is paused — resume tracking first.'
      );
      return;
    }
    const baseLat = activeTrack?.latest?.latitude ?? lastPositionRef.current.lat;
    const baseLon = activeTrack?.latest?.longitude ?? lastPositionRef.current.lon;
    const nextStop = sortedStops.find((s) => s.stop.status !== 'completed' && s.gf);
    let targetLat = baseLat - 0.0018;
    let targetLon = baseLon - 0.0018;
    if (nextStop?.gf) {
      const distM = haversineMetersShared(baseLat, baseLon, nextStop.gf.latitude, nextStop.gf.longitude);
      if (distM <= 220) {
        targetLat = nextStop.gf.latitude;
        targetLon = nextStop.gf.longitude;
      } else {
        const ratio = 220 / distM;
        targetLat = baseLat + (nextStop.gf.latitude - baseLat) * ratio;
        targetLon = baseLon + (nextStop.gf.longitude - baseLon) * ratio;
      }
    }
    const nowMs = Date.now();
    lastSensorFixRef.current = {
      latitude: Number(targetLat.toFixed(6)),
      longitude: Number(targetLon.toFixed(6)),
      accuracy_m: 6,
      timeMs: nowMs,
    };
    motionStateRef.current.anchorLat = Number(targetLat.toFixed(6));
    motionStateRef.current.anchorLon = Number(targetLon.toFixed(6));
    motionStateRef.current.motionState = 'driving';
    motionStateRef.current.walkDistanceM = 0;
    await pushGpsFix(Number(targetLat.toFixed(6)), Number(targetLon.toFixed(6)), 11.5, 6, true, {
      motionState: 'driving',
      walkDistanceM: 0,
      anchorLatitude: Number(targetLat.toFixed(6)),
      anchorLongitude: Number(targetLon.toFixed(6)),
    });
    notify(
      navigator.onLine
        ? 'Sent live GPS update along route.'
        : 'Offline: route point saved locally on phone until online.'
    );
  };

  const handleSimulateWalkDeviation = async () => {
    if (!isDriver) return;
    const baseLat = activeTrack?.anchor_latitude ?? activeTrack?.latest?.latitude ?? lastPositionRef.current.lat;
    const baseLon = activeTrack?.anchor_longitude ?? activeTrack?.latest?.longitude ?? lastPositionRef.current.lon;
    const nowMs = Date.now();

    // Ensure parked cab anchor exists cleanly at baseLat/baseLon
    if (motionStateRef.current.anchorLat === null) {
      motionStateRef.current.anchorLat = baseLat;
      motionStateRef.current.anchorLon = baseLon;
    }

    // Offset ~12 meters northeast at ~1.3 m/s walking pace with 6m accuracy
    const walkLat = Number((baseLat + 0.00008).toFixed(7));
    const walkLon = Number((baseLon + 0.00008).toFixed(7));
    const prev = lastSensorFixRef.current ?? {
      latitude: baseLat,
      longitude: baseLon,
      accuracy_m: 6,
      timeMs: nowMs - 10_000,
    };

    const filtered = filterAndSmoothGpsFix(
      prev,
      {
        latitude: walkLat,
        longitude: walkLon,
        accuracy_m: 6,
        speed_mps: 1.3,
        source: 'browser',
        timeMs: nowMs,
      },
      {
        precisionMode: 'high_precision',
        motionState: motionStateRef.current,
        movementNoiseThresholdM,
      }
    );

    setMotionDiagnostics({
      motionState: filtered.motionState,
      walkDistanceM: filtered.walkDistanceM,
      anchorLat: filtered.anchorLatitude,
      anchorLon: filtered.anchorLongitude,
      jitterFilteredCount: filtered.jitterSuppressedCount,
      lastReason: filtered.accepted ? null : filtered.reason,
    });

    if (filtered.accepted) {
      lastSensorFixRef.current = {
        latitude: filtered.latitude,
        longitude: filtered.longitude,
        accuracy_m: 6,
        timeMs: nowMs,
      };
      await pushGpsFix(filtered.latitude, filtered.longitude, 1.3, 6, true, {
        motionState: filtered.motionState,
        walkDistanceM: filtered.walkDistanceM,
        anchorLatitude: filtered.anchorLatitude,
        anchorLongitude: filtered.anchorLongitude,
        jitterSuppressedCount: filtered.jitterSuppressedCount,
      });
      notify(
        `Detected true walk: ~${filtered.walkDistanceM} m from parked cab (${filtered.motionState}).`
      );
    }
  };

  const handleSimulateJitterBounce = async () => {
    if (!isDriver) return;
    const anchorLat = activeTrack?.anchor_latitude ?? activeTrack?.latest?.latitude ?? lastPositionRef.current.lat;
    const anchorLon = activeTrack?.anchor_longitude ?? activeTrack?.latest?.longitude ?? lastPositionRef.current.lon;
    const nowMs = Date.now();
    if (motionStateRef.current.anchorLat === null) {
      motionStateRef.current.anchorLat = anchorLat;
      motionStateRef.current.anchorLon = anchorLon;
    }
    const prev = lastSensorFixRef.current ?? {
      latitude: anchorLat,
      longitude: anchorLon,
      accuracy_m: 14,
      timeMs: nowMs - 3000,
    };
    // Simulate a blurry 5m GPS bounce with 18m accuracy radius and 0.1 m/s speed
    const jitterLat = Number((anchorLat + 0.000035).toFixed(7));
    const jitterLon = Number((anchorLon - 0.000025).toFixed(7));
    const filtered = filterAndSmoothGpsFix(
      prev,
      {
        latitude: jitterLat,
        longitude: jitterLon,
        accuracy_m: 18,
        speed_mps: 0.1,
        source: 'browser',
        timeMs: nowMs,
      },
      {
        precisionMode,
        motionState: motionStateRef.current,
        movementNoiseThresholdM,
      }
    );
    setMotionDiagnostics({
      motionState: filtered.motionState,
      walkDistanceM: filtered.walkDistanceM,
      anchorLat: filtered.anchorLatitude,
      anchorLon: filtered.anchorLongitude,
      jitterFilteredCount: filtered.jitterSuppressedCount,
      lastReason: filtered.accepted ? null : filtered.reason,
    });
    if (!filtered.accepted) {
      setTracks((prevTracks) =>
        prevTracks.map((t) =>
          t.device_id === effectiveDeviceId
            ? {
                ...t,
                motion_state: filtered.motionState,
                walk_distance_m: filtered.walkDistanceM,
                jitter_suppressed_count: filtered.jitterSuppressedCount,
                last_filter_reason: filtered.reason,
              }
            : t
        )
      );
      notify(
        `GPS jitter rejected (${filtered.jitterSuppressedCount} filtered) — truck stays pinned.`
      );
    }
  };

  // 1-Tap Zero-Intervention Instant POD Confirm
  const handleInstantConfirm = async (stop: DailyDelivery) => {
    const qty = stop.planned_quantity ?? 15;
    const payload = {
      actual_quantity: qty,
      empty_collected: qty,
      payment_method: (stop.payment_method || 'cash') as PaymentMethod,
      pod_note: 'Auto-detected customer geofence instant confirm',
      status: 'completed',
    };

    // Optimistically update local list immediately for instant cab UX
    setDeliveries((prev) =>
      prev.map((d) =>
        d.id === stop.id
          ? {
              ...d,
              actual_quantity: qty,
              empty_collected: qty,
              payment_method: payload.payment_method,
              status: 'completed',
            }
          : d
      )
    );

    try {
      if (!navigator.onLine) throw new Error('Offline');
      await apiFetch(`/api/deliveries/${stop.id}/pod`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await loadData();
      notify(`Confirmed ${stop.customer_name} (${qty} full / ${qty} empty).`);
    } catch {
      await enqueueOfflineAction({
        kind: 'pod',
        url: `/api/deliveries/${stop.id}/pod`,
        method: 'POST',
        body: payload,
        createdAtMs: Date.now(),
      });
      await refreshOutboxCount();
      notify(`Saved offline: ${stop.customer_name} POD queued for sync.`);
    }
  };

  // Signature pad pointer handlers
  const getCanvasPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * canvas.width) / rect.width,
      y: ((e.clientY - rect.top) * canvas.height) / rect.height,
    };
  };

  const onSigDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawingRef.current = true;
    const { x, y } = getCanvasPos(e);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#0f172a';
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const onSigMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !sigCanvasRef.current) return;
    const ctx = sigCanvasRef.current.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCanvasPos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    setHasSig(true);
  };

  const openPodModal = (stop: DailyDelivery) => {
    setPodStop(stop);
    setFullOut(String(stop.planned_quantity ?? 15));
    setEmptyIn(String(stop.planned_quantity ?? 15));
    setPayMethod(stop.payment_method || 'cash');
    setPodNote(stop.pod_note || '');
    setPodPhoto(null);
    setHasSig(false);
    window.setTimeout(() => {
      const ctx = sigCanvasRef.current?.getContext('2d');
      if (ctx && sigCanvasRef.current) {
        ctx.clearRect(0, 0, sigCanvasRef.current.width, sigCanvasRef.current.height);
      }
    }, 30);
  };

  const submitPodDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!podStop) return;
    const sigData =
      hasSig && sigCanvasRef.current ? sigCanvasRef.current.toDataURL('image/png') : null;
    const payload = {
      actual_quantity: Number(fullOut || 0),
      empty_collected: Number(emptyIn || 0),
      payment_method: payMethod,
      pod_note: podNote || null,
      pod_signature: sigData,
      pod_photo: podPhoto,
      status: 'completed',
    };

    try {
      if (!navigator.onLine) throw new Error('Offline');
      await apiFetch(`/api/deliveries/${podStop.id}/pod`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setPodStop(null);
      await loadData();
      notify(`Delivered ${podStop.customer_name} (${fullOut} full / ${emptyIn} empties).`);
    } catch {
      await enqueueOfflineAction({
        kind: 'pod',
        url: `/api/deliveries/${podStop.id}/pod`,
        method: 'POST',
        body: payload,
        createdAtMs: Date.now(),
      });
      setDeliveries((prev) =>
        prev.map((d) =>
          d.id === podStop.id
            ? {
                ...d,
                actual_quantity: payload.actual_quantity,
                empty_collected: payload.empty_collected,
                payment_method: payload.payment_method,
                status: 'completed',
              }
            : d
        )
      );
      setPodStop(null);
      await refreshOutboxCount();
      notify(`Saved offline: ${podStop.customer_name} POD queued until online.`);
    }
  };

  const submitNewCustomerPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinName.trim()) return;
    const payload = {
      device_id: effectiveDeviceId,
      possible_name: pinName.trim(),
      notes: pinNotes.trim() || null,
      latitude: activeTrack?.latest?.latitude ?? lastPositionRef.current.lat,
      longitude: activeTrack?.latest?.longitude ?? lastPositionRef.current.lon,
      accuracy_m: activeTrack?.accuracy_m ?? 8,
    };
    try {
      if (!navigator.onLine) throw new Error('Offline');
      await apiFetch('/api/customer-suggestions', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      notify('Pinned new customer location for dispatcher approval.');
    } catch {
      await enqueueOfflineAction({
        kind: 'pin',
        url: '/api/customer-suggestions',
        method: 'POST',
        body: payload,
        createdAtMs: Date.now(),
      });
      await refreshOutboxCount();
      notify('Offline: customer pin queued for dispatcher review.');
    }
    setPinName('');
    setPinNotes('');
    setPinCustomerOpen(false);
  };

  const sendDispatchMessage = async (
    category: DispatchMessageCategory,
    text: string
  ) => {
    const clean = text.trim();
    if (!clean || !effectiveDeviceId) return;
    setSendingMsg(true);
    const payload = {
      device_id: effectiveDeviceId,
      category,
      body: clean,
      latitude: activeTrack?.latest?.latitude ?? lastPositionRef.current.lat,
      longitude: activeTrack?.latest?.longitude ?? lastPositionRef.current.lon,
    };
    try {
      if (!navigator.onLine) throw new Error('Offline');
      const res = await apiFetch<{ message: DispatchMessage }>('/api/messages', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [res.message, ...prev]
      );
      setMsgText('');
      notify('Sent update to Management.');
    } catch {
      await enqueueOfflineAction({
        kind: 'message',
        url: '/api/messages',
        method: 'POST',
        body: payload,
        createdAtMs: Date.now(),
      });
      await refreshOutboxCount();
      setMsgText('');
      notify('Offline: message queued and will deliver automatically once connected.');
    } finally {
      setSendingMsg(false);
    }
  };

  const openCommsDrawer = async () => {
    setCommsOpen(true);
    if (effectiveDeviceId && navigator.onLine) {
      await loadMessages(effectiveDeviceId);
      apiFetch('/api/messages/read', {
        method: 'POST',
        body: JSON.stringify({ device_id: effectiveDeviceId }),
      }).catch(() => {});
      setMessages((prev) =>
        prev.map((m) =>
          m.sender_role !== 'driver_agent' && !m.read_at
            ? { ...m, read_at: new Date().toISOString() }
            : m
        )
      );
    }
  };

  const speedKmh = Math.round((activeTrack?.speed_mps || 0) * 3.6);
  const currentSpeedBand = classifyCurrentState(speedKmh);
  const currentBandMeta = SPEED_BAND_META[currentSpeedBand];
  const completedCount = sortedStops.filter((s) => s.stop.status === 'completed').length;
  const pendingStopsCount = sortedStops.length - completedCount;
  const remainingCylinders = sortedStops
    .filter((s) => s.stop.status !== 'completed')
    .reduce((acc, s) => acc + (s.stop.planned_quantity ?? 15), 0);
  const progressPct =
    sortedStops.length > 0 ? Math.round((completedCount / sortedStops.length) * 100) : 0;
  const visibleStops =
    stopFilter === 'pending'
      ? sortedStops.filter((s) => s.stop.status !== 'completed')
      : sortedStops;
  const unreadManagementMsgs = messages.filter(
    (m) => m.sender_role !== 'driver_agent' && !m.read_at
  ).length;
  const plannedSteps: RoadStepInstruction[] = offlinePack?.planned_road?.steps || [];
  const currentPlaceLabel =
    localFenceHit?.geofence.name || activeTrack?.active_geofence_label || 'En route';
  const bufferedTotal = unsyncedPointsCount + outboxCount;

  if (isDriver && trackingInitialized && !activeTrack) {
    return (
      <div className="bg-white border border-[#dce5ea] rounded-2xl p-6 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-[#eaf7ef] text-[#0f766e] flex items-center justify-center mx-auto">
          <Smartphone className="w-6 h-6" />
        </div>
        <div className="text-sm font-bold text-[#12334b]">
          Register This Phone for {user.full_name}
        </div>
        <p className="text-xs text-[#5b6e7d] max-w-md mx-auto">
          No delivery handset is linked to your phone yet. Register this phone in one tap to start GPS tracking and sync stops right away.
        </p>
        <button
          type="button"
          onClick={openRegisterPhoneModal}
          className="min-h-[44px] px-5 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
        >
          <Smartphone className="w-4 h-4" />
          Register This Phone Now
        </button>
        {registerModalOpen && (
          <div className="fixed inset-0 z-[1000] bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4 text-left">
            <form
              onSubmit={handleSelfRegisterPhone}
              className="bg-white border border-[#dce5ea] rounded-t-3xl sm:rounded-2xl max-w-md w-full p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-[#0f172a]">Register Phone for Tracking</h3>
                <button
                  type="button"
                  aria-label="Close phone registration"
                  onClick={() => setRegisterModalOpen(false)}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5b6e7d] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Phone Name / Model
                </label>
                <input
                  type="text"
                  required
                  value={registerLabel}
                  onChange={(e) => setRegisterLabel(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-[#dce5ea] text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Truck Plate (optional)
                </label>
                <select
                  value={registerTruckPlate}
                  onChange={(e) => setRegisterTruckPlate(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-[#dce5ea] bg-white text-sm font-mono"
                >
                  <option value="">Personal / Unassigned Delivery Phone</option>
                  {availableTrucks.map((t) => (
                    <option key={t.id} value={t.plate_number}>
                      {t.plate_number} {t.truck_label ? `· ${t.truck_label}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                disabled={registeringPhone}
                className="w-full h-12 rounded-xl bg-[#0f766e] text-white font-bold text-sm cursor-pointer disabled:opacity-60"
              >
                {registeringPhone ? 'Registering…' : 'Register & Start Tracking'}
              </button>
            </form>
          </div>
        )}
        <FloatingToast toast={toast} onDismiss={dismiss} />
      </div>
    );
  }

  return (
    <div className={`space-y-3 ${tvMode ? 'text-[15px]' : ''}`}>
      {!isPhonePaired && (isDriver || canOptInTrack) && (
        <div className="bg-[#eaf7ef] border border-[#cce7d2] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Smartphone className="w-5 h-5 text-[#0f766e] shrink-0 mt-0.5" />
            <div className="text-xs text-[#1f4e34]">
              <strong className="font-bold">Register this phone for persistent tracking:</strong>{' '}
              Pair this handset in 1 tap so GPS stays linked across restarts &amp; offline shifts.
            </div>
          </div>
          <button
            type="button"
            onClick={openRegisterPhoneModal}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-bold whitespace-nowrap cursor-pointer"
          >
            Register This Phone
          </button>
        </div>
      )}
      {/* Compact Shift & Vehicle Header (Phone, Tablet, iOS & Smart TV responsive) */}
      <div
        className={`bg-white border border-[#dce5ea] rounded-2xl flex flex-wrap items-center justify-between gap-3 ${
          tvMode ? 'p-5 border-2' : 'p-3.5 sm:p-4'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center text-white shrink-0 ${
              trackingEnabled ? 'bg-[#0f766e]' : 'bg-[#dc2626]'
            }`}
          >
            <Truck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {user.role !== 'driver_agent' && tracks.length > 1 ? (
                <select
                  value={activeTrack?.device_id ?? ''}
                  onChange={(e) => setSelectedDeviceId(Number(e.target.value))}
                  className="font-mono font-bold text-sm text-[#12334b] bg-[#f4f7f9] px-2 py-0.5 rounded-lg border border-[#dce5ea]"
                >
                  {tracks.map((t) => (
                    <option key={t.device_id} value={t.device_id}>
                      {t.truck_plate || t.user_name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="inline-flex items-center gap-1.5 min-w-0">
                  <span className="font-mono font-bold text-base text-[#12334b] truncate">
                    {activeTrack?.truck_plate || offlinePack?.truck_plate || 'Driver Unit'}
                  </span>
                  {isDriver && isPhonePaired && (
                    <button
                      type="button"
                      onClick={openRegisterPhoneModal}
                      className="px-2 py-0.5 rounded border border-[#dce5ea] bg-[#f8fafb] hover:bg-[#eaf7ef] hover:border-[#0f766e] text-[10px] font-semibold text-[#0f766e] whitespace-nowrap cursor-pointer"
                      title="Update today's truck or phone pairing"
                    >
                      Switch Truck
                    </button>
                  )}
                </div>
              )}
              <span className="text-[#cbd5e1]">·</span>
              <span
                className="font-mono text-xs font-bold tabular-nums"
                style={{ color: currentBandMeta.textColor }}
              >
                {currentSpeedBand === 'stopped'
                  ? 'Stopped'
                  : `${currentBandMeta.label} ${speedKmh} km/h`}
              </span>
              {!isOnline && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#b45309]">
                  <WifiOff className="w-3.5 h-3.5" /> Offline
                </span>
              )}
            </div>
            <div className="text-xs text-[#5b6e7d] mt-0.5 flex flex-wrap items-center gap-x-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#0f172a]">
                <UserAvatar user={user} sizeClass="w-4 h-4 text-[9px]" />
                {user.full_name}
              </span>
              <span>·</span>
              {!isDriver && !canOptInTrack ? (
                <span className="text-[#075fc5] font-semibold">Read-Only Preview</span>
              ) : canOptInTrack ? (
                <span className={`font-semibold inline-flex items-center gap-1 ${trackingEnabled ? 'text-[#0f766e]' : 'text-[#5b6e7d]'}`}>
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {trackingEnabled ? 'Opted-In Live Sharing' : 'Staff Tracking Off (Opt-In)'}
                </span>
              ) : trackingEnabled ? (
                <span className="text-[#0f766e] font-semibold inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5" /> Shift Active
                  {wakeLockActive ? ' · Screen Awake' : ''}
                </span>
              ) : (
                <span className="text-[#dc2626] font-semibold">Tracking Paused</span>
              )}
              <span>· {currentPlaceLabel}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <UnitTelemetryStrip
                batteryPct={canTrackSelf ? deviceTelemetry.batteryPct ?? activeTrack?.battery_pct : activeTrack?.battery_pct}
                batteryCharging={canTrackSelf ? deviceTelemetry.batteryCharging ?? activeTrack?.battery_charging : activeTrack?.battery_charging}
                signalBars={canTrackSelf ? deviceTelemetry.signalBars : activeTrack?.signal_bars}
                signalType={canTrackSelf ? deviceTelemetry.signalType : activeTrack?.signal_type}
                signalRttMs={canTrackSelf ? deviceTelemetry.signalRttMs : activeTrack?.signal_rtt_ms}
                isOnline={canTrackSelf ? deviceTelemetry.isOnline : activeTrack?.is_sharing_live ?? true}
                accuracyM={activeTrack?.accuracy_m ?? null}
              />
              {(() => {
                const mState = activeTrack?.motion_state ?? motionDiagnostics.motionState;
                const wDist = activeTrack?.walk_distance_m ?? motionDiagnostics.walkDistanceM;
                const jCount = activeTrack?.jitter_suppressed_count ?? motionDiagnostics.jitterFilteredCount;
                if (mState === 'walking_away' && wDist >= 9) {
                  return (
                    <span className="font-mono text-[11px] font-bold text-[#6d28d9] tabular-nums">
                      · Walked +{wDist} m from cab (True move)
                    </span>
                  );
                }
                if (jCount > 0 && currentSpeedBand === 'stopped') {
                  return (
                    <span className="font-mono text-[11px] text-[#5b6e7d] tabular-nums">
                      · Parked ({jCount} jitter filtered)
                    </span>
                  );
                }
                return null;
              })()}
            </div>
          </div>
        </div>

        {/* Focused Primary Actions (compact on phones with expandable Tools strip) */}
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end">
          <a
            href={`tel:${managementPhone}`}
            className="min-h-[44px] px-3 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#0f172a] inline-flex items-center gap-1.5"
          >
            <PhoneCall className="w-4 h-4 text-[#0f766e]" /> Call Office
          </a>
          {(isDriver || canOptInTrack) && (
            <button
              type="button"
              onClick={() => setPinCustomerOpen(true)}
              className="hidden md:inline-flex min-h-[44px] px-3 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#0f172a] items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4 text-[#0f766e]" /> Pin Store
            </button>
          )}
          <button
            type="button"
            onClick={toggleLiteMode}
            className={`hidden md:inline-flex min-h-[44px] px-3 rounded-xl border text-xs font-semibold items-center gap-1.5 cursor-pointer ${
              liteMode
                ? 'bg-[#0f766e] border-[#0f766e] text-white'
                : 'border-[#dce5ea] hover:bg-[#f4f7f9] text-[#0f172a]'
            }`}
            title="Lite / Low-Data Mode: reduces mobile data, map tile downloads & animations for budget phones"
          >
            <Feather className="w-4 h-4" />
            <span>{liteMode ? 'Lite: ON' : 'Lite Mode'}</span>
          </button>
          <button
            type="button"
            onClick={toggleTvMode}
            className={`hidden md:inline-flex min-h-[44px] px-3 rounded-xl border text-xs font-semibold items-center gap-1.5 cursor-pointer ${
              tvMode
                ? 'bg-[#12334b] border-[#12334b] text-white'
                : 'border-[#dce5ea] hover:bg-[#f4f7f9] text-[#0f172a]'
            }`}
            title="Toggle Smart TV / Tablet Widescreen Display Mode"
          >
            <Monitor className="w-4 h-4" />
            <span>{tvMode ? 'TV Mode: ON' : 'TV / Tablet'}</span>
          </button>
          {!isViewer && (
            <button
              type="button"
              onClick={openCommsDrawer}
              className="hidden lg:inline-flex min-h-[44px] px-3 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#0f172a] items-center gap-1.5 cursor-pointer"
            >
              <MessageSquare className="w-4 h-4 text-[#075fc5]" />
              Dispatch
              {unreadManagementMsgs > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[#dc2626] text-white font-mono text-[10px]">
                  {unreadManagementMsgs}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setMobileToolsOpen((v) => !v)}
            aria-expanded={mobileToolsOpen}
            className={`md:hidden min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              mobileToolsOpen || liteMode || tvMode
                ? 'border-[#12334b] bg-[#f4f7f9] text-[#12334b]'
                : 'border-[#dce5ea] text-[#0f172a]'
            }`}
          >
            {mobileToolsOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            Tools
            {(liteMode || tvMode) && (
              <span className="w-2 h-2 rounded-full bg-[#0f766e]" aria-hidden="true" />
            )}
          </button>
          {(isDriver || canOptInTrack) && (
            <button
              type="button"
              onClick={handleToggleTracking}
              className={`min-h-[44px] px-4 rounded-xl text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer ${
                trackingEnabled
                  ? 'bg-[#dc2626] hover:bg-[#b91c1c]'
                  : 'bg-[#0f766e] hover:bg-[#0d625b]'
              }`}
            >
              {trackingEnabled ? (
                <>
                  {isDriver && supervisorPinConfigured ? (
                    <Lock className="w-4 h-4" />
                  ) : (
                    <Pause className="w-4 h-4" />
                  )}
                  {canOptInTrack ? 'Stop Sharing' : 'Turn Off'}
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />{' '}
                  {canOptInTrack ? 'Share My Location' : 'Resume Live'}
                </>
              )}
            </button>
          )}
        </div>

        {mobileToolsOpen && (
          <div className="md:hidden w-full pt-2 mt-1 border-t border-[#eef3f6] flex flex-wrap items-center gap-2">
            {(isDriver || canOptInTrack) && (
              <button
                type="button"
                onClick={() => {
                  setMobileToolsOpen(false);
                  setPinCustomerOpen(true);
                }}
                className="min-h-[44px] px-3 rounded-xl border border-[#dce5ea] bg-[#f8fafb] text-xs font-semibold text-[#0f172a] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4 text-[#0f766e]" /> Pin Store
              </button>
            )}
            <button
              type="button"
              onClick={toggleLiteMode}
              className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                liteMode
                  ? 'bg-[#0f766e] border-[#0f766e] text-white'
                  : 'border-[#dce5ea] bg-[#f8fafb] text-[#0f172a]'
              }`}
            >
              <Feather className="w-4 h-4" />
              {liteMode ? 'Lite: ON' : 'Lite Mode'}
            </button>
            <button
              type="button"
              onClick={toggleTvMode}
              className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                tvMode
                  ? 'bg-[#12334b] border-[#12334b] text-white'
                  : 'border-[#dce5ea] bg-[#f8fafb] text-[#0f172a]'
              }`}
            >
              <Monitor className="w-4 h-4" />
              {tvMode ? 'TV Mode: ON' : 'TV / Tablet'}
            </button>
            {onOpenHelp && (
              <button
                type="button"
                onClick={() => {
                  setMobileToolsOpen(false);
                  onOpenHelp();
                }}
                className="min-h-[44px] px-3 rounded-xl border border-[#dce5ea] bg-[#f8fafb] text-xs font-semibold text-[#0f172a] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <HelpCircle className="w-4 h-4 text-[#075fc5]" /> Field Guide
              </button>
            )}
          </div>
        )}
      </div>

      {/* Tablet & Desktop Mode Switch (keeps Stops & Map together on wide screens/TVs, or shows Sync & App) */}
      <div
        className={`${
          isPhonePreview ? 'hidden' : tvMode ? 'flex' : 'hidden md:flex'
        } flex-wrap items-center justify-between gap-3 bg-white border border-[#dce5ea] rounded-xl px-4 py-2 text-xs`}
      >
        <div className="flex items-center gap-1 bg-[#f1f5f8] p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setMobileView('stops')}
            className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
              mobileView === 'stops' || mobileView === 'map'
                ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                : 'text-[#5b6e7d]'
            }`}
          >
            Stops &amp; Route Map
          </button>
          <button
            type="button"
            onClick={() => setMobileView('sync')}
            className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer inline-flex items-center gap-1.5 ${
              mobileView === 'sync'
                ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                : 'text-[#5b6e7d]'
            }`}
          >
            Sync, Offline &amp; Mobile Install
            {bufferedTotal > 0 && (
              <span className="font-mono text-[11px] font-bold text-[#b45309]">
                ({bufferedTotal})
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-3 text-[#475569] font-mono tabular-nums">
          <span>
            {localRoutePoints.length} fixes · {localDistanceKm.toFixed(1)} km
          </span>
          <span className="text-[#cbd5e1]">·</span>
          <span className={bufferedTotal > 0 ? 'font-bold text-[#b45309]' : 'text-[#0f766e] font-semibold'}>
            {!isOnline
              ? `${bufferedTotal} buffered offline`
              : bufferedTotal > 0
              ? `${bufferedTotal} queued · batch ${String(batchCountdownSec).padStart(2, '0')}s`
              : `Synced · batch ${String(batchCountdownSec).padStart(2, '0')}s`}
          </span>
          {canTrackSelf && (
            <button
              type="button"
              onClick={() => syncAllOfflineData(true)}
              disabled={syncingNow}
              className="px-2.5 py-1 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] font-sans font-semibold text-[#0f766e] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
              Sync Now
            </button>
          )}
        </div>
      </div>

      {geoWarning && (
        <div className="px-4 py-2 rounded-xl bg-[#fffbeb] border border-[#fde68a] text-xs text-[#92400e] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{geoWarning}</span>
        </div>
      )}

      {/* Critical Low Battery (<15%) Dispatcher Warning Banner */}
      {(() => {
        const liveBatt = isDriver
          ? deviceTelemetry.batteryPct ?? activeTrack?.battery_pct ?? null
          : null;
        const liveChg = isDriver
          ? deviceTelemetry.batteryCharging ?? activeTrack?.battery_charging ?? false
          : false;
        if (!isDriver || liveBatt === null || liveBatt >= 15 || liveChg) return null;
        return (
          <div
            role="alert"
            className="px-4 py-2.5 rounded-xl bg-[#fff5f5] border border-[#fca5a5] text-xs text-[#991b1b] flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 text-[#dc2626] shrink-0" />
              <span className="font-mono tabular-nums font-bold">{liveBatt}% BATTERY</span>
              <span>
                — Low battery below 15%. Plug phone into truck cab charger; dispatcher has been alerted.
              </span>
            </div>
            {!liteMode && (
              <button
                type="button"
                onClick={toggleLiteMode}
                className="min-h-[36px] px-3 rounded-lg bg-[#dc2626] hover:bg-[#b91c1c] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Feather className="w-3.5 h-3.5" />
                Switch to Lite Mode
              </button>
            )}
          </div>
        );
      })()}

      {/* Zero-Intervention Auto-Detected Active Stop Banner */}
      {detectedAtCustomer && !isViewer && (
        <div className="bg-[#eaf7ef] border-2 border-[#0f766e] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-mono font-bold tabular-nums uppercase tracking-wide text-[#0f766e]">
              AT CUSTOMER NOW · DWELL{' '}
              <span className="inline-block min-w-[44px]">{formatDwell(dwellSeconds)}</span>
            </div>
            <h2 className="text-base font-extrabold text-[#0f172a] mt-0.5">
              {detectedAtCustomer.stop.customer_name}
            </h2>
            <p className="text-xs text-[#334155] font-mono tabular-nums">
              Plan: {detectedAtCustomer.stop.planned_quantity ?? 15} full ·{' '}
              {(detectedAtCustomer.stop.payment_method || 'cash').toUpperCase()}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleInstantConfirm(detectedAtCustomer.stop)}
              className="min-h-[48px] px-5 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <CheckCircle2 className="w-5 h-5" />
              1-Tap Confirm ({detectedAtCustomer.stop.planned_quantity ?? 15}/
              {detectedAtCustomer.stop.planned_quantity ?? 15})
            </button>
            <button
              type="button"
              onClick={() => openPodModal(detectedAtCustomer.stop)}
              className="min-h-[48px] px-4 rounded-xl border border-[#0f766e] bg-white text-[#0f766e] text-xs font-bold cursor-pointer"
            >
              Edit Qty / Photo / Sig
            </button>
          </div>
        </div>
      )}

      {/* Next Pending Stop Quick-Action Card (mobile-first fast action before scrolling) */}
      {(() => {
        if (detectedAtCustomer || isViewer || mobileView !== 'stops') return null;
        const nextPending = sortedStops.find((s) => s.stop.status !== 'completed');
        if (!nextPending) return null;
        const { stop, gf, distKm } = nextPending;
        const qty = stop.planned_quantity ?? 15;
        return (
          <div className="bg-[#f8fafc] border border-[#cbd5e1] rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-mono font-bold uppercase tracking-wide text-[#075fc5]">
                NEXT PENDING STOP · {stop.municipality || 'Isabela'}
                {distKm !== null ? ` · ${distKm.toFixed(1)} km away` : ''}
              </div>
              <div className="text-sm font-extrabold text-[#0f172a] truncate mt-0.5">
                {stop.customer_name}
              </div>
              <div className="text-xs text-[#475569] font-mono tabular-nums">
                Plan {qty} cyl · {(stop.payment_method || 'cash').toUpperCase()}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {gf && (
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${gf.latitude},${gf.longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] flex-1 sm:flex-initial px-3.5 rounded-xl border border-[#dce5ea] bg-white hover:bg-[#f4f7f9] text-xs font-semibold text-[#075fc5] inline-flex items-center justify-center gap-1.5"
                >
                  <Navigation className="w-4 h-4" /> Navigate
                </a>
              )}
              {gf?.contact_number && (
                <a
                  href={`tel:${gf.contact_number}`}
                  className="min-h-[44px] px-3.5 rounded-xl border border-[#dce5ea] bg-white hover:bg-[#f4f7f9] text-xs font-semibold text-[#0f172a] inline-flex items-center justify-center gap-1.5"
                >
                  <PhoneCall className="w-4 h-4 text-[#0f766e]" /> Call
                </a>
              )}
              <button
                type="button"
                onClick={() => handleInstantConfirm(stop)}
                className="min-h-[44px] flex-1 sm:flex-initial px-4 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" /> 1-Tap Confirm
              </button>
            </div>
          </div>
        );
      })()}

      {/* Main Content: 2-Column on Tablet/Desktop/Smart TV (unless Sync tab selected), Single Focused Tab on Phone */}
      {mobileView !== 'dispatch' && mobileView !== 'sync' && (
        <div
          className={`grid grid-cols-1 gap-4 ${
            isPhonePreview
              ? ''
              : tvMode
              ? 'md:grid-cols-[1.05fr_0.95fr]'
              : 'lg:grid-cols-[1.15fr_0.85fr]'
          }`}
        >
          {/* STOPS VIEW */}
          <div
            className={`bg-white border border-[#dce5ea] rounded-2xl overflow-hidden ${
              mobileView === 'stops'
                ? 'block'
                : isPhonePreview
                ? 'hidden'
                : tvMode
                ? 'hidden md:block'
                : 'hidden lg:block'
            }`}
          >
            <div className="px-4 py-3 border-b border-[#eef3f6] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#0f172a]">
                    Delivery Stops (Nearest First)
                  </h2>
                  <p className="text-xs text-[#5b6e7d] font-mono tabular-nums">
                    {completedCount}/{sortedStops.length} done · {remainingCylinders} cyl remaining
                  </p>
                </div>
                <div className="flex items-center gap-1 bg-[#f1f5f8] p-0.5 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => setStopFilter('pending')}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                      stopFilter === 'pending'
                        ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                        : 'text-[#5b6e7d]'
                    }`}
                  >
                    Pending ({pendingStopsCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStopFilter('all')}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                      stopFilter === 'all'
                        ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                        : 'text-[#5b6e7d]'
                    }`}
                  >
                    All ({sortedStops.length})
                  </button>
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#eef3f6] overflow-hidden">
                <div
                  className="h-full bg-[#0f766e] transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            <div className="divide-y divide-[#eef3f6]">
              {sortedStops.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#5b6e7d]">
                  No scheduled stops assigned for {today}.
                </div>
              ) : visibleStops.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <div className="text-sm font-bold text-[#0f766e]">
                    All {sortedStops.length} stops completed today
                  </div>
                  <button
                    type="button"
                    onClick={() => setStopFilter('all')}
                    className="px-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-semibold text-[#12334b] cursor-pointer"
                  >
                    View Completed Stops
                  </button>
                </div>
              ) : (
                visibleStops.map(({ stop, gf, distKm }, idx) => {
                  const isDone = stop.status === 'completed';
                  const phone = gf?.contact_number;
                  const qty = stop.planned_quantity ?? 15;
                  return (
                    <div
                      key={stop.id}
                      className={`p-4 space-y-3 ${isDone ? 'bg-[#f8fafb] opacity-80' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <span
                            className={`w-8 h-8 rounded-full font-mono text-xs font-bold flex items-center justify-center shrink-0 ${
                              isDone
                                ? 'bg-[#eaf7ef] text-[#0f766e]'
                                : 'bg-[#12334b] text-white'
                            }`}
                          >
                            {isDone ? <CheckCircle2 className="w-4 h-4" /> : idx + 1}
                          </span>
                          <div>
                            <div className="font-bold text-sm text-[#0f172a]">
                              {stop.customer_name}
                            </div>
                            <div className="text-xs text-[#5b6e7d] font-mono tabular-nums mt-0.5">
                              {stop.municipality || 'Isabela'}
                              {distKm !== null ? ` · ${distKm.toFixed(1)} km away` : ''} · Plan{' '}
                              {qty} cyl
                            </div>
                            {isDone && (
                              <div className="text-xs text-[#0f766e] font-semibold mt-0.5">
                                Delivered {stop.actual_quantity ?? 0} full · {stop.empty_collected ?? 0}{' '}
                                empties · {(stop.payment_method || '').toUpperCase()}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Large Touch-Friendly 44px+ Action Row */}
                      <div className="flex flex-wrap gap-2">
                        {gf && (
                          <a
                            href={`https://www.google.com/maps/dir/?api=1&destination=${gf.latitude},${gf.longitude}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[44px] flex-1 min-w-[105px] px-3 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#075fc5] flex items-center justify-center gap-1.5"
                          >
                            <Navigation className="w-4 h-4" /> Navigate
                          </a>
                        )}
                        {phone && (
                          <a
                            href={`tel:${phone}`}
                            className="min-h-[44px] px-3.5 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#0f172a] flex items-center justify-center gap-1.5"
                          >
                            <PhoneCall className="w-4 h-4 text-[#0f766e]" /> Call
                          </a>
                        )}
                        {!isDone && !isViewer && (
                          <button
                            type="button"
                            onClick={() => handleInstantConfirm(stop)}
                            className="min-h-[44px] flex-1 min-w-[130px] px-3 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" /> 1-Tap Confirm
                          </button>
                        )}
                        {!isViewer && (
                          <button
                            type="button"
                            onClick={() => openPodModal(stop)}
                            className={`min-h-[44px] px-3.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                              isDone
                                ? 'flex-1 border border-[#cce7d2] bg-[#eaf7ef] text-[#0f766e]'
                                : 'border border-[#dce5ea] text-[#0f172a] hover:bg-[#f4f7f9]'
                            }`}
                          >
                            {isDone ? 'Edit Delivery / POD' : 'POD Details'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* ROUTE MAP VIEW (Lazy Leaflet Bundle — only downloaded when Map tab or Desktop Widescreen is active) */}
          <div
            className={`bg-white border border-[#dce5ea] rounded-2xl overflow-hidden flex flex-col ${
              mobileView === 'map'
                ? 'flex'
                : isPhonePreview
                ? 'hidden'
                : tvMode
                ? 'hidden md:flex'
                : 'hidden lg:flex'
            }`}
          >
            {(mobileView === 'map' || isDesktopWideMap) && (
              <Suspense
                fallback={
                  <div className="min-h-[420px] flex items-center justify-center text-xs font-semibold text-[#5b6e7d]">
                    Loading route map…
                  </div>
                }
              >
                <MobileRouteMap
                  activeTrack={activeTrack}
                  offlinePack={offlinePack}
                  localRoutePoints={localRoutePoints}
                  unsyncedPointsCount={unsyncedPointsCount}
                  sortedStops={sortedStops}
                  trackingEnabled={trackingEnabled}
                  isDriver={isDriver}
                  effectiveDeviceId={effectiveDeviceId}
                  precisionMode={precisionMode}
                  togglePrecisionMode={togglePrecisionMode}
                  liteMode={liteMode}
                  tvMode={tvMode}
                  mobileView={mobileView}
                  motionDiagnostics={motionDiagnostics}
                  lastKnownLat={lastPositionRef.current.lat}
                  lastKnownLon={lastPositionRef.current.lon}
                  plannedSteps={plannedSteps}
                />
              </Suspense>
            )}
          </div>
        </div>
      )}

      {/* MOBILE DISPATCH TAB */}
      {mobileView === 'dispatch' && (
        <div className="bg-white border border-[#dce5ea] rounded-2xl p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0f172a]">Dispatch &amp; Field Updates</h2>
              <p className="text-xs text-[#5b6e7d] font-mono">{managementPhone}</p>
            </div>
            <a
              href={`tel:${managementPhone}`}
              className="min-h-[44px] px-4 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <PhoneCall className="w-4 h-4" /> Call Office
            </a>
          </div>

          {!isViewer && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase text-[#5b6e7d]">
                1-Tap Field Status Report
              </div>
              <div className="flex flex-wrap gap-2">
                {QUICK_STATUS_BUTTONS.map((btn) => (
                  <button
                    key={btn.label}
                    type="button"
                    disabled={sendingMsg}
                    onClick={() => sendDispatchMessage(btn.category, btn.body)}
                    className="min-h-[44px] px-3.5 rounded-xl border border-[#dce5ea] bg-[#f8fafb] hover:bg-[#eef3f6] text-xs font-semibold text-[#0f172a] cursor-pointer"
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="border border-[#eef3f6] rounded-xl p-3 space-y-2.5 bg-[#fafcfd] min-h-[200px] max-h-80 overflow-y-auto">
            {messages.length === 0 ? (
              <div className="text-xs text-[#64748b] text-center py-6">
                No messages yet today.{isViewer ? '' : ' Send a status update or question to dispatch.'}
              </div>
            ) : (
              [...messages].reverse().map((m) => {
                const mine = m.sender_role === 'driver_agent';
                return (
                  <div
                    key={m.id}
                    className={`p-2.5 rounded-xl text-xs max-w-[88%] ${
                      mine
                        ? 'ml-auto bg-[#12334b] text-white'
                        : 'mr-auto bg-white border border-[#dce5ea] text-[#0f172a]'
                    }`}
                  >
                    <div className="text-[10px] opacity-75 font-mono mb-0.5">
                      {m.sender_name} · {m.created_at.slice(11, 16)}
                    </div>
                    <div className="font-medium leading-snug">{m.body}</div>
                  </div>
                );
              })
            )}
          </div>

          {!isViewer && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendDispatchMessage('general', msgText);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={msgText}
                onChange={(e) => setMsgText(e.target.value)}
                placeholder="Type message to dispatch…"
                className="flex-1 h-11 px-3 rounded-xl border border-[#dce5ea] text-xs"
              />
              <button
                type="submit"
                disabled={sendingMsg || !msgText.trim()}
                className="min-h-[44px] px-4 rounded-xl bg-[#075fc5] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-4 h-4" /> Send
              </button>
            </form>
          )}
        </div>
      )}

      {/* SYNC, OFFLINE PACK & MOBILE APP INSTALL TAB */}
      {mobileView === 'sync' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-[#dce5ea] rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#0f172a]">
                Offline Route &amp; Smart Background Sync
              </h2>
              <span className="font-mono text-[11px] font-semibold text-[#5b6e7d] tabular-nums">
                {Math.round(BATCH_SYNC_INTERVAL_MS / 1000)}s cycle
              </span>
            </div>
            <div className="p-3 rounded-xl bg-[#f8fafb] border border-[#dce5ea] space-y-1 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#5b6e7d]">Recorded Today</span>
                <span className="font-mono tabular-nums font-bold text-[#0f766e]">
                  {localRoutePoints.length} fixes · {localDistanceKm.toFixed(1)} km
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#5b6e7d]">Sync Queue</span>
                <span
                  className={`font-mono tabular-nums font-bold ${
                    bufferedTotal > 0 ? 'text-[#b45309]' : 'text-[#0f766e]'
                  }`}
                >
                  {!isOnline
                    ? `${bufferedTotal} buffered offline`
                    : bufferedTotal > 0 && !smartSyncDecision.allowedGpsUpload
                    ? `${bufferedTotal} buffered · deferred`
                    : bufferedTotal > 0
                    ? `${bufferedTotal} queued · batch in ${String(batchCountdownSec).padStart(2, '0')}s`
                    : `All synced · next check ${String(batchCountdownSec).padStart(2, '0')}s`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#5b6e7d]">Link &amp; Power</span>
                <span className="font-mono tabular-nums text-[#334155]">
                  {smartSyncDecision.connectionLabel}
                  {deviceTelemetry.batteryPct !== null
                    ? ` · ${deviceTelemetry.batteryPct}%${deviceTelemetry.batteryCharging ? ' Charging' : ''}`
                    : ''}
                </span>
              </div>
              {offlinePack && (
                <div className="flex items-center justify-between">
                  <span className="text-[#5b6e7d]">Cached Offline Pack</span>
                  <span className="font-mono text-[#334155]">
                    {offlinePack.stops.length} stops · {offlinePack.geofences.length} zones
                    {packSavedAt
                      ? ` (${new Date(packSavedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })})`
                      : ''}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {canTrackSelf && (
                <button
                  type="button"
                  onClick={() => syncAllOfflineData(true)}
                  disabled={syncingNow}
                  className="min-h-[44px] flex-1 px-3 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-4 h-4 ${syncingNow ? 'animate-spin' : ''}`} />
                  {syncingNow ? 'Uploading…' : 'Sync Now (Force)'}
                </button>
              )}
              <button
                type="button"
                onClick={() => handleSaveRouteOffline(false)}
                disabled={savingOffline}
                className="min-h-[44px] flex-1 px-3 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-[#0f172a] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <CloudDownload className="w-4 h-4 text-[#0f766e]" />
                {savingOffline ? 'Downloading…' : 'Download Offline Pack'}
              </button>
            </div>

            {/* Smart Background Synchronization Policy Card */}
            <div className="p-3 rounded-xl border border-[#dce5ea] bg-[#f8fafb] space-y-3 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-[#0f172a] inline-flex items-center gap-1.5">
                    {smartSyncPolicy.mode === 'charging_wifi' ? (
                      <BatteryCharging className="w-4 h-4 text-[#0f766e]" />
                    ) : (
                      <Signal className="w-4 h-4 text-[#075fc5]" />
                    )}
                    Smart Background Synchronization
                  </div>
                  <div
                    className={`text-[11px] mt-0.5 font-medium ${
                      smartSyncDecision.allowedGpsUpload ? 'text-[#0f766e]' : 'text-[#b45309]'
                    }`}
                  >
                    {smartSyncDecision.reason}
                  </div>
                </div>
                <span className="font-mono text-[11px] font-bold text-[#12334b] tabular-nums shrink-0">
                  {smartSyncDecision.allowedGpsUpload
                    ? `Up to ${smartSyncDecision.maxPointsPerCycle} pts/cycle`
                    : 'GPS Upload Held'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    {
                      id: 'smart_adaptive',
                      label: 'Smart Adaptive',
                      hint: 'Throttles on weak signal & low battery',
                    },
                    {
                      id: 'wifi_only',
                      label: 'Plant Wi-Fi Only',
                      hint: 'Zero SIM data for GPS history',
                    },
                    {
                      id: 'charging_wifi',
                      label: 'Charging + Wi-Fi',
                      hint: 'Max battery saver until docked',
                    },
                    {
                      id: 'live',
                      label: 'Always Live',
                      hint: '30s upload on any signal',
                    },
                  ] as Array<{ id: SyncPolicyMode; label: string; hint: string }>
                ).map((opt) => {
                  const active = smartSyncPolicy.mode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        updateSmartSyncPolicy(
                          { mode: opt.id },
                          `Background sync policy set to ${opt.label}.`
                        )
                      }
                      className={`min-h-[48px] px-2.5 py-2 rounded-xl border text-left transition cursor-pointer ${
                        active
                          ? 'bg-[#12334b] border-[#12334b] text-white'
                          : 'bg-white border-[#dce5ea] text-[#0f172a] hover:bg-[#eef3f6]'
                      }`}
                    >
                      <div className="text-xs font-bold leading-tight">{opt.label}</div>
                      <div
                        className={`text-[10px] mt-0.5 leading-snug ${
                          active ? 'text-slate-300' : 'text-[#5b6e7d]'
                        }`}
                      >
                        {opt.hint}
                      </div>
                    </button>
                  );
                })}
              </div>

              {smartSyncPolicy.mode === 'smart_adaptive' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[#e5edf1]">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-[#5b6e7d] mb-1">
                      Min Signal
                    </label>
                    <select
                      value={smartSyncPolicy.minSignalBars}
                      onChange={(e) =>
                        updateSmartSyncPolicy({
                          minSignalBars: Number(e.target.value) as 1 | 2 | 3,
                        })
                      }
                      className="w-full h-10 px-2 rounded-lg border border-[#dce5ea] bg-white text-xs font-semibold text-[#0f172a]"
                    >
                      <option value={1}>1+ bar (Aggressive)</option>
                      <option value={2}>2+ bars (Balanced)</option>
                      <option value={3}>3+ bars (Strong Only)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-[#5b6e7d] mb-1">
                      Battery Deferral
                    </label>
                    <select
                      value={smartSyncPolicy.deferGpsWhenLowBatteryPct}
                      onChange={(e) =>
                        updateSmartSyncPolicy({
                          deferGpsWhenLowBatteryPct: Number(e.target.value) as 0 | 15 | 20 | 30,
                        })
                      }
                      className="w-full h-10 px-2 rounded-lg border border-[#dce5ea] bg-white text-xs font-semibold text-[#0f172a]"
                    >
                      <option value={0}>Off</option>
                      <option value={15}>Pause &lt; 15%</option>
                      <option value={20}>Pause &lt; 20%</option>
                      <option value={30}>Pause &lt; 30%</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-[#5b6e7d] mb-1">
                      Cellular Cap
                    </label>
                    <select
                      value={smartSyncPolicy.maxCellularBatchPoints}
                      onChange={(e) =>
                        updateSmartSyncPolicy({
                          maxCellularBatchPoints: Number(e.target.value),
                        })
                      }
                      className="w-full h-10 px-2 rounded-lg border border-[#dce5ea] bg-white text-xs font-semibold text-[#0f172a]"
                    >
                      <option value={30}>30 pts / cycle</option>
                      <option value={60}>60 pts / cycle</option>
                      <option value={120}>120 pts / cycle</option>
                    </select>
                  </div>
                </div>
              )}

              {smartSyncPolicy.mode !== 'live' && (
                <label className="flex items-center justify-between gap-2 pt-2 border-t border-[#e5edf1] cursor-pointer">
                  <span className="text-[11px] font-semibold text-[#334155]">
                    Send delivery PODs &amp; dispatch alerts immediately on cellular
                  </span>
                  <input
                    type="checkbox"
                    checked={smartSyncPolicy.allowCriticalOutboxOnCellular}
                    onChange={(e) =>
                      updateSmartSyncPolicy({
                        allowCriticalOutboxOnCellular: e.target.checked,
                      })
                    }
                    className="w-4 h-4 rounded border-[#dce5ea] accent-[#0f766e] cursor-pointer"
                  />
                </label>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {localRoutePoints.length > 0 && (trackingDeviceId ?? effectiveDeviceId) && (
                <button
                  type="button"
                  onClick={() => downloadLocalRouteBackupJson((trackingDeviceId ?? effectiveDeviceId)!, today)}
                  className="min-h-[44px] flex-1 px-3 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-[#0f172a] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-[#075fc5]" /> Export Route JSON
                </button>
              )}
              {canTrackSelf && (
                <>
                  <button
                    type="button"
                    onClick={handleStepSimulatedGps}
                    className="min-h-[44px] flex-1 px-3 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-[#0f172a] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-4 h-4 text-[#075fc5]" /> Ping GPS Test
                  </button>
                  <button
                    type="button"
                    onClick={handleSimulateWalkDeviation}
                    className="min-h-[44px] flex-1 px-3 rounded-xl border border-[#ddd6fe] bg-[#f5f3ff] hover:bg-[#ede9fe] text-[#6d28d9] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <MapPin className="w-4 h-4" /> Test Walk +12m
                  </button>
                  <button
                    type="button"
                    onClick={handleSimulateJitterBounce}
                    className="min-h-[44px] px-3 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-[#475569] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    Test Jitter
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={toggleFullscreen}
                className="min-h-[44px] px-3 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-[#475569] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-4 h-4" /> Exit Fullscreen
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-4 h-4" /> Fullscreen
                  </>
                )}
              </button>
            </div>

            {(isDriver || canOptInTrack) && (
              <div className="pt-3 border-t border-[#eef3f6] space-y-3 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-[#0f172a]">High-Precision Walk / Off-Road GPS</div>
                    <div className="text-[11px] text-[#5b6e7d]">
                      Captures 3 m outdoor yard &amp; doorway footpaths around buildings (deep indoor GPS remains limited by metal/concrete roofs).
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={togglePrecisionMode}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold shrink-0 cursor-pointer whitespace-nowrap ${
                      precisionMode === 'high_precision'
                        ? 'bg-[#7c3aed] border-[#7c3aed] text-white'
                        : 'bg-white border-[#dce5ea] text-[#12334b]'
                    }`}
                  >
                    {precisionMode === 'high_precision' ? 'Enabled' : 'Enable'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#f1f5f8]">
                  <div>
                    <div className="font-semibold text-[#0f172a]">
                      Movement Noise Threshold
                    </div>
                    <div className="text-[11px] text-[#5b6e7d]">
                      Ignores stationary GPS jitter until displacement exceeds {movementNoiseThresholdM} m over 12 s.
                    </div>
                  </div>
                  <div className="inline-flex items-center rounded-xl border border-[#dce5ea] bg-[#f4f7f9] p-0.5 shrink-0">
                    {([5, 7, 10] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => updateMovementNoiseThreshold(m)}
                        className={`min-h-[38px] px-2.5 rounded-lg font-mono text-xs font-semibold cursor-pointer whitespace-nowrap ${
                          movementNoiseThresholdM === m
                            ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                            : 'text-[#5b6e7d] border border-transparent hover:text-[#12334b]'
                        }`}
                      >
                        {m} m
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#f1f5f8]">
                  <div>
                    <div className="font-semibold text-[#0f172a] inline-flex items-center gap-1.5">
                      <Feather className="w-3.5 h-3.5 text-[#0f766e]" />
                      Lite / Low-Data Mode (Budget Phones)
                    </div>
                    <div className="text-[11px] text-[#5b6e7d]">
                      60s GPS batching, skips map tile pre-downloads, defaults to Street tiles, shrinks POD photos (480px), and disables animations.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={toggleLiteMode}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold shrink-0 cursor-pointer whitespace-nowrap ${
                      liteMode
                        ? 'bg-[#0f766e] border-[#0f766e] text-white'
                        : 'bg-white border-[#dce5ea] text-[#12334b] hover:bg-[#f4f7f9]'
                    }`}
                  >
                    {liteMode ? 'Lite: ON' : 'Enable Lite'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-[#dce5ea] rounded-2xl p-4 space-y-3 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-[#075fc5]" />
                <h2 className="text-sm font-bold text-[#0f172a]">
                  Android APK Builder &amp; Phone Registration Status
                </h2>
              </div>

              {/* Device Registration & Live Tracking Policy Summary */}
              <div className="p-3 rounded-xl border border-[#dce5ea] bg-[#f8fafb] text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#0f172a]">
                    {activeTrack?.truck_plate
                      ? `${activeTrack.truck_plate} · ${activeTrack.device_label}`
                      : offlinePack?.truck_plate
                      ? `${offlinePack.truck_plate} · Offline Unit`
                      : `${user.full_name} (${user.role.replace('_', ' ')})`}
                  </span>
                  <span
                    className={`font-mono text-[11px] font-bold uppercase ${
                      trackingEnabled
                        ? 'text-[#0f766e]'
                        : canOptInTrack
                        ? 'text-[#5b6e7d]'
                        : 'text-[#dc2626]'
                    }`}
                  >
                    {!isDriver && !canOptInTrack
                      ? 'VIEW ONLY'
                      : trackingEnabled
                      ? 'LIVE VISIBLE'
                      : canOptInTrack
                      ? 'OPT-IN OFF'
                      : 'PAUSED'}
                  </span>
                </div>
                <div className="text-[11px] text-[#475569]">
                  {isDriver
                    ? `Delivery Tracking · ${isPhonePaired ? 'This phone is registered & remembers your session' : 'Tap "Register This Phone" to lock this handset for auto-start'}`
                    : canOptInTrack
                    ? `Mobile Opt-In Mode · ${isPhonePaired ? 'Phone registered' : 'Register phone in 1 tap'} · Tracking toggles anytime via "Share My Location"`
                    : 'Viewer / Manager Mode · Map & dispatch visibility only (no GPS upload)'}
                </div>
              </div>

              <p className="text-xs text-[#5b6e7d] leading-relaxed">
                Install as a Home Screen app right now via QR / Chrome WebAPK, or download the upgraded Capacitor + Native Android Foreground GPS project (.zip) with <strong>3s Kalman Filtering</strong>, <strong>Boot Auto-Start</strong>, <strong>Zero-Login Truck Token</strong>, and <strong>Offline SQLite Storage</strong>.
              </p>
              <div className="p-3 rounded-xl bg-[#f8fafb] border border-[#dce5ea] text-[11px] text-[#334155] space-y-1">
                <div className="font-bold text-[#12334b]">Two ways to get MGTrack onto Android phones:</div>
                <div><strong>1. Fastest (No PC):</strong> Tap <strong>Show Phone QR / Install</strong> below, scan on the driver&apos;s phone camera, and tap <strong>Install App</strong>.</div>
                <div><strong>2. Native APK (.apk):</strong> Download the pre-paired ZIP, push to GitHub → <strong>Actions</strong> → <strong>Build MGTrack Android APK</strong> → download <code>app-debug.apk</code>.</div>
              </div>
            </div>
            <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
              {(isDriver || canOptInTrack) && (
                <button
                  type="button"
                  onClick={openRegisterPhoneModal}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Smartphone className="w-4 h-4" />
                  {isPhonePaired ? 'Update Phone Registration' : 'Register This Phone'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSendPhoneModalOpen(true)}
                className="min-h-[44px] px-3.5 rounded-xl bg-[#075fc5] hover:bg-[#064ea3] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <QrCode className="w-4 h-4" />
                Show Phone QR / Install
              </button>
              <button
                type="button"
                onClick={() =>
                  apiDownloadFile(
                    trackingDeviceId
                      ? `/api/mobile/native-project.zip?device_id=${trackingDeviceId}`
                      : '/api/mobile/native-project.zip',
                    'mgtrack-capacitor-app.zip'
                  ).catch((err: unknown) => {
                    notify(
                      err instanceof Error ? err.message : 'Unable to download Android APK kit.'
                    );
                  })
                }
                className="min-h-[44px] px-3.5 rounded-xl bg-[#12334b] hover:bg-[#0d273b] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Download Android APK Kit (.zip)
              </button>
              <PWAInstallButton showAlways />
              {onOpenHelp && (
                <button
                  type="button"
                  onClick={onOpenHelp}
                  className="min-h-[44px] px-3.5 rounded-xl border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#12334b] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <HelpCircle className="w-4 h-4 text-[#0f766e]" />
                  Help &amp; FAQs
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar (44px+ thumb targets + iOS safe-area inset) */}
      <nav
        aria-label="Driver App Navigation"
        className={`${
          isPhonePreview ? 'grid' : tvMode ? 'grid md:hidden' : 'grid lg:hidden'
        } fixed bottom-0 left-0 right-0 z-[550] bg-white/95 backdrop-blur-md border-t border-[#dce5ea] min-h-[60px] grid-cols-4 pb-safe`}
      >
        <button
          type="button"
          onClick={() => setMobileView('stops')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer relative ${
            mobileView === 'stops' ? 'text-[#0f766e]' : 'text-[#5b6e7d]'
          }`}
        >
          <CheckCircle2 className="w-5 h-5" />
          <span>Stops ({pendingStopsCount})</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileView('map')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer ${
            mobileView === 'map' ? 'text-[#0f766e]' : 'text-[#5b6e7d]'
          }`}
        >
          <MapIcon className="w-5 h-5" />
          <span>Route Map</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMobileView('dispatch');
            if (effectiveDeviceId && navigator.onLine) {
              loadMessages(effectiveDeviceId);
              apiFetch('/api/messages/read', {
                method: 'POST',
                body: JSON.stringify({ device_id: effectiveDeviceId }),
              }).catch(() => {});
            }
          }}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer relative ${
            mobileView === 'dispatch' ? 'text-[#075fc5]' : 'text-[#5b6e7d]'
          }`}
        >
          <MessageSquare className="w-5 h-5" />
          <span>Dispatch</span>
          {unreadManagementMsgs > 0 && (
            <span className="absolute top-1.5 right-4 min-w-[16px] h-4 px-1 rounded-full bg-[#dc2626] text-white font-mono text-[10px] font-bold flex items-center justify-center">
              {unreadManagementMsgs}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setMobileView('sync')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer relative ${
            mobileView === 'sync' ? 'text-[#12334b]' : 'text-[#5b6e7d]'
          }`}
        >
          <CloudDownload className="w-5 h-5" />
          <span>Sync &amp; App</span>
          {bufferedTotal > 0 && (
            <span className="absolute top-1.5 right-4 min-w-[16px] h-4 px-1 rounded-full bg-[#b45309] text-white font-mono text-[10px] font-bold flex items-center justify-center">
              {bufferedTotal}
            </span>
          )}
        </button>
      </nav>

      {/* Supervisor Shift Lock PIN Gate Modal */}
      {pinModalOpen && (
        <div className="fixed inset-0 z-[1100] bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#dce5ea] rounded-2xl max-w-sm w-full p-5 space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2">
                <Lock className="w-5 h-5 text-[#dc2626]" />
                <h3 className="font-bold text-base text-[#0f172a]">Supervisor Shift Lock</h3>
              </div>
              <button
                type="button"
                aria-label="Close Supervisor Shift Lock"
                onClick={() => setPinModalOpen(false)}
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[#475569]">
              Live tracking is locked during active delivery shifts. Enter the Supervisor PIN to pause GPS sharing, or trigger an Emergency Pause (alerts Dispatch immediately).
            </p>
            {pinError && (
              <div className="p-2.5 rounded-lg bg-[#fff0ef] border border-[#efc5c1] text-xs font-semibold text-[#dc2626]">
                {pinError}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                executeToggleTracking(false, { supervisor_pin: pinInput });
              }}
              className="space-y-3"
            >
              <input
                type="password"
                inputMode="numeric"
                required
                autoFocus
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Enter Supervisor PIN"
                className="w-full h-11 px-3 rounded-xl border border-[#dce5ea] font-mono text-base tracking-widest"
              />
              <button
                type="submit"
                className="w-full h-11 rounded-xl bg-[#12334b] text-white text-xs font-bold cursor-pointer"
              >
                Verify PIN &amp; Pause Tracking
              </button>
            </form>
            <button
              type="button"
              onClick={() => executeToggleTracking(false, { emergency_override: true })}
              className="w-full h-10 rounded-xl border border-[#efc5c1] text-[#dc2626] text-xs font-semibold cursor-pointer"
            >
              Emergency Pause Without PIN (Alerts Dispatch)
            </button>
          </div>
        </div>
      )}

      {/* Contact Management Drawer / Modal */}
      {commsOpen && (
        <div className="fixed inset-0 z-[1050] bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4">
          <div className="bg-white border border-[#dce5ea] rounded-t-3xl sm:rounded-2xl max-w-md w-full p-5 space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-bold text-base text-[#0f172a]">Contact Management / Dispatch</h3>
                <p className="text-xs text-[#5b6e7d] font-mono">{managementPhone}</p>
              </div>
              <button
                type="button"
                aria-label="Close dispatch messages"
                onClick={() => setCommsOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <a
              href={`tel:${managementPhone}`}
              className="w-full min-h-[46px] rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-sm font-bold flex items-center justify-center gap-2 shrink-0"
            >
              <PhoneCall className="w-4 h-4" /> Call Management Hotline Now
            </a>

            <div className="shrink-0 space-y-1.5">
              <div className="text-[11px] font-bold uppercase text-[#5b6e7d]">
                1-Tap Field Status Report
              </div>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_STATUS_BUTTONS.map((btn) => (
                  <button
                    key={btn.label}
                    type="button"
                    disabled={sendingMsg}
                    onClick={() => sendDispatchMessage(btn.category, btn.body)}
                    className="min-h-[40px] px-3 rounded-xl border border-[#dce5ea] bg-[#f8fafb] hover:bg-[#eef3f6] text-xs font-semibold text-[#0f172a] cursor-pointer"
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto border border-[#eef3f6] rounded-xl p-3 space-y-2.5 bg-[#fafcfd] min-h-[180px]">
              {messages.length === 0 ? (
                <div className="text-xs text-[#64748b] text-center py-6">
                  No messages yet today. Send a status update or question to dispatch.
                </div>
              ) : (
                [...messages].reverse().map((m) => {
                  const mine = m.sender_role === 'driver_agent';
                  return (
                    <div
                      key={m.id}
                      className={`p-2.5 rounded-xl text-xs max-w-[88%] ${
                        mine
                          ? 'ml-auto bg-[#12334b] text-white'
                          : 'mr-auto bg-white border border-[#dce5ea] text-[#0f172a]'
                      }`}
                    >
                      <div className="text-[10px] opacity-75 font-mono mb-0.5">
                        {m.sender_name} · {m.created_at.slice(11, 16)}
                      </div>
                      <div className="font-medium leading-snug">{m.body}</div>
                    </div>
                  );
                })
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendDispatchMessage('general', msgText);
              }}
              className="flex items-center gap-2 shrink-0"
            >
              <input
                type="text"
                value={msgText}
                onChange={(e) => setMsgText(e.target.value)}
                placeholder="Type message to dispatch…"
                className="flex-1 h-11 px-3 rounded-xl border border-[#dce5ea] text-xs"
              />
              <button
                type="submit"
                disabled={sendingMsg || !msgText.trim()}
                className="min-h-[44px] px-4 rounded-xl bg-[#075fc5] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-4 h-4" /> Send
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Proof of Delivery Bottom Sheet / Modal */}
      {podStop && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4">
          <form
            onSubmit={submitPodDelivery}
            className="bg-white border border-[#dce5ea] rounded-t-3xl sm:rounded-2xl max-w-md w-full p-5 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto sm:hidden" />
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-bold text-base text-[#0f172a]">{podStop.customer_name}</h3>
                <p className="text-xs text-[#5b6e7d]">
                  Confirm full delivered, empties picked up &amp; payment
                </p>
              </div>
              <button
                type="button"
                aria-label="Close Proof of Delivery form"
                onClick={() => setPodStop(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">
                  Full Delivered
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={fullOut}
                  onChange={(e) => setFullOut(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-[#dce5ea] font-mono text-base font-bold text-[#0f172a]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">
                  Empties Picked Up
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={emptyIn}
                  onChange={(e) => setEmptyIn(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-[#dce5ea] font-mono text-base font-bold text-[#0f172a]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#475569] mb-1.5">
                Payment Tag
              </label>
              <div className="grid grid-cols-4 gap-1.5">
                {(['cash', 'gcash', 'charge', 'partial'] as PaymentMethod[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPayMethod(m)}
                    className={`min-h-[44px] rounded-xl text-xs font-bold uppercase cursor-pointer border ${
                      payMethod === m
                        ? 'bg-[#12334b] border-[#12334b] text-white'
                        : 'bg-white border-[#dce5ea] text-[#475569]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-[#475569]">
                  Customer Signature (Optional)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const ctx = sigCanvasRef.current?.getContext('2d');
                    if (ctx && sigCanvasRef.current) {
                      ctx.clearRect(0, 0, sigCanvasRef.current.width, sigCanvasRef.current.height);
                    }
                    setHasSig(false);
                  }}
                  className="text-[11px] font-semibold text-[#075fc5] cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <canvas
                ref={sigCanvasRef}
                width={360}
                height={110}
                onPointerDown={onSigDown}
                onPointerMove={onSigMove}
                onPointerUp={() => {
                  drawingRef.current = false;
                }}
                onPointerLeave={() => {
                  drawingRef.current = false;
                }}
                className="w-full h-28 rounded-xl border border-[#dce5ea] bg-[#fafcfd] touch-none"
              />
            </div>

            <div className="flex items-center gap-2">
              <label className="min-h-[44px] flex-1 px-3 rounded-xl border border-[#dce5ea] bg-[#f8fafb] text-xs font-semibold text-[#0f172a] flex items-center justify-center gap-2 cursor-pointer">
                <Camera className="w-4 h-4 text-[#0f766e]" />
                {podPhoto ? 'Photo Attached ✓' : 'Attach Delivery Photo'}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const dataUrl = await compressPhotoFile(file, liteMode);
                    setPodPhoto(dataUrl);
                  }}
                />
              </label>
            </div>

            <input
              type="text"
              value={podNote}
              onChange={(e) => setPodNote(e.target.value)}
              placeholder="Receipt # or remarks (optional)"
              className="w-full h-11 px-3 rounded-xl border border-[#dce5ea] text-xs"
            />

            <button
              type="submit"
              className="w-full h-12 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white font-bold text-sm cursor-pointer"
            >
              Confirm Delivery &amp; Save POD
            </button>
          </form>
        </div>
      )}

      {/* 1-Tap Pin New Customer Modal */}
      {pinCustomerOpen && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4">
          <form
            onSubmit={submitNewCustomerPin}
            className="bg-white border border-[#dce5ea] rounded-t-3xl sm:rounded-2xl max-w-md w-full p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">Pin New Customer at Current GPS</h3>
              <button
                type="button"
                aria-label="Close pin customer form"
                onClick={() => setPinCustomerOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="text-xs font-mono text-[#5b6e7d]">
              GPS: {(activeTrack?.latest?.latitude ?? lastPositionRef.current.lat).toFixed(6)},{' '}
              {(activeTrack?.latest?.longitude ?? lastPositionRef.current.lon).toFixed(6)}
            </div>
            <input
              type="text"
              required
              value={pinName}
              onChange={(e) => setPinName(e.target.value)}
              placeholder="Store / Customer name"
              className="w-full h-11 px-3 rounded-xl border border-[#dce5ea] text-sm"
            />
            <input
              type="text"
              value={pinNotes}
              onChange={(e) => setPinNotes(e.target.value)}
              placeholder="Barangay / cylinder demand notes"
              className="w-full h-11 px-3 rounded-xl border border-[#dce5ea] text-sm"
            />
            <button
              type="submit"
              className="w-full h-12 rounded-xl bg-[#075fc5] text-white font-bold text-sm cursor-pointer"
            >
              Submit Customer Pin
            </button>
          </form>
        </div>
      )}

      {registerModalOpen && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4">
          <form
            onSubmit={handleSelfRegisterPhone}
            className="bg-white border border-[#dce5ea] rounded-t-3xl sm:rounded-2xl max-w-md w-full p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-[#0f766e]" />
                <h3 className="font-bold text-sm text-[#0f172a]">
                  Pair Phone, Crew &amp; Truck (Auto-Auth)
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close phone registration"
                onClick={() => setRegisterModalOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[#5b6e7d]">
              Pairs this phone to <strong>{user.full_name}</strong> and your truck for today. This device stays automatically authenticated across restarts &amp; offline shifts.
            </p>
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Phone Name / Model
              </label>
              <input
                type="text"
                required
                value={registerLabel}
                onChange={(e) => setRegisterLabel(e.target.value)}
                placeholder="e.g. Redmi 13C · Driver Phone"
                className="w-full h-11 px-3 rounded-xl border border-[#dce5ea] text-sm"
              />
            </div>
            {isDriver && (
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Truck Used Today (optional)
                </label>
                <select
                  value={registerTruckPlate}
                  onChange={(e) => setRegisterTruckPlate(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-[#dce5ea] bg-white text-sm font-mono"
                >
                  <option value="">No Truck / Foot Agent</option>
                  {availableTrucks.map((t) => (
                    <option key={t.id} value={t.plate_number}>
                      {t.plate_number} {t.truck_label ? `· ${t.truck_label}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button
              type="submit"
              disabled={registeringPhone}
              className="w-full h-12 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white font-bold text-sm cursor-pointer disabled:opacity-60"
            >
              {registeringPhone ? 'Saving Pairing…' : 'Save Pairing & Enable Auto-Auth'}
            </button>
          </form>
        </div>
      )}

      {sendPhoneModalOpen && (
        <SendToPhoneModal
          title={pairedDeviceToken ? 'Scan QR to Transfer / Install Paired Phone' : 'Scan QR to Install MGTrack on Phone'}
          phoneLabel={activeTrack?.device_label || `${user.full_name} Phone`}
          crewName={user.full_name}
          truckPlate={activeTrack?.truck_plate || offlinePack?.truck_plate || null}
          deviceId={trackingDeviceId}
          autoAuthUrl={
            pairedDeviceToken
              ? `${window.location.origin}/?app=mobile&device_token=${encodeURIComponent(pairedDeviceToken)}`
              : `${window.location.origin}/?app=mobile`
          }
          onClose={() => setSendPhoneModalOpen(false)}
          onNotify={(msg) => notify(msg)}
        />
      )}

      <FloatingToast toast={toast} onDismiss={dismiss} />
    </div>
  );
};
