import type { Device, Geofence, MotionState, OfflineRoutePack, User } from '../shared/types';
import { apiFetch } from './api';

const DB_NAME = 'mgtrack_offline_v1';
const DB_VERSION = 2;
const STORE_PACKS = 'route_packs';
const STORE_OUTBOX = 'action_outbox';
const STORE_RECORDED = 'recorded_routes';

export const OFFLINE_QUEUE_EVENT = 'mgtrack:offline-queue-changed';
const SYNC_MODE_STORAGE_KEY = 'mgtrack_sync_mode_v1';
const SMART_SYNC_POLICY_KEY = 'mgtrack_smart_sync_policy_v1';

export type OfflineSyncMode = 'live' | 'wifi_only';
export type SyncPolicyMode = 'smart_adaptive' | 'wifi_only' | 'charging_wifi' | 'live';

export interface SmartSyncPolicy {
  mode: SyncPolicyMode;
  minSignalBars: 1 | 2 | 3;
  deferGpsWhenLowBatteryPct: 0 | 15 | 20 | 30;
  allowCriticalOutboxOnCellular: boolean;
  maxCellularBatchPoints: number;
}

export interface SmartSyncTelemetryInput {
  isOnline: boolean;
  batteryPct: number | null;
  batteryCharging: boolean | null;
  signalBars: number;
  signalType: string;
  signalRttMs: number | null;
}

export interface SmartSyncDecision {
  allowedGpsUpload: boolean;
  allowedOutboxUpload: boolean;
  recommendedIntervalMs: number;
  maxPointsPerCycle: number;
  connectionQuality: 'excellent' | 'good' | 'weak' | 'offline';
  connectionLabel: string;
  isWifiOrEthernet: boolean;
  reason: string;
}

export const DEFAULT_SMART_SYNC_POLICY: SmartSyncPolicy = {
  mode: 'smart_adaptive',
  minSignalBars: 2,
  deferGpsWhenLowBatteryPct: 20,
  allowCriticalOutboxOnCellular: true,
  maxCellularBatchPoints: 60,
};

function sanitizeSmartSyncPolicy(raw: unknown): SmartSyncPolicy {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SMART_SYNC_POLICY };
  const obj = raw as Record<string, unknown>;
  const mode: SyncPolicyMode =
    obj.mode === 'wifi_only' || obj.mode === 'charging_wifi' || obj.mode === 'live' || obj.mode === 'smart_adaptive'
      ? obj.mode
      : DEFAULT_SMART_SYNC_POLICY.mode;
  const minBars = Number(obj.minSignalBars);
  const minSignalBars: 1 | 2 | 3 = minBars === 1 || minBars === 3 ? minBars : 2;
  const batt = Number(obj.deferGpsWhenLowBatteryPct);
  const deferGpsWhenLowBatteryPct: 0 | 15 | 20 | 30 =
    batt === 0 || batt === 15 || batt === 30 ? batt : 20;
  const allowCriticalOutboxOnCellular =
    typeof obj.allowCriticalOutboxOnCellular === 'boolean'
      ? obj.allowCriticalOutboxOnCellular
      : DEFAULT_SMART_SYNC_POLICY.allowCriticalOutboxOnCellular;
  const maxBatch = Number(obj.maxCellularBatchPoints);
  const maxCellularBatchPoints = Number.isFinite(maxBatch)
    ? Math.max(20, Math.min(300, Math.round(maxBatch)))
    : DEFAULT_SMART_SYNC_POLICY.maxCellularBatchPoints;
  return {
    mode,
    minSignalBars,
    deferGpsWhenLowBatteryPct,
    allowCriticalOutboxOnCellular,
    maxCellularBatchPoints,
  };
}

export function getSmartSyncPolicy(): SmartSyncPolicy {
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(SMART_SYNC_POLICY_KEY);
      if (raw) {
        return sanitizeSmartSyncPolicy(JSON.parse(raw));
      }
      const legacy = window.localStorage.getItem(SYNC_MODE_STORAGE_KEY);
      if (legacy === 'wifi_only') {
        return { ...DEFAULT_SMART_SYNC_POLICY, mode: 'wifi_only' };
      }
    }
  } catch {
    // Ignore storage errors
  }
  return { ...DEFAULT_SMART_SYNC_POLICY };
}

export function saveSmartSyncPolicy(next: SmartSyncPolicy): SmartSyncPolicy {
  const clean = sanitizeSmartSyncPolicy(next);
  const wifiOnlyEquivalent = clean.mode === 'wifi_only' || clean.mode === 'charging_wifi';
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SMART_SYNC_POLICY_KEY, JSON.stringify(clean));
      window.localStorage.setItem(
        SYNC_MODE_STORAGE_KEY,
        wifiOnlyEquivalent ? 'wifi_only' : 'live'
      );
    }
    const nativeBridge = (
      window as unknown as {
        MgTrackNative?: {
          setWifiOnlySync?: (wifiOnly: boolean) => void;
          setSmartSyncPolicy?: (policyJson: string) => void;
        };
      }
    )?.MgTrackNative;
    nativeBridge?.setWifiOnlySync?.(wifiOnlyEquivalent);
    nativeBridge?.setSmartSyncPolicy?.(JSON.stringify(clean));
  } catch {
    // Ignore storage errors
  }
  return clean;
}

export function getSyncMode(): OfflineSyncMode {
  const policy = getSmartSyncPolicy();
  return policy.mode === 'wifi_only' || policy.mode === 'charging_wifi' ? 'wifi_only' : 'live';
}

export function setSyncMode(mode: OfflineSyncMode): void {
  const current = getSmartSyncPolicy();
  saveSmartSyncPolicy({
    ...current,
    mode: mode === 'wifi_only' ? 'wifi_only' : 'smart_adaptive',
  });
}

export function isWifiOrUnmeteredConnection(): boolean {
  if (typeof navigator === 'undefined') return true;
  if (!navigator.onLine) return false;
  const conn = (
    navigator as unknown as {
      connection?: { type?: string; saveData?: boolean };
    }
  ).connection;
  if (!conn) return true;
  if (conn.saveData) return false;
  if (conn.type) {
    return conn.type === 'wifi' || conn.type === 'ethernet';
  }
  return true;
}

export function evaluateSmartSyncGate(
  telemetry: SmartSyncTelemetryInput,
  policy: SmartSyncPolicy
): SmartSyncDecision {
  const online = telemetry.isOnline && (typeof navigator === 'undefined' || navigator.onLine);
  if (!online) {
    return {
      allowedGpsUpload: false,
      allowedOutboxUpload: false,
      recommendedIntervalMs: 60_000,
      maxPointsPerCycle: 0,
      connectionQuality: 'offline',
      connectionLabel: 'Offline',
      isWifiOrEthernet: false,
      reason: 'Offline — GPS breadcrumbs & PODs saved safely in local device storage.',
    };
  }

  const conn =
    typeof navigator !== 'undefined'
      ? (
          navigator as unknown as {
            connection?: {
              type?: string;
              effectiveType?: 'slow-2g' | '2g' | '3g' | '4g';
              saveData?: boolean;
              rtt?: number;
            };
          }
        ).connection
      : undefined;

  const isSaveData = Boolean(conn?.saveData);
  const eff = conn?.effectiveType;
  const rtt = telemetry.signalRttMs ?? (conn?.rtt && conn.rtt > 0 ? Math.round(conn.rtt) : null);
  const isWifiOrEthernet =
    conn?.type === 'wifi' ||
    conn?.type === 'ethernet' ||
    telemetry.signalType === 'Wi-Fi';

  let connectionQuality: 'excellent' | 'good' | 'weak' = 'good';
  if (
    isSaveData ||
    eff === 'slow-2g' ||
    eff === '2g' ||
    telemetry.signalBars <= 1 ||
    (rtt !== null && rtt >= 650)
  ) {
    connectionQuality = 'weak';
  } else if (
    isWifiOrEthernet ||
    (telemetry.signalBars >= 3 && (rtt === null || rtt < 250))
  ) {
    connectionQuality = 'excellent';
  }

  const connectionLabel = isWifiOrEthernet
    ? 'Wi-Fi / Unmetered'
    : isSaveData
    ? 'Cellular (Data Saver)'
    : connectionQuality === 'excellent'
    ? `Strong ${telemetry.signalType || '4G'}`
    : connectionQuality === 'good'
    ? `Moderate ${telemetry.signalType || '3G'}`
    : `Weak ${telemetry.signalType || 'Cellular'}`;

  if (policy.mode === 'live') {
    return {
      allowedGpsUpload: true,
      allowedOutboxUpload: true,
      recommendedIntervalMs: 30_000,
      maxPointsPerCycle: 300,
      connectionQuality,
      connectionLabel,
      isWifiOrEthernet,
      reason: 'Always Live — uploading GPS batches every cycle.',
    };
  }

  if (policy.mode === 'wifi_only') {
    if (!isWifiOrEthernet || isSaveData) {
      return {
        allowedGpsUpload: false,
        allowedOutboxUpload:
          policy.allowCriticalOutboxOnCellular && connectionQuality !== 'weak',
        recommendedIntervalMs: 90_000,
        maxPointsPerCycle: 0,
        connectionQuality,
        connectionLabel,
        isWifiOrEthernet,
        reason: isSaveData
          ? 'Data Saver active — GPS routes buffered locally until Plant Wi-Fi.'
          : 'Waiting for Plant Wi-Fi — zero cellular upload for GPS breadcrumbs.',
      };
    }
    return {
      allowedGpsUpload: true,
      allowedOutboxUpload: true,
      recommendedIntervalMs: 25_000,
      maxPointsPerCycle: 500,
      connectionQuality,
      connectionLabel,
      isWifiOrEthernet,
      reason: 'Plant Wi-Fi detected — uploading queued GPS route backlog.',
    };
  }

  if (policy.mode === 'charging_wifi') {
    const powerReady =
      telemetry.batteryCharging === true ||
      (telemetry.batteryPct !== null && telemetry.batteryPct >= 85);
    if (!isWifiOrEthernet || isSaveData || !powerReady) {
      return {
        allowedGpsUpload: false,
        allowedOutboxUpload:
          policy.allowCriticalOutboxOnCellular && connectionQuality !== 'weak',
        recommendedIntervalMs: 120_000,
        maxPointsPerCycle: 0,
        connectionQuality,
        connectionLabel,
        isWifiOrEthernet,
        reason: !isWifiOrEthernet
          ? 'Waiting for Wi-Fi & charger before uploading GPS backlog.'
          : 'On Wi-Fi — waiting for phone charger (or ≥85% battery) to upload GPS backlog.',
      };
    }
    return {
      allowedGpsUpload: true,
      allowedOutboxUpload: true,
      recommendedIntervalMs: 25_000,
      maxPointsPerCycle: 500,
      connectionQuality,
      connectionLabel,
      isWifiOrEthernet,
      reason: 'Charging on Wi-Fi — uploading queued GPS route backlog.',
    };
  }

  // Smart Adaptive mode
  const lowBattery =
    telemetry.batteryCharging !== true &&
    telemetry.batteryPct !== null &&
    policy.deferGpsWhenLowBatteryPct > 0 &&
    telemetry.batteryPct < policy.deferGpsWhenLowBatteryPct;

  if (lowBattery && !isWifiOrEthernet) {
    return {
      allowedGpsUpload: false,
      allowedOutboxUpload:
        policy.allowCriticalOutboxOnCellular && telemetry.signalBars >= 1,
      recommendedIntervalMs: 120_000,
      maxPointsPerCycle: 0,
      connectionQuality,
      connectionLabel,
      isWifiOrEthernet,
      reason: `Battery at ${telemetry.batteryPct}% (<${policy.deferGpsWhenLowBatteryPct}%) — GPS uploads paused to protect shift battery.`,
    };
  }

  if (
    !isWifiOrEthernet &&
    (isSaveData || connectionQuality === 'weak' || telemetry.signalBars < policy.minSignalBars)
  ) {
    return {
      allowedGpsUpload: false,
      allowedOutboxUpload:
        policy.allowCriticalOutboxOnCellular && telemetry.signalBars >= 1,
      recommendedIntervalMs: 90_000,
      maxPointsPerCycle: 0,
      connectionQuality,
      connectionLabel,
      isWifiOrEthernet,
      reason: isSaveData
        ? 'Browser Data Saver active — deferring GPS batches locally.'
        : `Signal ${telemetry.signalBars}/4 bars (below ${policy.minSignalBars}-bar minimum) — holding GPS points to save battery.`,
    };
  }

  if (isWifiOrEthernet) {
    return {
      allowedGpsUpload: true,
      allowedOutboxUpload: true,
      recommendedIntervalMs: telemetry.batteryCharging ? 20_000 : 30_000,
      maxPointsPerCycle: 500,
      connectionQuality,
      connectionLabel,
      isWifiOrEthernet,
      reason: telemetry.batteryCharging
        ? 'Wi-Fi + Charging — fast route backlog upload active.'
        : 'Wi-Fi connected — uploading full GPS route batches.',
    };
  }

  const strongCellular =
    connectionQuality === 'excellent' &&
    (telemetry.batteryCharging === true ||
      telemetry.batteryPct === null ||
      telemetry.batteryPct >= 45);
  const perCycleCap = strongCellular
    ? Math.max(30, policy.maxCellularBatchPoints)
    : Math.max(20, Math.round(policy.maxCellularBatchPoints / 2));

  return {
    allowedGpsUpload: true,
    allowedOutboxUpload: true,
    recommendedIntervalMs: strongCellular ? 45_000 : 75_000,
    maxPointsPerCycle: perCycleCap,
    connectionQuality,
    connectionLabel,
    isWifiOrEthernet,
    reason: strongCellular
      ? `Good cellular (${telemetry.signalBars}/4) — throttled sync up to ${perCycleCap} fixes / 45s.`
      : `Moderate cellular (${telemetry.signalBars}/4) — capped at ${perCycleCap} fixes / 75s to save SIM data.`,
  };
}

export function emitOfflineQueueChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT));
  }
}

export type OfflineActionKind = 'pod' | 'pin' | 'message' | 'tamper';

export interface OfflineOutboxItem {
  id?: number;
  kind: OfflineActionKind;
  url: string;
  method: 'POST';
  body: Record<string, unknown>;
  createdAtMs: number;
}

export interface LocalRecordedPoint {
  client_id: string;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  speed_mps: number | null;
  heading_deg?: number | null;
  recorded_at: string;
  client_timestamp_ms: number;
  battery_pct?: number | null;
  battery_charging?: boolean | null;
  signal_bars?: number | null;
  signal_type?: string | null;
  signal_rtt_ms?: number | null;
  precision_mode?: 'standard' | 'high_precision';
  movement_noise_threshold_m?: number;
  motion_state?: MotionState;
  walk_distance_m?: number;
  geofence_name?: string | null;
  synced: boolean;
}

export interface LocalDailyRouteRecord {
  routeKey: string;
  deviceId: number;
  truckPlate: string | null;
  date: string;
  updatedAtMs: number;
  points: LocalRecordedPoint[];
}

export interface OfflineSessionProfile {
  user: User;
  device: Device | null;
  savedAtMs: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable on this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PACKS)) {
        db.createObjectStore(STORE_PACKS, { keyPath: 'storageKey' });
      }
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        db.createObjectStore(STORE_OUTBOX, { keyPath: 'id', autoIncrement: true });
      }
      if (!db.objectStoreNames.contains(STORE_RECORDED)) {
        db.createObjectStore(STORE_RECORDED, { keyPath: 'routeKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB.'));
  });
}

// ---------- Non-Secret Offline Driver Profile (cold-start offline UX) ----------
export async function saveOfflineSessionProfile(
  user: User,
  device: Device | null
): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PACKS, 'readwrite');
    tx.objectStore(STORE_PACKS).put({
      storageKey: 'session:profile',
      profile: { user, device, savedAtMs: Date.now() } satisfies OfflineSessionProfile,
    });
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore storage quota / private-browsing failure
  }
}

export async function getOfflineSessionProfile(): Promise<OfflineSessionProfile | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PACKS, 'readonly');
    const res = await new Promise<OfflineSessionProfile | null>((resolve) => {
      const req = tx.objectStore(STORE_PACKS).get('session:profile');
      req.onsuccess = () => {
        const val = req.result as { profile?: OfflineSessionProfile } | undefined;
        resolve(val?.profile ?? null);
      };
      req.onerror = () => resolve(null);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

export async function clearOfflineSessionProfile(): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PACKS, 'readwrite');
    tx.objectStore(STORE_PACKS).delete('session:profile');
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore
  }
}

// ---------- Assigned Daily Route Pack (stops, steps, corridor, geofences) ----------
export async function saveOfflineRoutePack(pack: OfflineRoutePack): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_PACKS, 'readwrite');
  const store = tx.objectStore(STORE_PACKS);
  const savedAtMs = Date.now();
  store.put({
    storageKey: `pack:${pack.device_id}:${pack.date}`,
    savedAtMs,
    pack,
  });
  store.put({
    storageKey: `latest:${pack.device_id}`,
    savedAtMs,
    pack,
  });
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to persist route pack.'));
  });
  db.close();
}

export async function getOfflineRoutePack(
  deviceId: number,
  date?: string
): Promise<{ pack: OfflineRoutePack; savedAtMs: number } | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PACKS, 'readonly');
    const store = tx.objectStore(STORE_PACKS);

    const readKey = (key: string) =>
      new Promise<{ pack: OfflineRoutePack; savedAtMs: number } | null>((resolve) => {
        const req = store.get(key);
        req.onsuccess = () => {
          const val = req.result as
            | { pack: OfflineRoutePack; savedAtMs: number }
            | undefined;
          resolve(val && val.pack ? { pack: val.pack, savedAtMs: val.savedAtMs } : null);
        };
        req.onerror = () => resolve(null);
      });

    const exact = date ? await readKey(`pack:${deviceId}:${date}`) : null;
    const result = exact || (await readKey(`latest:${deviceId}`));
    db.close();
    return result;
  } catch {
    return null;
  }
}

// ---------- Local Recorded Daily GPS Route Storage (stays on phone until online sync) ----------
function haversineMetersClient(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computeLocalRouteDistanceKm(points: Array<{ latitude: number; longitude: number }>): number {
  let meters = 0;
  for (let i = 1; i < points.length; i++) {
    meters += haversineMetersClient(
      points[i - 1].latitude,
      points[i - 1].longitude,
      points[i].latitude,
      points[i].longitude
    );
  }
  return Number((meters / 1000).toFixed(2));
}

export async function getLocalDailyRoute(
  deviceId: number,
  date: string
): Promise<{
  record: LocalDailyRouteRecord | null;
  unsyncedCount: number;
  distanceKm: number;
}> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_RECORDED, 'readonly');
    const rec = await new Promise<LocalDailyRouteRecord | null>((resolve) => {
      const req = tx.objectStore(STORE_RECORDED).get(`${deviceId}:${date}`);
      req.onsuccess = () => resolve((req.result as LocalDailyRouteRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
    db.close();
    if (!rec) return { record: null, unsyncedCount: 0, distanceKm: 0 };
    const unsyncedCount = rec.points.filter((p) => !p.synced).length;
    return {
      record: rec,
      unsyncedCount,
      distanceKm: computeLocalRouteDistanceKm(rec.points),
    };
  } catch {
    return { record: null, unsyncedCount: 0, distanceKm: 0 };
  }
}

export async function appendLocalRoutePoint(
  deviceId: number,
  date: string,
  truckPlate: string | null,
  point: LocalRecordedPoint
): Promise<LocalDailyRouteRecord> {
  const db = await openDb();
  const routeKey = `${deviceId}:${date}`;
  const tx = db.transaction(STORE_RECORDED, 'readwrite');
  const store = tx.objectStore(STORE_RECORDED);

  const existing = await new Promise<LocalDailyRouteRecord | null>((resolve) => {
    const req = store.get(routeKey);
    req.onsuccess = () => resolve((req.result as LocalDailyRouteRecord | undefined) ?? null);
    req.onerror = () => resolve(null);
  });

  const nextPoints = existing ? [...existing.points] : [];
  if (!nextPoints.some((p) => p.client_id === point.client_id)) {
    const prev = nextPoints.length > 0 ? nextPoints[nextPoints.length - 1] : null;
    let skipStationary = false;
    if (prev) {
      const movedM = haversineMetersClient(prev.latitude, prev.longitude, point.latitude, point.longitude);
      const dtMs = Math.max(0, point.client_timestamp_ms - prev.client_timestamp_ms);
      const sameFence = (prev.geofence_name ?? null) === (point.geofence_name ?? null);
      if (movedM < 8 && (point.speed_mps ?? 0) < 0.5 && dtMs < 180_000 && sameFence) {
        skipStationary = true;
      }
    }
    if (!skipStationary) {
      nextPoints.push(point);
    }
  }
  const updated: LocalDailyRouteRecord = {
    routeKey,
    deviceId,
    truckPlate: truckPlate || existing?.truckPlate || null,
    date,
    updatedAtMs: Date.now(),
    points: nextPoints.slice(-12000),
  };
  store.put(updated);

  // Rolling 30-day purge of already-synced old route buckets to protect phone storage
  try {
    const cutoffDate = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const cursorReq = store.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) return;
      const val = cursor.value as LocalDailyRouteRecord;
      if (val && val.date < cutoffDate && Array.isArray(val.points) && val.points.every((p) => p.synced)) {
        cursor.delete();
      }
      cursor.continue();
    };
  } catch {
    // Ignore cleanup errors
  }

  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to store local route point.'));
  });
  db.close();
  emitOfflineQueueChanged();
  return updated;
}

export async function markLocalRoutePointsSynced(
  deviceId: number,
  date: string,
  clientIds: Set<string>
): Promise<void> {
  if (clientIds.size === 0) return;
  const db = await openDb();
  const routeKey = `${deviceId}:${date}`;
  const tx = db.transaction(STORE_RECORDED, 'readwrite');
  const store = tx.objectStore(STORE_RECORDED);

  const existing = await new Promise<LocalDailyRouteRecord | null>((resolve) => {
    const req = store.get(routeKey);
    req.onsuccess = () => resolve((req.result as LocalDailyRouteRecord | undefined) ?? null);
    req.onerror = () => resolve(null);
  });

  if (existing) {
    existing.points = existing.points.map((p) =>
      clientIds.has(p.client_id) ? { ...p, synced: true } : p
    );
    existing.updatedAtMs = Date.now();
    store.put(existing);
  }

  await new Promise<void>((resolve) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
  emitOfflineQueueChanged();
}

let routeSyncing = false;

export async function syncLocalDailyRouteBatch(
  deviceId: number,
  date: string
): Promise<{ uploaded: number; remaining: number }> {
  if (routeSyncing || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    const cur = await getLocalDailyRoute(deviceId, date);
    return { uploaded: 0, remaining: cur.unsyncedCount };
  }
  routeSyncing = true;
  let uploaded = 0;
  try {
    const cur = await getLocalDailyRoute(deviceId, date);
    const pending = cur.record?.points.filter((p) => !p.synced) || [];
    if (pending.length === 0) return { uploaded: 0, remaining: 0 };

    for (let i = 0; i < pending.length; i += 300) {
      const chunk = pending.slice(i, i + 300);
      await apiFetch('/api/live-location/batch', {
        method: 'POST',
        body: JSON.stringify({
          device_id: deviceId,
          points: chunk.map((p) => ({
            latitude: p.latitude,
            longitude: p.longitude,
            accuracy_m: p.accuracy_m,
            speed_mps: p.speed_mps,
            heading_deg: p.heading_deg ?? null,
            recorded_at: p.recorded_at,
            client_id: p.client_id,
            client_timestamp_ms: p.client_timestamp_ms,
            battery_pct: p.battery_pct ?? null,
            battery_charging: p.battery_charging ?? null,
            signal_bars: p.signal_bars ?? null,
            signal_type: p.signal_type ?? null,
            signal_rtt_ms: p.signal_rtt_ms ?? null,
            precision_mode: p.precision_mode ?? 'standard',
            movement_noise_threshold_m: p.movement_noise_threshold_m,
            source: 'browser',
          })),
        }),
      });
      await markLocalRoutePointsSynced(
        deviceId,
        date,
        new Set(chunk.map((p) => p.client_id))
      );
      uploaded += chunk.length;
    }

    const after = await getLocalDailyRoute(deviceId, date);
    return { uploaded, remaining: after.unsyncedCount };
  } catch {
    const after = await getLocalDailyRoute(deviceId, date);
    return { uploaded, remaining: after.unsyncedCount };
  } finally {
    routeSyncing = false;
  }
}

export async function syncAllLocalRoutesForDevice(
  deviceId: number,
  options?: { maxPoints?: number }
): Promise<{ uploaded: number; remaining: number }> {
  if (routeSyncing || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    const stats = await getTotalUnsyncedOfflineStats();
    return { uploaded: 0, remaining: stats.points };
  }
  const maxPoints =
    options?.maxPoints && options.maxPoints > 0 ? Math.floor(options.maxPoints) : Infinity;
  routeSyncing = true;
  let uploaded = 0;
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_RECORDED, 'readonly');
    const records = await new Promise<LocalDailyRouteRecord[]>((resolve) => {
      const req = tx.objectStore(STORE_RECORDED).getAll();
      req.onsuccess = () => resolve((req.result as LocalDailyRouteRecord[]) || []);
      req.onerror = () => resolve([]);
    });
    db.close();

    const targetRecords = records
      .filter((r) => r.deviceId === deviceId && Array.isArray(r.points) && r.points.some((p) => !p.synced))
      .sort((a, b) => a.date.localeCompare(b.date));

    for (const rec of targetRecords) {
      if (uploaded >= maxPoints) break;
      const pending = rec.points.filter((p) => !p.synced);
      for (let i = 0; i < pending.length; ) {
        if (uploaded >= maxPoints) break;
        const budget = Number.isFinite(maxPoints) ? Math.min(300, maxPoints - uploaded) : 300;
        const chunk = pending.slice(i, i + budget);
        if (chunk.length === 0) break;
        i += chunk.length;
        await apiFetch('/api/live-location/batch', {
          method: 'POST',
          body: JSON.stringify({
            device_id: deviceId,
            points: chunk.map((p) => ({
              latitude: p.latitude,
              longitude: p.longitude,
              accuracy_m: p.accuracy_m,
              speed_mps: p.speed_mps,
              heading_deg: p.heading_deg ?? null,
              recorded_at: p.recorded_at,
              client_id: p.client_id,
              client_timestamp_ms: p.client_timestamp_ms,
              battery_pct: p.battery_pct ?? null,
              battery_charging: p.battery_charging ?? null,
              signal_bars: p.signal_bars ?? null,
              signal_type: p.signal_type ?? null,
              signal_rtt_ms: p.signal_rtt_ms ?? null,
              precision_mode: p.precision_mode ?? 'standard',
              movement_noise_threshold_m: p.movement_noise_threshold_m,
              source: 'browser',
            })),
          }),
        });
        await markLocalRoutePointsSynced(
          deviceId,
          rec.date,
          new Set(chunk.map((p) => p.client_id))
        );
        uploaded += chunk.length;
      }
    }

    const after = await getTotalUnsyncedOfflineStats();
    return { uploaded, remaining: after.points };
  } catch {
    const after = await getTotalUnsyncedOfflineStats();
    return { uploaded, remaining: after.points };
  } finally {
    routeSyncing = false;
  }
}

export async function downloadLocalRouteBackupJson(
  deviceId: number,
  date: string
): Promise<boolean> {
  const { record, distanceKm, unsyncedCount } = await getLocalDailyRoute(deviceId, date);
  const pack = await getOfflineRoutePack(deviceId, date);
  if (!record && !pack) return false;
  const payload = {
    exported_at: new Date().toISOString(),
    device_id: deviceId,
    date,
    truck_plate: record?.truckPlate || pack?.pack.truck_plate || null,
    distance_km: distanceKm,
    unsynced_points: unsyncedCount,
    recorded_points: record?.points || [],
    assigned_stops: pack?.pack.stops || [],
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mgtrack-route-${record?.truckPlate || deviceId}-${date}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return true;
}

// ---------- Persistent Outbox (PODs, Customer Pins, Messages, Tamper Beacons) ----------
export async function enqueueOfflineAction(
  item: Omit<OfflineOutboxItem, 'id'>
): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_OUTBOX, 'readwrite');
  tx.objectStore(STORE_OUTBOX).add(item);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to queue action offline.'));
  });
  db.close();
  emitOfflineQueueChanged();
}

export async function listOfflineOutbox(): Promise<OfflineOutboxItem[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_OUTBOX, 'readonly');
    const items = await new Promise<OfflineOutboxItem[]>((resolve) => {
      const req = tx.objectStore(STORE_OUTBOX).getAll();
      req.onsuccess = () => resolve((req.result as OfflineOutboxItem[]) || []);
      req.onerror = () => resolve([]);
    });
    db.close();
    return items.sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  } catch {
    return [];
  }
}

export async function getOutboxCount(): Promise<number> {
  const items = await listOfflineOutbox();
  return items.length;
}

async function deleteOutboxItem(id: number): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_OUTBOX, 'readwrite');
  tx.objectStore(STORE_OUTBOX).delete(id);
  await new Promise<void>((resolve) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
  emitOfflineQueueChanged();
}

export async function getTotalUnsyncedOfflineStats(): Promise<{
  total: number;
  actions: number;
  points: number;
}> {
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_OUTBOX, STORE_RECORDED], 'readonly');
    const [outboxItems, recordedRoutes] = await Promise.all([
      new Promise<OfflineOutboxItem[]>((resolve) => {
        const req = tx.objectStore(STORE_OUTBOX).getAll();
        req.onsuccess = () => resolve((req.result as OfflineOutboxItem[]) || []);
        req.onerror = () => resolve([]);
      }),
      new Promise<LocalDailyRouteRecord[]>((resolve) => {
        const req = tx.objectStore(STORE_RECORDED).getAll();
        req.onsuccess = () => resolve((req.result as LocalDailyRouteRecord[]) || []);
        req.onerror = () => resolve([]);
      }),
    ]);
    db.close();
    const actions = outboxItems.length;
    let points = 0;
    for (const rec of recordedRoutes) {
      if (Array.isArray(rec.points)) {
        for (const pt of rec.points) {
          if (!pt.synced) points++;
        }
      }
    }
    return {
      total: actions + points,
      actions,
      points,
    };
  } catch {
    return { total: 0, actions: 0, points: 0 };
  }
}

let flushing = false;

export async function flushOfflineOutbox(): Promise<{ synced: number; remaining: number }> {
  if (flushing || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    const cur = await listOfflineOutbox();
    return { synced: 0, remaining: cur.length };
  }
  flushing = true;
  let synced = 0;
  try {
    const items = await listOfflineOutbox();
    for (const item of items) {
      try {
        await apiFetch(item.url, {
          method: item.method,
          body: JSON.stringify(item.body),
        });
        if (item.id != null) {
          await deleteOutboxItem(item.id);
        }
        synced++;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : '';
        if (!navigator.onLine || msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
          break;
        }
        if (item.id != null) {
          await deleteOutboxItem(item.id);
        }
      }
    }
    const remaining = (await listOfflineOutbox()).length;
    return { synced, remaining };
  } finally {
    flushing = false;
  }
}

export function evaluateLocalGeofenceHit(
  lat: number,
  lon: number,
  geofences: Geofence[]
): { geofence: Geofence; distanceM: number } | null {
  let best: { geofence: Geofence; distanceM: number } | null = null;
  for (const gf of geofences) {
    if (gf.is_active !== 1) continue;
    const d = haversineMetersClient(lat, lon, gf.latitude, gf.longitude);
    if (d <= gf.radius_m) {
      if (!best || d < best.distanceM) {
        best = { geofence: gf, distanceM: Math.round(d) };
      }
    }
  }
  return best;
}

function latLonToTile(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const latRad = (lat * Math.PI) / 180;
  const n = 2 ** zoom;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return { x, y };
}

export async function prewarmRouteTiles(coords: [number, number][]): Promise<number> {
  if (typeof window === 'undefined' || !navigator.onLine || coords.length === 0) return 0;

  const sampled: [number, number][] = [];
  const stride = Math.max(1, Math.floor(coords.length / 18));
  for (let i = 0; i < coords.length; i += stride) {
    sampled.push(coords[i]);
  }
  sampled.push(coords[coords.length - 1]);

  const urls = new Set<string>();
  const sub = ['a', 'b', 'c'];

  for (const [lat, lon] of sampled) {
    for (const z of [12, 14]) {
      const { x, y } = latLonToTile(lat, lon, z);
      const osmSub = sub[(x + y) % sub.length];
      urls.add(`https://${osmSub}.tile.openstreetmap.org/${z}/${x}/${y}.png`);
      urls.add(
        `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/{x}`
      );
      if (urls.size >= 72) break;
    }
    if (urls.size >= 72) break;
  }

  let warmed = 0;
  await Promise.all(
    Array.from(urls).map(async (url) => {
      try {
        await fetch(url, { mode: 'no-cors' });
        warmed++;
      } catch {
        // Skip unreachable tile server
      }
    })
  );
  return warmed;
}
