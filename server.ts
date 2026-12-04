import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { findNearestGeofences } from './src/server/geofencing.ts';
import { snapPointsToRoad } from './src/server/routing.ts';
import {
  nowManilaTimestamp,
  store,
  todayManilaDate,
} from './src/server/store.ts';
import { WsHub } from './src/server/wsHub.ts';
import { buildZipArchive } from './src/server/zipBuilder.ts';
import {
  hasUserPermission,
  sanitizePermissionPatch,
  type PermissionKey,
} from './src/shared/permissions.ts';
import type {
  AccountStatus,
  AdminRoleKind,
  CompletedShiftScope,
  DailyPhoneAssignment,
  DeliveryStatus,
  Device,
  DispatchMessageCategory,
  GeofenceZoneType,
  PaymentMethod,
  TruckRunEvent,
  TruckRunStatus,
  User,
  UserRole,
} from './src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SESSION_COOKIE_NAME = 'mgtrack_session';
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

interface AuthedRequest extends Request {
  user?: User;
  sessionToken?: string;
  authViaCookie?: boolean;
}

function getBearerToken(req: Request): string {
  const auth = req.headers.authorization || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function parseCookieValue(cookieHeader: string | undefined, name: string): string {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return '';
}

function isHttpsRequest(req: Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  const referer = String(req.headers.referer || '').toLowerCase();
  return (
    req.secure ||
    xfProto.includes('https') ||
    origin.startsWith('https://') ||
    referer.startsWith('https://')
  );
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAge = 30 * 86400; // 30 days persistent login until Logout
  if (isHttpsRequest(req)) {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax`
    );
  }
}

function clearSessionCookie(req: Request, res: Response): void {
  if (isHttpsRequest(req)) {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`
    );
  }
}

function isTrustedOriginOrHeader(req: Request): boolean {
  if (getBearerToken(req)) return true;
  if (String(req.headers['x-requested-with'] || '') === 'MGTrack') return true;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  if (origin && host) {
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }
  return false;
}

function requireAuth(roles?: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const bearer = getBearerToken(req);
    const cookieToken = parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME);
    const token = bearer || cookieToken;

    if (!token) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }

    if (!bearer && cookieToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      if (!isTrustedOriginOrHeader(req)) {
        res.status(403).json({ ok: false, error: 'Blocked cross-origin mutation.' });
        return;
      }
    }

    const user = store.verifySession(token);
    if (!user) {
      res.status(401).json({ ok: false, error: 'Session expired or invalid.' });
      return;
    }
    if (roles && !roles.includes(user.role)) {
      res.status(403).json({ ok: false, error: 'Insufficient permissions for this action.' });
      return;
    }
    req.user = user;
    req.sessionToken = token;
    req.authViaCookie = !bearer && Boolean(cookieToken);
    next();
  };
}

function requirePermission(perm: PermissionKey) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    requireAuth()(req, res, () => {
      if (!hasUserPermission(req.user, perm)) {
        res.status(403).json({
          ok: false,
          error: `Account permission "${perm}" is disabled for this user.`,
        });
        return;
      }
      next();
    });
  };
}

function requireDeviceAuth(req: Request, res: Response) {
  const token = getBearerToken(req);
  const dev = store.verifyDeviceBearerToken(token);
  if (!dev) {
    res.status(401).json({ ok: false, error: 'Valid approved device bearer token required.' });
    return null;
  }
  return dev;
}

function validateSafeImageDataUrl(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val !== 'string') throw new Error('Invalid image format.');
  if (val.length > 1_500_000) throw new Error('Image attachment exceeds 1.1 MB limit.');
  if (!SAFE_DATA_IMAGE_RE.test(val)) {
    throw new Error('Only PNG, JPEG, or WebP image data is accepted.');
  }
  return val;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const server = http.createServer(app);
  const wsHub = new WsHub();
  store.attachWsHub(wsHub);

  wsHub.attach(
    server,
    (token) => {
      const u = store.verifySession(token);
      return u ? { userId: u.id, role: u.role } : null;
    },
    (shareToken) => {
      const payload = store.getPublicSharePayload(shareToken);
      return payload ? { deviceId: payload.device.id } : null;
    }
  );

  app.use(express.json({ limit: '4mb' }));

  // =========================================================================
  // Auth Endpoints (Persistent HttpOnly Cookie until Explicit Logout)
  // =========================================================================
  app.get('/api/auth/status', (_req, res) => {
    res.json({
      ok: true,
      adminClaimed: store.isAdminClaimed(),
      envPasscodeConfigured: store.hasEnvAdminPasscode(),
      demoAccounts: [
        { role: 'staff_encoder', username: 'dispatcher', label: 'Maria Santos · Dispatcher' },
        { role: 'driver_agent', username: 'arnold.t', label: 'Arnold Tolentino · Truck 6 Driver' },
      ],
    });
  });

  app.post('/api/auth/claim-admin', (req, res) => {
    try {
      const { full_name, username, password } = req.body || {};
      const result = store.claimAdmin(
        String(full_name || 'Site Administrator'),
        String(username || 'admin'),
        String(password || '')
      );
      setSessionCookie(req, res, result.token);
      res.status(201).json({ ok: true, user: result.user, token: result.token });
    } catch (err: unknown) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to claim admin account.',
      });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) {
      res.status(400).json({ ok: false, error: 'Username and password are required.' });
      return;
    }
    const result = store.login(String(username), String(password));
    if (!result) {
      res.status(401).json({ ok: false, error: 'Invalid username or password.' });
      return;
    }
    setSessionCookie(req, res, result.token);
    res.json({ ok: true, user: result.user, token: result.token });
  });

  app.post('/api/auth/device-session', (req, res) => {
    const { device_token, activation_code, device_label } = req.body || {};
    let result: {
      user: User;
      token: string;
      device: Device;
      device_token: string;
      today_assignment?: DailyPhoneAssignment | null;
    } | null = null;
    if (device_token && String(device_token).trim()) {
      result = store.loginWithDeviceToken(String(device_token).trim());
    } else if (activation_code && String(activation_code).trim()) {
      result = store.activateOrPairDeviceSession(
        String(activation_code).trim(),
        device_label ? String(device_label) : undefined
      );
    } else {
      res.status(400).json({ ok: false, error: 'Device token or 6-character activation code is required.' });
      return;
    }
    if (!result) {
      res.status(401).json({ ok: false, error: 'Invalid, revoked, or inactive device pairing credential.' });
      return;
    }
    setSessionCookie(req, res, result.token);
    res.json({
      ok: true,
      user: result.user,
      device: result.device,
      token: result.token,
      device_token: result.device_token,
      today_assignment: result.today_assignment || null,
    });
  });

  app.post('/api/auth/logout', requireAuth(), (req: AuthedRequest, res) => {
    if (req.sessionToken) store.logout(req.sessionToken);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth(), (req: AuthedRequest, res) => {
    const rawDev = store.devices.find((d) => d.user_id === req.user?.id && d.status === 'active') || null;
    const todayAssignment = rawDev ? store.getTodayPairingForDevice(rawDev.id) : null;
    if (todayAssignment) {
      store.applyDailyAssignmentToLiveDevice(todayAssignment, false);
    }
    const device =
      rawDev && req.user?.role !== 'driver_agent'
        ? { ...rawDev, truck_plate: null, unit_label: null }
        : rawDev;
    const userView =
      req.user && todayAssignment && req.user.role === 'driver_agent'
        ? { ...req.user, full_name: todayAssignment.crew_name || req.user.full_name }
        : req.user;
    res.json({ ok: true, user: userView, device, today_assignment: todayAssignment });
  });

  app.patch('/api/auth/me', requireAuth(), (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const {
      full_name,
      username,
      email,
      phone,
      avatar_photo,
      current_password,
      new_password,
    } = req.body || {};

    try {
      const safeAvatar =
        avatar_photo !== undefined ? validateSafeImageDataUrl(avatar_photo) : undefined;
      const updated = store.updateSelfProfile(req.user.id, {
        full_name: full_name !== undefined ? String(full_name) : undefined,
        username: username !== undefined ? String(username) : undefined,
        email: email !== undefined ? (email ? String(email) : null) : undefined,
        phone: phone !== undefined ? (phone ? String(phone) : null) : undefined,
        avatar_photo: safeAvatar,
        current_password: current_password ? String(current_password) : undefined,
        new_password: new_password ? String(new_password) : undefined,
      });
      const rawDev = store.devices.find((d) => d.user_id === updated.id && d.status === 'active') || null;
      const device =
        rawDev && updated.role !== 'driver_agent'
          ? { ...rawDev, truck_plate: null, unit_label: null }
          : rawDev;
      res.json({ ok: true, user: updated, device });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update profile.',
      });
    }
  });

  // =========================================================================
  // Public Live Share Link API
  // =========================================================================
  app.get('/api/public/share/:token', (req, res) => {
    const payload = store.getPublicSharePayload(String(req.params.token));
    if (!payload) {
      res.status(404).json({ ok: false, error: 'Share link not found or expired.' });
      return;
    }
    res.json({ ok: true, ...payload });
  });

  // =========================================================================
  // Global Search
  // =========================================================================
  app.get('/api/search', requireAuth(), (req, res) => {
    const q = String(req.query.q || '');
    res.json({ ok: true, ...store.globalSearch(q) });
  });

  // =========================================================================
  // Live Locations, Alerts & GPS Push / Toggle
  // =========================================================================
  app.get('/api/live-locations', requireAuth(), (req: AuthedRequest, res) => {
    const date = String(req.query.date || todayManilaDate());
    const tracks = store.getTracksForDate(date, req.user);
    res.json({
      ok: true,
      selected_date: date,
      simulator_running: store.isSimulatorRunning(),
      tracks,
      geofences: store.geofences.filter((g) => g.is_active === 1),
      geofence_events: store.geofenceEvents.slice(0, 40),
      exception_alerts: store.exceptionAlerts.filter((a) => a.alert_date === date).slice(0, 30),
      pending_suggestions: store.suggestions.filter((s) => s.status === 'pending'),
    });
  });

  app.post('/api/live-location/push', requireAuth(), (req: AuthedRequest, res) => {
    const {
      device_id,
      latitude,
      longitude,
      accuracy_m,
      speed_mps,
      heading_deg,
      source,
      is_mock,
      client_timestamp_ms,
      offline_queued,
      battery_pct,
      battery_charging,
      signal_bars,
      signal_type,
      signal_rtt_ms,
      recorded_at,
      client_id,
      precision_mode,
      movement_noise_threshold_m,
    } = req.body || {};
    const lat = Number(latitude);
    const lon = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      res.status(422).json({ ok: false, error: 'Valid latitude and longitude are required.' });
      return;
    }

    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }

    let targetDevice = store.devices.find(
      (d) => d.id === Number(device_id) && d.status === 'active'
    );
    if (!targetDevice) {
      targetDevice = store.devices.find(
        (d) => d.user_id === req.user?.id && d.status === 'active'
      );
    }
    if (!targetDevice) {
      targetDevice = store.getOrCreatePersonalDevice(req.user);
    }
    if (targetDevice.user_id && targetDevice.user_id !== req.user.id && req.user.role !== 'site_admin') {
      res.status(403).json({ ok: false, error: 'Access denied for another user device.' });
      return;
    }
    const isOptInRole =
      targetDevice.role === 'staff_encoder' ||
      targetDevice.role === 'site_admin' ||
      targetDevice.role === 'manager_viewer';
    const optInAllowed =
      isOptInRole &&
      hasUserPermission(req.user, 'can_toggle_own_tracking') &&
      targetDevice.is_sharing_live;
    if (targetDevice.role !== 'driver_agent' && !optInAllowed) {
      res.status(403).json({
        ok: false,
        error: 'Register this phone for tracking and turn on "Share My Location" first.',
      });
      return;
    }

    const result = store.recordGpsPoint(targetDevice, {
      latitude: lat,
      longitude: lon,
      accuracy_m: accuracy_m != null ? Number(accuracy_m) : 8.0,
      speed_mps: speed_mps != null ? Number(speed_mps) : 0,
      heading_deg: heading_deg != null ? Number(heading_deg) : null,
      recorded_at: recorded_at ? String(recorded_at) : undefined,
      client_id: client_id ? String(client_id) : undefined,
      source: source === 'browser' ? 'browser' : source === 'android' ? 'android' : 'gps',
      requireTwoFixes: false,
      is_mock: Boolean(is_mock),
      client_timestamp_ms:
        client_timestamp_ms != null ? Number(client_timestamp_ms) : undefined,
      offline_queued: Boolean(offline_queued),
      battery_pct: battery_pct != null ? Number(battery_pct) : null,
      battery_charging: battery_charging != null ? Boolean(battery_charging) : null,
      signal_bars: signal_bars != null ? Number(signal_bars) : null,
      signal_type: signal_type ? String(signal_type) : null,
      signal_rtt_ms: signal_rtt_ms != null ? Number(signal_rtt_ms) : null,
      precision_mode: precision_mode === 'high_precision' ? 'high_precision' : 'standard',
      movement_noise_threshold_m:
        movement_noise_threshold_m != null && Number.isFinite(Number(movement_noise_threshold_m))
          ? Number(movement_noise_threshold_m)
          : undefined,
    });

    const today = todayManilaDate();
    const openAlertsCount = store.exceptionAlerts.filter(
      (a) => a.device_id === targetDevice.id && a.alert_date === today && !a.resolved_at
    ).length;

    res.json({
      ok: true,
      duplicate: result.duplicate,
      point: result.point,
      active_geofence_id: targetDevice.active_geofence_id,
      active_geofence_label: targetDevice.active_geofence_label,
      geofence_events: result.geofenceEvents,
      integrity_flags: result.integrityFlags || [],
      filter_reason: result.filterReason ?? null,
      motion_state: result.motionState,
      walk_distance_m: result.walkDistanceM,
      anchor_latitude: targetDevice.anchor_latitude ?? null,
      anchor_longitude: targetDevice.anchor_longitude ?? null,
      jitter_suppressed_count: result.jitterSuppressedCount,
      movement_noise_threshold_m: result.movementNoiseThresholdM,
      window_displacement_m: result.windowDisplacementM,
      open_alerts_count: openAlertsCount,
      nearest: findNearestGeofences(lat, lon, store.geofences, 3),
    });
  });

  app.post('/api/live-location/batch', requireAuth(), (req: AuthedRequest, res) => {
    const { device_id, points } = req.body || {};
    const list = Array.isArray(points) ? points : [];
    if (list.length === 0) {
      res.json({ ok: true, accepted: 0, duplicates: 0 });
      return;
    }

    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }

    let targetDevice = store.devices.find(
      (d) => d.id === Number(device_id) && d.status === 'active'
    );
    if (!targetDevice) {
      targetDevice = store.devices.find(
        (d) => d.user_id === req.user?.id && d.status === 'active'
      );
    }
    if (!targetDevice && hasUserPermission(req.user, 'can_toggle_own_tracking')) {
      targetDevice = store.getOrCreatePersonalDevice(req.user);
    }
    if (!targetDevice) {
      res.status(404).json({ ok: false, error: 'Active tracking device not found.' });
      return;
    }
    if (req.user.role !== 'site_admin' && targetDevice.user_id !== req.user.id) {
      res.status(403).json({ ok: false, error: 'You can only upload routes for your assigned unit.' });
      return;
    }
    if (
      targetDevice.role !== 'driver_agent' &&
      (!hasUserPermission(req.user, 'can_toggle_own_tracking') || !targetDevice.is_sharing_live)
    ) {
      res.status(403).json({
        ok: false,
        error: 'Phone location sharing is opt-in. Register this phone and turn on "Share My Location" first.',
      });
      return;
    }

    let accepted = 0;
    let duplicates = 0;
    const integritySet = new Set<string>();
    const touchedDates = new Set<string>();

    const sortedBatch = [...list.slice(0, 500)].sort((a, b) => {
      const ta = a?.recorded_at ? String(a.recorded_at) : '';
      const tb = b?.recorded_at ? String(b.recorded_at) : '';
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });

    for (const pt of sortedBatch) {
      const lat = Number(pt?.latitude);
      const lon = Number(pt?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        continue;
      }
      const recAt = pt.recorded_at ? String(pt.recorded_at) : todayManilaDate();
      touchedDates.add(recAt.slice(0, 10));
      const r = store.recordGpsPoint(targetDevice, {
        latitude: lat,
        longitude: lon,
        accuracy_m: pt.accuracy_m != null ? Number(pt.accuracy_m) : 10,
        speed_mps: pt.speed_mps != null ? Number(pt.speed_mps) : 0,
        heading_deg: pt.heading_deg != null ? Number(pt.heading_deg) : null,
        recorded_at: pt.recorded_at ? String(pt.recorded_at) : undefined,
        client_id: pt.client_id ? String(pt.client_id) : undefined,
        source: pt.source === 'android' ? 'android' : 'browser',
        requireTwoFixes: false,
        is_mock: Boolean(pt.is_mock),
        client_timestamp_ms:
          pt.client_timestamp_ms != null ? Number(pt.client_timestamp_ms) : undefined,
        offline_queued: true,
        battery_pct: pt.battery_pct != null ? Number(pt.battery_pct) : null,
        battery_charging: pt.battery_charging != null ? Boolean(pt.battery_charging) : null,
        signal_bars: pt.signal_bars != null ? Number(pt.signal_bars) : null,
        signal_type: pt.signal_type ? String(pt.signal_type) : null,
        signal_rtt_ms: pt.signal_rtt_ms != null ? Number(pt.signal_rtt_ms) : null,
        precision_mode: pt.precision_mode === 'high_precision' ? 'high_precision' : 'standard',
        movement_noise_threshold_m:
          pt.movement_noise_threshold_m != null && Number.isFinite(Number(pt.movement_noise_threshold_m))
            ? Number(pt.movement_noise_threshold_m)
            : undefined,
        skipBroadcast: true,
      });
      if (r.duplicate) duplicates++;
      else accepted++;
      for (const fl of r.integrityFlags || []) integritySet.add(fl);
    }

    if (accepted > 0) {
      const targetDate = Array.from(touchedDates).sort().slice(-1)[0] || todayManilaDate();
      store.broadcastTrackSnapshot(targetDevice, targetDate);
    }

    res.json({
      ok: true,
      accepted,
      duplicates,
      integrity_flags: Array.from(integritySet),
      active_geofence_id: targetDevice.active_geofence_id,
      active_geofence_label: targetDevice.active_geofence_label,
      motion_state: targetDevice.motion_state ?? 'parked',
      walk_distance_m: targetDevice.walk_distance_m ?? 0,
      jitter_suppressed_count: targetDevice.jitter_suppressed_count ?? 0,
    });
  });

  app.post('/api/live-location/tracking-toggle', requireAuth(), (req: AuthedRequest, res) => {
    const {
      device_id,
      enabled,
      latitude,
      longitude,
      reason,
      supervisor_pin,
      emergency_override,
    } = req.body || {};
    if (!req.user || !hasUserPermission(req.user, 'can_toggle_own_tracking')) {
      res.status(403).json({
        ok: false,
        error: 'Location sharing permission is disabled for this account.',
      });
      return;
    }
    let targetDevice = store.devices.find(
      (d) => d.id === Number(device_id) && d.status === 'active'
    );
    if (!targetDevice) {
      targetDevice = store.devices.find(
        (d) => d.user_id === req.user?.id && d.status === 'active'
      );
    }
    if (!targetDevice && hasUserPermission(req.user, 'can_toggle_own_tracking')) {
      targetDevice = store.getOrCreatePersonalDevice(req.user);
    }
    if (!targetDevice) {
      res.status(404).json({ ok: false, error: 'Active tracking device not found.' });
      return;
    }
    if (req.user.role !== 'site_admin' && targetDevice.user_id !== req.user.id) {
      res.status(403).json({ ok: false, error: 'You can only update your assigned device.' });
      return;
    }

    const wantEnabled = Boolean(enabled);
    let reasonText = reason ? String(reason) : undefined;
    const isOptInRole =
      targetDevice.role === 'staff_encoder' ||
      targetDevice.role === 'site_admin' ||
      targetDevice.role === 'manager_viewer';
    if (!wantEnabled && !isOptInRole && req.user.role === 'driver_agent' && store.isSupervisorPinConfigured()) {
      const pinStr = typeof supervisor_pin === 'string' ? supervisor_pin.trim() : '';
      if (pinStr) {
        if (!store.verifySupervisorPin(pinStr)) {
          store.reportTamperEvent(
            targetDevice,
            'pin_bypass',
            'Incorrect Supervisor Shift Lock PIN entered while attempting to pause tracking.',
            {
              latitude: latitude != null ? Number(latitude) : null,
              longitude: longitude != null ? Number(longitude) : null,
            }
          );
          res.status(403).json({
            ok: false,
            error: 'Invalid Supervisor Shift Lock PIN. Dispatcher has been alerted.',
            pin_required: true,
          });
          return;
        }
        reasonText = reasonText || 'Authorized pause with Supervisor Shift Lock PIN.';
      } else if (emergency_override) {
        store.reportTamperEvent(
          targetDevice,
          'pin_bypass',
          reasonText || 'Driver used Emergency Override without Supervisor PIN.',
          {
            latitude: latitude != null ? Number(latitude) : null,
            longitude: longitude != null ? Number(longitude) : null,
          }
        );
        reasonText = reasonText || 'Emergency Override pause (no Supervisor PIN).';
      } else {
        res.status(403).json({
          ok: false,
          error: 'Supervisor Shift Lock PIN is required to pause live tracking.',
          pin_required: true,
        });
        return;
      }
    }

    if (isOptInRole) {
      reasonText = reasonText || (wantEnabled ? 'Mobile user opted in to live tracking.' : 'Mobile user opted out of live tracking.');
    }

    const result = store.setTrackingState(targetDevice, wantEnabled, {
      latitude: latitude != null ? Number(latitude) : undefined,
      longitude: longitude != null ? Number(longitude) : undefined,
      reason: reasonText,
    });
    res.json({ ok: true, ...result });
  });

  app.post('/api/live-location/telemetry', requireAuth(), (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    if (req.user.role !== 'driver_agent' && !hasUserPermission(req.user, 'can_toggle_own_tracking')) {
      res.status(403).json({
        ok: false,
        error: 'Phone telemetry sharing is disabled for this account.',
      });
      return;
    }
    const {
      device_id,
      battery_pct,
      battery_charging,
      signal_bars,
      signal_type,
      signal_rtt_ms,
    } = req.body || {};

    let targetDevice = store.devices.find(
      (d) => d.id === Number(device_id) && d.status === 'active'
    );
    if (!targetDevice) {
      targetDevice = store.devices.find(
        (d) => d.user_id === req.user?.id && d.status === 'active'
      );
    }
    if (!targetDevice && hasUserPermission(req.user, 'can_toggle_own_tracking')) {
      targetDevice = store.getOrCreatePersonalDevice(req.user);
    }
    if (!targetDevice || (req.user.role !== 'site_admin' && targetDevice.user_id !== req.user.id)) {
      res.status(404).json({ ok: false, error: 'Active assigned field device not found.' });
      return;
    }
    const updated = store.updateDeviceTelemetry(targetDevice, {
      battery_pct: battery_pct != null ? Number(battery_pct) : null,
      battery_charging: battery_charging != null ? Boolean(battery_charging) : null,
      signal_bars: signal_bars != null ? Number(signal_bars) : null,
      signal_type: signal_type ? String(signal_type) : null,
      signal_rtt_ms: signal_rtt_ms != null ? Number(signal_rtt_ms) : null,
    });
    res.json({ ok: true, device: updated });
  });

  app.post('/api/live-location/tamper-event', requireAuth(), (req: AuthedRequest, res) => {
    const { device_id, kind, details, latitude, longitude, battery_pct } = req.body || {};
    const validKinds = [
      'app_closed',
      'gps_disabled',
      'mock_gps',
      'clock_tamper',
      'pin_bypass',
      'low_battery',
    ] as const;
    type TamperKind = (typeof validKinds)[number];
    if (!validKinds.includes(kind as TamperKind)) {
      res.status(422).json({ ok: false, error: 'Unsupported tamper event kind.' });
      return;
    }

    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    if (req.user.role !== 'driver_agent' && !hasUserPermission(req.user, 'can_toggle_own_tracking')) {
      res.status(403).json({
        ok: false,
        error: 'Tracking alerts are disabled for this account.',
      });
      return;
    }

    let targetDevice = store.devices.find(
      (d) => d.id === Number(device_id) && d.status === 'active'
    );
    if (!targetDevice) {
      targetDevice = store.devices.find(
        (d) => d.user_id === req.user?.id && d.status === 'active'
      );
    }
    if (!targetDevice && hasUserPermission(req.user, 'can_toggle_own_tracking')) {
      targetDevice = store.getOrCreatePersonalDevice(req.user);
    }
    if (!targetDevice) {
      res.status(404).json({ ok: false, error: 'Active tracking device not found.' });
      return;
    }
    if (req.user.role !== 'site_admin' && targetDevice.user_id !== req.user.id) {
      res.status(403).json({ ok: false, error: 'Access denied for another unit.' });
      return;
    }

    const alert = store.reportTamperEvent(
      targetDevice,
      kind as TamperKind,
      details ? String(details) : undefined,
      {
        latitude: latitude != null && Number.isFinite(Number(latitude)) ? Number(latitude) : null,
        longitude: longitude != null && Number.isFinite(Number(longitude)) ? Number(longitude) : null,
        battery_pct:
          battery_pct != null && Number.isFinite(Number(battery_pct)) ? Number(battery_pct) : null,
      }
    );
    res.json({ ok: true, alert });
  });

  app.post('/api/alerts/:id/resolve', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    const alert = store.resolveAlert(Number(req.params.id));
    if (!alert) {
      res.status(404).json({ ok: false, error: 'Alert not found.' });
      return;
    }
    res.json({ ok: true, alert });
  });

  app.delete('/api/alerts/:id', requireAuth(['site_admin']), (req, res) => {
    if (!store.deleteAlert(Number(req.params.id))) {
      res.status(404).json({ ok: false, error: 'Alert not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // Simulator Controls
  // =========================================================================
  app.post('/api/simulator', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    const action = String(req.body?.action || 'toggle');
    const deviceId = Number(req.body?.device_id || 1);
    if (action === 'start') {
      store.startSimulator(deviceId);
    } else if (action === 'stop') {
      store.stopSimulator();
    } else if (action === 'step') {
      store.startSimulator(deviceId);
      const pt = store.stepSimulator();
      store.stopSimulator();
      res.json({ ok: true, running: false, stepped: pt });
      return;
    } else {
      if (store.isSimulatorRunning()) store.stopSimulator();
      else store.startSimulator(deviceId);
    }
    res.json({ ok: true, running: store.isSimulatorRunning() });
  });

  // =========================================================================
  // Geofences & Geofence Events
  // =========================================================================
  app.get('/api/geofences', requireAuth(), (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const zone = String(req.query.zone_type || '').trim();
    let list = store.geofences;
    if (zone) list = list.filter((g) => g.zone_type === zone);
    if (q) {
      list = list.filter(
        (g) =>
          g.name.toLowerCase().includes(q) ||
          (g.customer_name || '').toLowerCase().includes(q) ||
          (g.address || '').toLowerCase().includes(q)
      );
    }
    res.json({ ok: true, total: list.length, geofences: list });
  });

  app.post('/api/geofences', requirePermission('can_edit_directory_fleet'), (req, res) => {
    const { name, customer_name, address, contact_number, latitude, longitude, radius_m, zone_type, notes } =
      req.body || {};
    const lat = Number(latitude);
    const lon = Number(longitude);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      res.status(422).json({ ok: false, error: 'Name, latitude, and longitude are required.' });
      return;
    }
    const allowedZones: GeofenceZoneType[] = ['plant', 'customer', 'warehouse', 'restricted'];
    const zt = allowedZones.includes(zone_type) ? zone_type : 'customer';
    const created = store.createGeofence({
      name: String(name),
      customer_name: customer_name ? String(customer_name) : null,
      address: address ? String(address) : null,
      contact_number: contact_number ? String(contact_number) : null,
      latitude: lat,
      longitude: lon,
      radius_m: Number(radius_m || 150),
      zone_type: zt,
      notes: notes ? String(notes) : null,
    });
    res.status(201).json({ ok: true, geofence: created });
  });

  app.put('/api/geofences/:id', requirePermission('can_edit_directory_fleet'), (req, res) => {
    const id = Number(req.params.id);
    const updated = store.updateGeofence(id, req.body || {});
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Geofence not found.' });
      return;
    }
    res.json({ ok: true, geofence: updated });
  });

  app.delete('/api/geofences/:id', requirePermission('can_edit_directory_fleet'), (req, res) => {
    const ok = store.deleteGeofence(Number(req.params.id));
    if (!ok) {
      res.status(404).json({ ok: false, error: 'Geofence not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/geofence-events', requireAuth(), (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 50)));
    res.json({ ok: true, events: store.geofenceEvents.slice(0, limit) });
  });

  app.get('/api/analytics/geofence-traffic', requireAuth(), (req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days || 30)));
    const result = store.getGeofenceTrafficAnalysis(days);
    res.json(result);
  });

  // =========================================================================
  // Customers Directory
  // =========================================================================
  app.get('/api/customers', requireAuth(), (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const municipality = String(req.query.municipality || '').trim().toLowerCase();
    const hasGeofence = String(req.query.geofenced || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(10, Number(req.query.pageSize || 50)));

    let list = store.customers;
    if (municipality) {
      list = list.filter((c) => c.municipality.toLowerCase() === municipality);
    }
    if (hasGeofence === 'yes') {
      list = list.filter((c) => c.geofence_id != null);
    } else if (hasGeofence === 'no') {
      list = list.filter((c) => c.geofence_id == null);
    }
    if (q) {
      list = list.filter(
        (c) =>
          c.customer_name.toLowerCase().includes(q) ||
          c.municipality.toLowerCase().includes(q) ||
          (c.address || '').toLowerCase().includes(q) ||
          (c.barangay || '').toLowerCase().includes(q)
      );
    }

    const total = list.length;
    const start = (page - 1) * pageSize;
    const municipalities = Array.from(
      new Set(store.customers.map((c) => c.municipality).filter(Boolean))
    ).sort();

    res.json({
      ok: true,
      total,
      page,
      pageSize,
      municipalities,
      customers: list.slice(start, start + pageSize),
    });
  });

  app.post('/api/customers', requirePermission('can_edit_directory_fleet'), (req, res) => {
    const {
      customer_name,
      province,
      municipality,
      barangay,
      address,
      contact_number,
      notes,
      latitude,
      longitude,
      radius_m,
    } = req.body || {};
    if (!customer_name || !municipality) {
      res.status(422).json({ ok: false, error: 'Customer name and municipality are required.' });
      return;
    }
    const customer = store.createCustomer({
      customer_name: String(customer_name),
      province: province ? String(province) : 'Isabela',
      municipality: String(municipality),
      barangay: barangay ? String(barangay) : null,
      address: address ? String(address) : null,
      contact_number: contact_number ? String(contact_number) : null,
      notes: notes ? String(notes) : null,
      latitude: latitude != null && latitude !== '' ? Number(latitude) : null,
      longitude: longitude != null && longitude !== '' ? Number(longitude) : null,
      radius_m: radius_m != null ? Number(radius_m) : null,
    });
    res.status(201).json({ ok: true, customer });
  });

  app.patch('/api/customers/:id', requirePermission('can_edit_directory_fleet'), (req, res) => {
    const id = Number(req.params.id);
    const {
      customer_name,
      municipality,
      barangay,
      address,
      contact_number,
      notes,
      status,
      geofence_id,
      latitude,
      longitude,
      radius_m,
    } = req.body || {};

    const updated = store.updateCustomer(id, {
      customer_name: customer_name !== undefined ? String(customer_name) : undefined,
      municipality: municipality !== undefined ? String(municipality) : undefined,
      barangay: barangay !== undefined ? (barangay ? String(barangay) : null) : undefined,
      address: address !== undefined ? (address ? String(address) : null) : undefined,
      contact_number:
        contact_number !== undefined ? (contact_number ? String(contact_number) : null) : undefined,
      notes: notes !== undefined ? (notes ? String(notes) : null) : undefined,
      status: status === 'active' || status === 'inactive' ? status : undefined,
      geofence_id:
        geofence_id !== undefined ? (geofence_id ? Number(geofence_id) : null) : undefined,
      latitude:
        latitude !== undefined && latitude !== null && latitude !== '' ? Number(latitude) : null,
      longitude:
        longitude !== undefined && longitude !== null && longitude !== '' ? Number(longitude) : null,
      radius_m: radius_m !== undefined && radius_m !== null && radius_m !== '' ? Number(radius_m) : null,
    });
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Customer not found.' });
      return;
    }
    res.json({ ok: true, customer: updated });
  });

  app.delete('/api/customers/:id', requirePermission('can_edit_directory_fleet'), (req, res) => {
    if (!store.deleteCustomer(Number(req.params.id))) {
      res.status(404).json({ ok: false, error: 'Customer not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // Fleet, Personnel & Default Routes
  // =========================================================================
  app.get('/api/fleet', requireAuth(), (_req, res) => {
    const batteryHistoryByPlate = store.getTruckBatteryHistory24h();
    const enrichedTrucks = store.trucks.map((truck) => {
      const hist = batteryHistoryByPlate[truck.plate_number.trim().toUpperCase()];
      return {
        ...truck,
        battery_history_24h: hist?.samples ?? [],
        latest_battery_pct: hist?.latest_pct ?? null,
        latest_battery_charging: hist?.latest_charging ?? null,
        latest_telemetry_at: hist?.latest_at ?? null,
      };
    });
    res.json({
      ok: true,
      trucks: enrichedTrucks,
      batteryHistoryByPlate,
      personnel: store.personnel,
      routes: store.routes,
    });
  });

  app.post('/api/fleet/trucks', requirePermission('can_edit_directory_fleet'), (req: AuthedRequest, res) => {
    const {
      plate_number,
      truck_label,
      truck_type,
      default_driver_id,
      default_agent_id,
      default_route_id,
      notes,
      route_color,
    } = req.body || {};
    if (!plate_number) {
      res.status(422).json({ ok: false, error: 'Plate number is required.' });
      return;
    }
    if (route_color !== undefined && route_color !== null && route_color !== '' && req.user?.role !== 'site_admin') {
      res.status(403).json({
        ok: false,
        error: 'Only site administrators can assign truck route colors.',
      });
      return;
    }
    try {
      const truck = store.createTruck({
        plate_number: String(plate_number),
        truck_label: truck_label ? String(truck_label) : null,
        truck_type: truck_type ? String(truck_type) : 'LPG delivery',
        default_driver_id: default_driver_id ? Number(default_driver_id) : null,
        default_agent_id: default_agent_id ? Number(default_agent_id) : null,
        default_route_id: default_route_id ? Number(default_route_id) : null,
        notes: notes ? String(notes) : null,
        route_color: route_color ? String(route_color) : null,
      });
      res.status(201).json({ ok: true, truck });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to create truck.',
      });
    }
  });

  app.patch('/api/fleet/trucks/:id', requirePermission('can_edit_directory_fleet'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const {
      truck_label,
      truck_type,
      default_driver_id,
      default_agent_id,
      default_route_id,
      status,
      notes,
      route_color,
    } = req.body || {};
    if (route_color !== undefined && req.user?.role !== 'site_admin') {
      res.status(403).json({
        ok: false,
        error: 'Only site administrators can assign truck route colors.',
      });
      return;
    }
    try {
      const updated = store.updateTruck(id, {
        truck_label: truck_label !== undefined ? (truck_label ? String(truck_label) : null) : undefined,
        truck_type: truck_type !== undefined ? String(truck_type) : undefined,
        default_driver_id:
          default_driver_id !== undefined
            ? default_driver_id
              ? Number(default_driver_id)
              : null
            : undefined,
        default_agent_id:
          default_agent_id !== undefined
            ? default_agent_id
              ? Number(default_agent_id)
              : null
            : undefined,
        default_route_id:
          default_route_id !== undefined
            ? default_route_id
              ? Number(default_route_id)
              : null
            : undefined,
        status: status === 'active' || status === 'inactive' ? status : undefined,
        notes: notes !== undefined ? (notes ? String(notes) : null) : undefined,
        route_color:
          route_color !== undefined
            ? route_color
              ? String(route_color)
              : null
            : undefined,
      });
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Truck not found.' });
        return;
      }
      res.json({ ok: true, truck: updated });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update truck.',
      });
    }
  });

  app.delete('/api/fleet/trucks/:id', requirePermission('can_edit_directory_fleet'), (req, res) => {
    if (!store.deleteTruck(Number(req.params.id))) {
      res.status(404).json({ ok: false, error: 'Truck not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/fleet/personnel', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    const { full_name, personnel_type, phone, notes } = req.body || {};
    if (!full_name) {
      res.status(422).json({ ok: false, error: 'Full name is required.' });
      return;
    }
    const person = store.createPersonnel({
      full_name: String(full_name),
      personnel_type: ['driver', 'agent', 'both'].includes(personnel_type)
        ? personnel_type
        : 'both',
      phone: phone ? String(phone) : null,
      notes: notes ? String(notes) : null,
    });
    res.status(201).json({ ok: true, person });
  });

  app.patch('/api/fleet/personnel/:id', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    const id = Number(req.params.id);
    const { full_name, personnel_type, phone, status, notes } = req.body || {};
    const updated = store.updatePersonnel(id, {
      full_name: full_name !== undefined ? String(full_name) : undefined,
      personnel_type: ['driver', 'agent', 'both'].includes(personnel_type)
        ? personnel_type
        : undefined,
      phone: phone !== undefined ? (phone ? String(phone) : null) : undefined,
      status: status === 'active' || status === 'inactive' ? status : undefined,
      notes: notes !== undefined ? (notes ? String(notes) : null) : undefined,
    });
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Personnel record not found.' });
      return;
    }
    res.json({ ok: true, person: updated });
  });

  app.delete('/api/fleet/personnel/:id', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    if (!store.deletePersonnel(Number(req.params.id))) {
      res.status(404).json({ ok: false, error: 'Personnel record not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/fleet/routes', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    const { route_name, route_description, municipalities } = req.body || {};
    if (!route_name) {
      res.status(422).json({ ok: false, error: 'Route name is required.' });
      return;
    }
    const route = store.createRoute({
      route_name: String(route_name),
      route_description: route_description ? String(route_description) : null,
      municipalities: municipalities ? String(municipalities) : null,
    });
    res.status(201).json({ ok: true, route });
  });

  app.patch('/api/fleet/routes/:id', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    const id = Number(req.params.id);
    const { route_name, route_description, municipalities, status } = req.body || {};
    const updated = store.updateRoute(id, {
      route_name: route_name !== undefined ? String(route_name) : undefined,
      route_description:
        route_description !== undefined ? (route_description ? String(route_description) : null) : undefined,
      municipalities:
        municipalities !== undefined ? (municipalities ? String(municipalities) : null) : undefined,
      status: status === 'active' || status === 'inactive' ? status : undefined,
    });
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Route not found.' });
      return;
    }
    res.json({ ok: true, route: updated });
  });

  app.delete('/api/fleet/routes/:id', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    if (!store.deleteRoute(Number(req.params.id))) {
      res.status(404).json({ ok: false, error: 'Route not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // Daily Deliveries, POD, Truck Runs & Dispatch Shortcuts
  // =========================================================================
  app.get('/api/deliveries', requireAuth(), (req: AuthedRequest, res) => {
    const date = String(req.query.date || todayManilaDate());
    let items = store.deliveries.filter((d) => d.delivery_date === date);
    if (req.user?.role === 'driver_agent') {
      const dev = store.devices.find((d) => d.user_id === req.user?.id && d.status === 'active');
      if (dev?.truck_plate) {
        items = items.filter(
          (d) => (d.truck_plate || '').toLowerCase() === dev.truck_plate?.toLowerCase()
        );
      } else {
        items = [];
      }
    }
    items = items.slice().sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
    res.json({ ok: true, date, deliveries: items });
  });

  app.post('/api/deliveries', requirePermission('can_manage_dispatch'), (req, res) => {
    const {
      delivery_date,
      customer_id,
      customer_name,
      municipality,
      truck_plate,
      driver_name,
      agent_name,
      planned_quantity,
      remarks,
      geofence_id,
    } = req.body || {};
    if (!customer_name) {
      res.status(422).json({ ok: false, error: 'Customer name is required.' });
      return;
    }
    try {
      const delivery = store.createDelivery({
        delivery_date: delivery_date ? String(delivery_date) : todayManilaDate(),
        customer_id: customer_id ? Number(customer_id) : null,
        customer_name: String(customer_name),
        municipality: municipality ? String(municipality) : null,
        truck_plate: truck_plate ? String(truck_plate) : null,
        driver_name: driver_name ? String(driver_name) : null,
        agent_name: agent_name ? String(agent_name) : null,
        planned_quantity: planned_quantity != null ? Number(planned_quantity) : null,
        remarks: remarks ? String(remarks) : null,
        geofence_id: geofence_id ? Number(geofence_id) : null,
      });
      res.status(201).json({ ok: true, delivery });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to create delivery stop.',
      });
    }
  });

  app.patch('/api/deliveries/:id', requireAuth(['site_admin', 'staff_encoder', 'driver_agent']), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const {
      customer_name,
      municipality,
      planned_quantity,
      geofence_id,
      status,
      actual_quantity,
      empty_collected,
      payment_method,
      pod_note,
      truck_plate,
      driver_name,
      remarks,
    } = req.body || {};
    const allowed: DeliveryStatus[] = [
      'planned',
      'in_progress',
      'completed',
      'pending',
      'partial',
      'cancelled',
      'unassigned',
    ];
    const allowedPay: PaymentMethod[] = ['cash', 'gcash', 'charge', 'partial'];

    try {
      const updated = store.updateDelivery(
        id,
        {
          customer_name: customer_name !== undefined ? String(customer_name) : undefined,
          municipality: municipality !== undefined ? (municipality ? String(municipality) : null) : undefined,
          planned_quantity:
            planned_quantity !== undefined
              ? planned_quantity === null || planned_quantity === ''
                ? null
                : Number(planned_quantity)
              : undefined,
          geofence_id:
            geofence_id !== undefined ? (geofence_id ? Number(geofence_id) : null) : undefined,
          status: status && allowed.includes(status) ? status : undefined,
          actual_quantity:
            actual_quantity !== undefined
              ? actual_quantity === null
                ? null
                : Number(actual_quantity)
              : undefined,
          empty_collected:
            empty_collected !== undefined
              ? empty_collected === null
                ? null
                : Number(empty_collected)
              : undefined,
          payment_method:
            payment_method !== undefined
              ? payment_method && allowedPay.includes(payment_method)
                ? payment_method
                : null
              : undefined,
          pod_note: pod_note !== undefined ? (pod_note ? String(pod_note) : null) : undefined,
          truck_plate: truck_plate !== undefined ? (truck_plate ? String(truck_plate) : null) : undefined,
          driver_name: driver_name !== undefined ? (driver_name ? String(driver_name) : null) : undefined,
          remarks: remarks !== undefined ? (remarks ? String(remarks) : null) : undefined,
        },
        req.user?.role
      );

      if (!updated) {
        res.status(404).json({ ok: false, error: 'Delivery record not found.' });
        return;
      }
      res.json({ ok: true, delivery: updated });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update delivery stop.',
      });
    }
  });

  app.delete('/api/deliveries/:id', requirePermission('can_manage_dispatch'), (req, res) => {
    if (!store.deleteDelivery(Number(req.params.id))) {
      res.status(404).json({ ok: false, error: 'Delivery record not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/deliveries/:id/pod', requireAuth(['site_admin', 'staff_encoder', 'driver_agent']), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const {
      actual_quantity,
      empty_collected,
      payment_method,
      pod_note,
      pod_signature,
      pod_photo,
      status,
    } = req.body || {};

    try {
      const safeSig = validateSafeImageDataUrl(pod_signature);
      const safePhoto = validateSafeImageDataUrl(pod_photo);
      const allowedPay: PaymentMethod[] = ['cash', 'gcash', 'charge', 'partial'];
      const pay = allowedPay.includes(payment_method) ? (payment_method as PaymentMethod) : 'cash';
      const delStatus: DeliveryStatus = status === 'partial' ? 'partial' : 'completed';

      const updated = store.updateDelivery(
        id,
        {
          status: delStatus,
          actual_quantity: actual_quantity != null ? Math.max(0, Number(actual_quantity)) : null,
          empty_collected: empty_collected != null ? Math.max(0, Number(empty_collected)) : 0,
          payment_method: pay,
          pod_note: pod_note ? String(pod_note).trim() : null,
          pod_signature: safeSig,
          pod_photo: safePhoto,
        },
        req.user?.role
      );
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Delivery record not found.' });
        return;
      }
      res.json({ ok: true, delivery: updated });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid Proof of Delivery data.',
      });
    }
  });

  app.get('/api/runs', requireAuth(), (req, res) => {
    const date = String(req.query.date || todayManilaDate());
    const runs = store.runs.filter((r) => r.run_date === date);
    res.json({ ok: true, date, runs });
  });

  app.post('/api/runs', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    const {
      run_date,
      truck_plate,
      driver_name,
      agent_name,
      route_name,
      convoy_code,
      departure_time,
      load_out_full,
      notes,
    } = req.body || {};
    if (!truck_plate) {
      res.status(422).json({ ok: false, error: 'Truck plate is required.' });
      return;
    }
    try {
      const run = store.createRun({
        run_date: run_date ? String(run_date) : todayManilaDate(),
        truck_plate: String(truck_plate),
        driver_name: driver_name ? String(driver_name) : null,
        agent_name: agent_name ? String(agent_name) : null,
        route_name: route_name ? String(route_name) : null,
        convoy_code: convoy_code ? String(convoy_code) : null,
        departure_time: departure_time ? String(departure_time) : null,
        load_out_full: load_out_full != null ? Number(load_out_full) : 0,
        notes: notes ? String(notes) : null,
      });
      res.status(201).json({ ok: true, run });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to create truck run.',
      });
    }
  });

  app.patch('/api/runs/:id/loadout', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    const id = Number(req.params.id);
    const { load_out_full, returned_full, returned_empty, status } = req.body || {};
    const validStatuses: TruckRunStatus[] = ['planned', 'in_progress', 'completed', 'cancelled'];
    const updated = store.updateRunLoadout(id, {
      load_out_full: load_out_full !== undefined ? Number(load_out_full) : undefined,
      returned_full:
        returned_full !== undefined
          ? returned_full === null || returned_full === ''
            ? null
            : Number(returned_full)
          : undefined,
      returned_empty:
        returned_empty !== undefined
          ? returned_empty === null || returned_empty === ''
            ? null
            : Number(returned_empty)
          : undefined,
      status: status && validStatuses.includes(status) ? status : undefined,
    });
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Truck run not found.' });
      return;
    }
    res.json({ ok: true, run: updated });
  });

  app.patch('/api/runs/:id', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    const id = Number(req.params.id);
    const {
      truck_plate,
      driver_name,
      agent_name,
      route_name,
      convoy_code,
      load_out_full,
      returned_full,
      returned_empty,
      status,
      notes,
    } = req.body || {};
    const validStatuses: TruckRunStatus[] = ['planned', 'in_progress', 'completed', 'cancelled'];
    try {
      const updated = store.updateRun(id, {
        truck_plate: truck_plate !== undefined ? String(truck_plate) : undefined,
        driver_name: driver_name !== undefined ? (driver_name ? String(driver_name) : null) : undefined,
        agent_name: agent_name !== undefined ? (agent_name ? String(agent_name) : null) : undefined,
        route_name: route_name !== undefined ? (route_name ? String(route_name) : null) : undefined,
        convoy_code: convoy_code !== undefined ? (convoy_code ? String(convoy_code) : null) : undefined,
        load_out_full: load_out_full !== undefined ? Number(load_out_full) : undefined,
        returned_full:
          returned_full !== undefined
            ? returned_full === null || returned_full === ''
              ? null
              : Number(returned_full)
            : undefined,
        returned_empty:
          returned_empty !== undefined
            ? returned_empty === null || returned_empty === ''
              ? null
              : Number(returned_empty)
            : undefined,
        status: status && validStatuses.includes(status) ? status : undefined,
        notes: notes !== undefined ? (notes ? String(notes) : null) : undefined,
      });
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Truck run not found.' });
        return;
      }
      res.json({ ok: true, run: updated });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update truck run.',
      });
    }
  });

  app.delete('/api/runs/:id', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    if (!store.deleteRun(Number(req.params.id))) {
      res.status(404).json({ ok: false, error: 'Truck run not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/runs/combine', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    const { source_run_id, target_run_id, mode, convoy_code } = req.body || {};
    const srcId = Number(source_run_id);
    const tgtId = Number(target_run_id);
    if (!Number.isFinite(srcId) || !Number.isFinite(tgtId)) {
      res.status(422).json({ ok: false, error: 'Both source and target truck runs are required.' });
      return;
    }
    const cleanMode = mode === 'merge' ? 'merge' : 'convoy';
    try {
      const result = store.combineRuns({
        source_run_id: srcId,
        target_run_id: tgtId,
        mode: cleanMode,
        convoy_code: convoy_code ? String(convoy_code) : null,
      });
      res.json({ ok: true, ...result });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to combine truck runs.',
      });
    }
  });

  app.post('/api/runs/clone-yesterday', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    try {
      const date = String(req.body?.date || todayManilaDate());
      const truckPlate = req.body?.truck_plate ? String(req.body.truck_plate) : undefined;
      const result = store.cloneYesterdayRun(date, truckPlate);
      res.json({ ok: true, ...result });
    } catch (err: unknown) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to copy yesterday run.',
      });
    }
  });

  app.post('/api/runs/load-route', requireAuth(['site_admin', 'staff_encoder']), (req, res) => {
    try {
      const { date, truck_plate, route_id } = req.body || {};
      if (!truck_plate || !route_id) {
        res.status(422).json({ ok: false, error: 'Truck plate and route are required.' });
        return;
      }
      const result = store.loadDefaultRouteStops(
        String(date || todayManilaDate()),
        String(truck_plate),
        Number(route_id)
      );
      res.json({ ok: true, ...result });
    } catch (err: unknown) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load route.',
      });
    }
  });

  app.post('/api/runs/optimize-stops', requireAuth(['site_admin', 'staff_encoder']), async (req, res) => {
    const { date, truck_plate } = req.body || {};
    if (!truck_plate) {
      res.status(422).json({ ok: false, error: 'Truck plate is required.' });
      return;
    }
    const result = await store.optimizeStopsForTruck(
      String(date || todayManilaDate()),
      String(truck_plate)
    );
    res.json({ ok: true, ...result });
  });

  app.post('/api/runs/ai-route-optimizer', requireAuth(['site_admin', 'staff_encoder']), async (req, res) => {
    const { date, truck_plate, apply } = req.body || {};
    if (!truck_plate) {
      res.status(422).json({ ok: false, error: 'Truck plate is required.' });
      return;
    }
    try {
      const result = await store.getAiRouteOptimization(
        String(date || todayManilaDate()),
        String(truck_plate),
        Boolean(apply)
      );
      res.json({ ok: true, result });
    } catch (err: unknown) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'AI Route Optimization failed.',
      });
    }
  });

  app.post('/api/runs/:id/events', requireAuth(['site_admin', 'staff_encoder', 'driver_agent']), (req, res) => {
    const run = store.runs.find((r) => r.id === Number(req.params.id));
    if (!run) {
      res.status(404).json({ ok: false, error: 'Truck run not found.' });
      return;
    }
    const { event_type, place_name, municipality, details } = req.body || {};
    const validTypes: TruckRunEvent['event_type'][] = [
      'departure',
      'arrival',
      'delivery_completed',
      'return',
      'stop',
      'geofence_enter',
      'geofence_exit',
    ];
    const type: TruckRunEvent['event_type'] = validTypes.includes(event_type) ? event_type : 'stop';
    const ev = store.addRunEvent(run, {
      event_type: type,
      place_name: place_name ? String(place_name) : undefined,
      municipality: municipality ? String(municipality) : null,
      details: details ? String(details) : null,
      source: 'manual',
    });
    res.status(201).json({ ok: true, run, event: ev });
  });

  // =========================================================================
  // True Daily Route Geometry, Offline Route Packs, Comms & Security Settings
  // =========================================================================
  app.get('/api/routes/snap', requireAuth(), async (req: AuthedRequest, res) => {
    const date = String(req.query.date || todayManilaDate());
    const deviceIdParam = req.query.device_id ? Number(req.query.device_id) : null;
    const truckPlateParam = req.query.truck_plate ? String(req.query.truck_plate).trim() : '';

    const tracks = store.getTracksForDate(date, req.user);
    const targetTrack =
      (deviceIdParam ? tracks.find((t) => t.device_id === deviceIdParam) : null) ||
      (truckPlateParam
        ? tracks.find(
            (t) => (t.truck_plate || '').toLowerCase() === truckPlateParam.toLowerCase()
          )
        : null);

    if (!targetTrack) {
      res.json({
        ok: true,
        date,
        device_id: deviceIdParam,
        truck_plate: truckPlateParam || null,
        road: { coordinates: [], distance_m: 0, duration_s: 0, snapped: false, method: 'gps_filtered' },
        planned_road: { coordinates: [], distance_m: 0, duration_s: 0, snapped: false, steps: [] },
        points: [],
      });
      return;
    }

    const [road, plannedRoad] = await Promise.all([
      snapPointsToRoad(targetTrack.points),
      store.getPlannedRouteForTrack(targetTrack.device_id, date),
    ]);
    res.json({
      ok: true,
      date,
      device_id: targetTrack.device_id,
      truck_plate: targetTrack.truck_plate,
      driver_name: targetTrack.user_name,
      road,
      planned_road: plannedRoad,
      points: targetTrack.points,
    });
  });

  app.get('/api/mobile/offline-pack', requireAuth(), async (req: AuthedRequest, res) => {
    if (req.user?.role === 'manager_viewer') {
      res.status(403).json({
        ok: false,
        error: 'Viewer accounts are not connected to trucks and do not download truck route packs.',
      });
      return;
    }

    const date = String(req.query.date || todayManilaDate());
    const requestedDeviceId = req.query.device_id ? Number(req.query.device_id) : null;

    let targetDevice = requestedDeviceId
      ? store.devices.find((d) => d.id === requestedDeviceId && d.status === 'active')
      : undefined;
    if (req.user?.role === 'driver_agent') {
      const assigned = store.devices.find(
        (d) => d.user_id === req.user?.id && d.status === 'active'
      );
      if (targetDevice && targetDevice.user_id !== req.user.id) {
        res.status(403).json({ ok: false, error: 'You can only download your assigned offline route pack.' });
        return;
      }
      targetDevice = assigned || targetDevice;
    } else if (!targetDevice) {
      targetDevice = store.devices.find(
        (d) => d.status === 'active' && d.role === 'driver_agent' && Boolean(d.truck_plate)
      );
    }

    if (!targetDevice) {
      res.status(404).json({ ok: false, error: 'No active delivery phone found.' });
      return;
    }
    if (targetDevice.role !== 'driver_agent' || !targetDevice.truck_plate) {
      res.status(422).json({
        ok: false,
        error: 'TrackerPhones and Viewers are not connected to trucks.',
      });
      return;
    }

    const pack = await store.buildOfflineRoutePack(targetDevice, date);
    res.json({ ok: true, pack });
  });

  app.get('/api/messages', requireAuth(), (req: AuthedRequest, res) => {
    const deviceId = req.query.device_id ? Number(req.query.device_id) : null;
    const messages = store.listMessages(deviceId, req.user);
    const readerRole = req.user?.role || 'driver_agent';
    const unreadCount = messages.filter((m) => {
      if (m.read_at) return false;
      return readerRole === 'driver_agent'
        ? m.sender_role !== 'driver_agent'
        : m.sender_role === 'driver_agent';
    }).length;
    res.json({
      ok: true,
      messages,
      unread_count: unreadCount,
      management_phone: store.getSecuritySettings().management_phone,
    });
  });

  app.post('/api/messages', requireAuth(), (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const { device_id, category, body, latitude, longitude } = req.body || {};
    const cleanBody = String(body || '').trim();
    if (!cleanBody) {
      res.status(422).json({ ok: false, error: 'Message body is required.' });
      return;
    }
    if (cleanBody.length > 600) {
      res.status(422).json({ ok: false, error: 'Message too long (max 600 characters).' });
      return;
    }

    let targetDevice = device_id
      ? store.devices.find((d) => d.id === Number(device_id) && d.status === 'active')
      : undefined;
    if (req.user.role === 'driver_agent') {
      const assigned = store.devices.find(
        (d) => d.user_id === req.user?.id && d.status === 'active'
      );
      if (targetDevice && targetDevice.user_id !== req.user.id) {
        res.status(403).json({ ok: false, error: 'Drivers can only message from their assigned unit.' });
        return;
      }
      targetDevice = assigned || targetDevice;
    } else if (!targetDevice) {
      targetDevice = store.devices.find((d) => d.status === 'active');
    }

    if (!targetDevice) {
      res.status(404).json({ ok: false, error: 'Target unit device not found.' });
      return;
    }

    const allowedCats: DispatchMessageCategory[] = [
      'general',
      'delay',
      'customer_closed',
      'mechanical',
      'stock_request',
      'emergency',
      'dispatch_reply',
    ];
    const msgCat: DispatchMessageCategory = allowedCats.includes(category)
      ? category
      : req.user.role === 'driver_agent'
      ? 'general'
      : 'dispatch_reply';

    const message = store.createDispatchMessage({
      device: targetDevice,
      sender: req.user,
      category: msgCat,
      body: cleanBody,
      latitude: latitude != null && Number.isFinite(Number(latitude)) ? Number(latitude) : null,
      longitude: longitude != null && Number.isFinite(Number(longitude)) ? Number(longitude) : null,
    });
    res.status(201).json({ ok: true, message });
  });

  app.post('/api/messages/read', requireAuth(), (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const requestedDeviceId = req.body?.device_id ? Number(req.body.device_id) : null;
    let targetDevice = requestedDeviceId
      ? store.devices.find((d) => d.id === requestedDeviceId && d.status === 'active')
      : undefined;
    if (req.user.role === 'driver_agent') {
      const assigned = store.devices.find((d) => d.user_id === req.user?.id && d.status === 'active');
      if (targetDevice && targetDevice.user_id !== req.user.id) {
        res.status(403).json({ ok: false, error: 'Access denied.' });
        return;
      }
      targetDevice = assigned || targetDevice;
    }
    if (!targetDevice) {
      res.json({ ok: true, updated: 0 });
      return;
    }
    const updated = store.markMessagesRead(targetDevice.id, req.user.role);
    res.json({ ok: true, updated });
  });

  app.delete('/api/messages/:id', requireAuth(['site_admin']), (req, res) => {
    if (!store.deleteDispatchMessage(Number(req.params.id))) {
      res.status(404).json({ ok: false, error: 'Message not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/security/settings', requireAuth(), (_req, res) => {
    res.json({ ok: true, ...store.getSecuritySettings() });
  });

  app.patch('/api/security/settings', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    const { management_phone, supervisor_pin } = req.body || {};
    try {
      const changes: string[] = [];
      if (typeof management_phone === 'string' && management_phone.trim()) {
        store.setManagementPhone(management_phone);
        changes.push(`hotline=${management_phone.trim()}`);
      }
      if (typeof supervisor_pin === 'string' && supervisor_pin.trim()) {
        store.setSupervisorPin(supervisor_pin);
        changes.push('shift_lock_pin_rotated');
      }
      if (changes.length > 0) {
        store.logAdminAudit(
          req.user,
          'update_security_settings',
          'security',
          null,
          `Updated security settings (${changes.join(', ')})`
        );
      }
      res.json({ ok: true, ...store.getSecuritySettings() });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update security settings.',
      });
    }
  });

  app.post('/api/security/verify-pin', requireAuth(), (req: AuthedRequest, res) => {
    const { pin } = req.body || {};
    const valid = store.verifySupervisorPin(String(pin || ''));
    if (!valid && req.user?.role === 'driver_agent') {
      const assigned = store.devices.find(
        (d) => d.user_id === req.user?.id && d.status === 'active'
      );
      if (assigned) {
        store.reportTamperEvent(
          assigned,
          'pin_bypass',
          'Incorrect Supervisor PIN entered during shift lock check.'
        );
      }
    }
    res.json({
      ok: true,
      valid,
      supervisor_pin_configured: store.isSupervisorPinConfigured(),
    });
  });

  const parseShiftScope = (raw: unknown): CompletedShiftScope => {
    const val = String(raw || '').trim();
    if (val === '30d' || val === '7d' || val === 'date') return val;
    return 'all';
  };

  app.get('/api/reports/daily', requireAuth(), (req: AuthedRequest, res) => {
    const date = String(req.query.date || todayManilaDate());
    const truck = req.user?.role === 'driver_agent'
      ? store.devices.find((d) => d.user_id === req.user?.id)?.truck_plate || ''
      : String(req.query.truck || '');
    const driver = String(req.query.driver || '');
    const shift_scope = parseShiftScope(req.query.shift_scope);
    res.json(store.getDailyReport(date, { truck, driver, shift_scope }));
  });

  app.get('/api/reports/trip-replay', requireAuth(), async (req: AuthedRequest, res) => {
    try {
      const date = String(req.query.date || todayManilaDate());
      const ownDev = req.user?.role === 'driver_agent'
        ? store.devices.find((d) => d.user_id === req.user?.id && d.status === 'active')
        : undefined;
      const truck = req.user?.role === 'driver_agent'
        ? ownDev?.truck_plate || ''
        : req.query.truck
        ? String(req.query.truck)
        : undefined;
      const deviceId = req.user?.role === 'driver_agent'
        ? ownDev?.id
        : req.query.device_id
        ? Number(req.query.device_id)
        : undefined;
      const startTime = req.query.start_time ? String(req.query.start_time) : '00:00';
      const endTime = req.query.end_time ? String(req.query.end_time) : '23:59';
      const replay = await store.getTripReplay({
        truck,
        device_id: deviceId,
        date,
        start_time: startTime,
        end_time: endTime,
      });
      res.json(replay);
    } catch (err: unknown) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load trip replay.',
      });
    }
  });

  app.get('/api/reports/daily/csv', requirePermission('can_export_reports'), (req: AuthedRequest, res) => {
    const date = String(req.query.date || todayManilaDate());
    const truck = req.user?.role === 'driver_agent'
      ? store.devices.find((d) => d.user_id === req.user?.id)?.truck_plate || ''
      : String(req.query.truck || '');
    const driver = String(req.query.driver || '');
    const shift_scope = parseShiftScope(req.query.shift_scope);
    const rawView = String(req.query.view || 'all').trim().toLowerCase();
    const view = ['summary', 'drivers', 'trips', 'leaderboard', 'customers', 'alerts', 'shifts', 'all'].includes(rawView)
      ? rawView
      : 'all';
    const report = store.getDailyReport(date, { truck, driver, shift_scope });

    const csvCell = (val: string | number | boolean | null | undefined) => {
      const s = String(val ?? '');
      return `"${s.replace(/"/g, '""')}"`;
    };

    const lines: string[] = [];
    const safeDate = date.replace(/[^0-9-]/g, '') || 'report';
    let filename = `mgtrack-daily-report-${safeDate}.csv`;

    const summaryHeaders = [
      'Driver',
      'Trucks',
      'Helper / Agent',
      'Completed Shifts',
      'Last Shift Date',
      'Total Distance (km)',
      'Avg Km / Shift',
      'Distance Basis',
      'Total Idle (min)',
      'Idle Stops',
      'Driving Time (min)',
      'Shift Time (min)',
      'Idle Share (%)',
      'Stops Completed',
      'Cylinders Delivered',
      'Empties Collected',
    ];
    const buildSummaryRows = () =>
      report.completed_shift_summaries.map((cs) =>
        [
          csvCell(cs.driver_name),
          csvCell(cs.truck_plates.join(', ')),
          csvCell(cs.agent_names.join(', ')),
          cs.completed_shifts_count,
          csvCell(cs.last_shift_date),
          cs.total_distance_km,
          cs.avg_distance_per_shift_km,
          csvCell(cs.has_estimated_distance ? 'Includes Stop Estimate' : 'GPS Tracked'),
          cs.total_idle_minutes,
          cs.total_idle_stops_count,
          cs.total_driving_minutes,
          cs.total_shift_minutes,
          cs.idle_share_pct,
          cs.total_deliveries_completed,
          cs.total_cylinders_delivered,
          cs.total_empties_collected,
        ].join(',')
      );

    const driverHeaders = [
      'Date',
      'Truck Plate',
      'Driver',
      'Agent',
      'Route',
      'Status',
      'Shift Start',
      'Shift End',
      'Shift Active (min)',
      'Idle Time (min)',
      'Idle Stops',
      'Driving Time (min)',
      'Delivery Distance (km)',
      'GPS Points',
      'Avg Speed (km/h)',
      'Max Speed (km/h)',
      'Load Out Full',
      'Full Delivered',
      'Empties Collected',
      'Returned Full',
      'Returned Empty',
      'Load Variance',
      'Stops Completed',
      'Stops Planned',
      'Unmatched Stops',
      'Compliance Alerts',
    ];
    const buildDriverRows = () =>
      report.driver_summaries.map((ds) => {
        const idleMin = ds.idle_minutes ?? 0;
        const drivingMin = Math.max(0, ds.active_minutes - idleMin);
        return [
          csvCell(report.date),
          csvCell(ds.truck_plate),
          csvCell(ds.driver_name),
          csvCell(ds.agent_name),
          csvCell(ds.route_name),
          csvCell(ds.run_status),
          csvCell(ds.shift_start),
          csvCell(ds.shift_end),
          ds.active_minutes,
          idleMin,
          ds.idle_stops_count ?? 0,
          drivingMin,
          ds.distance_km,
          ds.gps_points_count,
          ds.avg_speed_kmh,
          ds.max_speed_kmh,
          ds.load_out_full,
          ds.cylinders_delivered,
          ds.empties_collected,
          ds.returned_full ?? '',
          ds.returned_empty ?? '',
          ds.load_variance,
          ds.deliveries_completed,
          ds.deliveries_planned,
          ds.unmatched_stops_count,
          ds.alerts_count,
        ].join(',');
      });

    const customerHeaders = [
      'Date',
      'Customer / Store',
      'Municipality',
      'Visit Type',
      'Truck',
      'Driver',
      'GPS Verified',
      'Arrived At',
      'Departed At',
      'Dwell (min)',
      'Planned Full',
      'Actual Full',
      'Empty In',
      'Payment',
      'POD Recorded',
      'Status',
      'Remarks',
    ];
    const buildCustomerRows = () =>
      report.customer_visits.map((cv) =>
        [
          csvCell(report.date),
          csvCell(cv.customer_name),
          csvCell(cv.municipality),
          csvCell(cv.visit_type),
          csvCell(cv.truck_plate),
          csvCell(cv.driver_name),
          cv.visit_verified_by_gps ? 'YES' : 'NO',
          csvCell(cv.arrived_at),
          csvCell(cv.departed_at),
          cv.dwell_minutes ?? '',
          cv.planned_quantity ?? '',
          cv.actual_quantity ?? '',
          cv.empty_collected ?? '',
          csvCell(cv.payment_method),
          cv.has_pod ? 'YES' : 'NO',
          csvCell(cv.delivery_status),
          csvCell(cv.pod_note || cv.remarks),
        ].join(',')
      );

    if (view === 'summary') {
      filename = `mgtrack-driver-shift-summary-${shift_scope}-${safeDate}.csv`;
      lines.push(summaryHeaders.join(','));
      lines.push(...buildSummaryRows());
    } else if (view === 'shifts') {
      filename = `mgtrack-completed-shifts-detail-${shift_scope}-${safeDate}.csv`;
      lines.push(
        [
          'Driver',
          'Helper / Agent',
          'Run Date',
          'Run #',
          'Truck Plate',
          'Route',
          'Shift Start',
          'Shift End',
          'Shift Time (min)',
          'Distance (km)',
          'Distance Source',
          'Idle Time (min)',
          'Idle Stops',
          'Driving Time (min)',
          'GPS Points',
          'Stops Completed',
          'Stops Planned',
          'Cylinders Delivered',
          'Empties Collected',
        ].join(',')
      );
      for (const cs of report.completed_shift_summaries) {
        for (const shift of cs.shifts) {
          lines.push(
            [
              csvCell(shift.driver_name),
              csvCell(shift.agent_name),
              csvCell(shift.run_date),
              shift.run_number,
              csvCell(shift.truck_plate),
              csvCell(shift.route_name),
              csvCell(shift.shift_start),
              csvCell(shift.shift_end),
              shift.shift_minutes,
              shift.distance_km,
              csvCell(shift.distance_source),
              shift.idle_minutes,
              shift.idle_stops_count,
              shift.driving_minutes,
              shift.gps_points_count,
              shift.deliveries_completed,
              shift.deliveries_planned,
              shift.cylinders_delivered,
              shift.empties_collected,
            ].join(',')
          );
        }
      }
    } else if (view === 'drivers') {
      filename = `mgtrack-daily-driver-shifts-${safeDate}.csv`;
      lines.push(driverHeaders.join(','));
      lines.push(...buildDriverRows());
    } else if (view === 'customers') {
      filename = `mgtrack-customer-visits-${safeDate}.csv`;
      lines.push(customerHeaders.join(','));
      lines.push(...buildCustomerRows());
    } else if (view === 'trips') {
      filename = `mgtrack-trip-summary-${safeDate}.csv`;
      lines.push(
        [
          'Truck Plate',
          'Driver',
          'Total Distance (km)',
          'Engine-On Time (min)',
          'Fuel Est. (L)',
          'Avg Speed (km/h)',
          'Max Speed (km/h)',
          'Idle Time (min)',
          'Idle Stops',
          'Geofence Visits',
        ].join(',')
      );
      for (const ds of report.driver_summaries) {
        lines.push(
          [
            csvCell(ds.truck_plate),
            csvCell(ds.driver_name),
            ds.distance_km,
            ds.engine_on_minutes ?? ds.active_minutes,
            ds.fuel_consumption_liters ?? 0,
            ds.avg_speed_kmh,
            ds.max_speed_kmh,
            ds.idle_minutes ?? 0,
            ds.idle_stops_count ?? 0,
            ds.geofences_visited_count,
          ].join(',')
        );
      }
    } else if (view === 'leaderboard') {
      filename = `mgtrack-fleet-leaderboard-${safeDate}.csv`;
      lines.push(
        [
          'Rank',
          'Driver',
          'Agent',
          'Truck Plate',
          'Overall Score',
          'Tier',
          'Badge',
          'Deliveries Completed',
          'Deliveries Planned',
          'Completion Rate (%)',
          'On-Time Arrivals (%)',
          'Cylinders Delivered',
          'Total Distance (km)',
          'Fuel Est. (L)',
          'Fuel Efficiency (km/L)',
          'Idle Time (min)',
          'Idle Share (%)',
          'Alerts Count',
        ].join(',')
      );
      const lb =
        report.leaderboard ||
        store.computeFleetLeaderboard(report.driver_summaries, report.date);
      for (const d of lb.all_drivers) {
        lines.push(
          [
            d.rank,
            csvCell(d.driver_name),
            csvCell(d.agent_name),
            csvCell(d.truck_plate),
            d.overall_score,
            csvCell(d.tier),
            csvCell(d.badge),
            d.deliveries_completed,
            d.deliveries_planned,
            d.completion_rate_pct,
            d.on_time_arrivals_pct,
            d.cylinders_delivered,
            d.total_distance_km,
            d.fuel_consumption_liters,
            d.fuel_efficiency_km_per_liter,
            d.idle_minutes,
            d.idle_share_pct,
            d.alerts_count,
          ].join(',')
        );
      }
    } else if (view === 'alerts') {
      filename = `mgtrack-compliance-alerts-${safeDate}.csv`;
      lines.push(
        [
          'Date',
          'Recorded At',
          'Severity',
          'Alert Type',
          'Truck Plate',
          'Driver',
          'Title',
          'Details',
          'Resolved At',
        ].join(',')
      );
      for (const al of report.exception_alerts) {
        lines.push(
          [
            csvCell(al.alert_date),
            csvCell(al.recorded_at),
            csvCell(al.severity),
            csvCell(al.alert_type),
            csvCell(al.truck_plate),
            csvCell(al.driver_name),
            csvCell(al.title),
            csvCell(al.details),
            csvCell(al.resolved_at),
          ].join(',')
        );
      }
    } else {
      lines.push('MGTRACK DAILY OPERATIONS & RECONCILIATION REPORT');
      lines.push(`Date,${csvCell(report.date)}`);
      lines.push(`Completed Shifts Scope,${csvCell(report.completed_shift_scope)}`);
      lines.push('');
      lines.push('COMPLETED SHIFTS DRIVER SUMMARY');
      lines.push(summaryHeaders.join(','));
      lines.push(...buildSummaryRows());
      lines.push('');
      lines.push('DAILY BY DRIVER / AGENT');
      lines.push(driverHeaders.join(','));
      lines.push(...buildDriverRows());
      lines.push('');
      lines.push('CUSTOMER VISITS & PROOF OF DELIVERY');
      lines.push(customerHeaders.join(','));
      lines.push(...buildCustomerRows());
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send('\uFEFF' + lines.join('\r\n'));
  });

  // =========================================================================
  // Fleet Maintenance Tracker (Mileage & Engine-On Hours)
  // =========================================================================
  app.get('/api/maintenance', requireAuth(), (_req, res) => {
    res.json(store.getMaintenanceOverview());
  });

  app.patch(
    '/api/maintenance/trucks/:id/baseline',
    requirePermission('can_edit_directory_fleet'),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const { baseline_odometer_km, baseline_engine_hours } = req.body || {};
      const updated = store.updateTruckBaselines(
        id,
        Number(baseline_odometer_km ?? 0),
        Number(baseline_engine_hours ?? 0),
        req.user
      );
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Truck not found.' });
        return;
      }
      res.json({ ok: true, telemetry: updated });
    }
  );

  app.post(
    '/api/maintenance/schedules',
    requirePermission('can_edit_directory_fleet'),
    (req: AuthedRequest, res) => {
      try {
        const schedule = store.createMaintenanceSchedule(req.body || {}, req.user);
        res.status(201).json({ ok: true, schedule });
      } catch (err: unknown) {
        res.status(422).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to create maintenance schedule.',
        });
      }
    }
  );

  app.patch(
    '/api/maintenance/schedules/:id',
    requirePermission('can_edit_directory_fleet'),
    (req, res) => {
      try {
        const schedule = store.updateMaintenanceSchedule(Number(req.params.id), req.body || {});
        if (!schedule) {
          res.status(404).json({ ok: false, error: 'Maintenance schedule not found.' });
          return;
        }
        res.json({ ok: true, schedule });
      } catch (err: unknown) {
        res.status(422).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to update maintenance schedule.',
        });
      }
    }
  );

  app.delete(
    '/api/maintenance/schedules/:id',
    requirePermission('can_edit_directory_fleet'),
    (req: AuthedRequest, res) => {
      if (!store.deleteMaintenanceSchedule(Number(req.params.id), req.user)) {
        res.status(404).json({ ok: false, error: 'Maintenance schedule not found.' });
        return;
      }
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/maintenance/logs',
    requirePermission('can_edit_directory_fleet'),
    (req: AuthedRequest, res) => {
      try {
        const result = store.logMaintenanceService(req.body || {}, req.user);
        res.status(201).json({ ok: true, ...result });
      } catch (err: unknown) {
        res.status(422).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to log maintenance service.',
        });
      }
    }
  );

  // =========================================================================
  // Shareable Live Location Links
  // =========================================================================
  app.get('/api/share-links', requireAuth(), (_req, res) => {
    res.json({ ok: true, shareLinks: store.shareLinks });
  });

  app.post('/api/share-links', requirePermission('can_share_live_links'), (req, res) => {
    const { device_id, run_id, label, target_geofence_id, expires_hours } = req.body || {};
    const link = store.createShareLink({
      device_id: Number(device_id),
      run_id: run_id ? Number(run_id) : null,
      label: label ? String(label) : undefined,
      target_geofence_id: target_geofence_id ? Number(target_geofence_id) : null,
      expires_hours: expires_hours ? Number(expires_hours) : 12,
    });
    if (!link) {
      res.status(404).json({ ok: false, error: 'Active device not found.' });
      return;
    }
    res.status(201).json({ ok: true, shareLink: link });
  });

  app.delete('/api/share-links/:token', requirePermission('can_share_live_links'), (req, res) => {
    if (!store.revokeShareLink(String(req.params.token))) {
      res.status(404).json({ ok: false, error: 'Share link not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // Admin: Users, Phone Codes, Applications, Approved Devices, Suggestions
  // =========================================================================
  app.get('/api/users', requireAuth(['site_admin']), (_req, res) => {
    res.json({ ok: true, users: store.users.map((u) => store.sanitizeUser(u)) });
  });

  app.post('/api/users', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    if (!hasUserPermission(req.user, 'can_manage_devices_users')) {
      res.status(403).json({ ok: false, error: 'User & Device management permission is required.' });
      return;
    }
    const { full_name, username, password, role, admin_kind, permissions, email, phone, avatar_photo } =
      req.body || {};
    const cleanUser = String(username || '').trim().toLowerCase();
    if (!full_name || cleanUser.length < 3 || String(password || '').length < 6) {
      res.status(422).json({
        ok: false,
        error: 'Full name, username (3+ chars), and password (6+ chars) are required.',
      });
      return;
    }
    if (store.users.some((u) => u.username.toLowerCase() === cleanUser)) {
      res.status(409).json({ ok: false, error: 'Username already exists.' });
      return;
    }
    const validRoles: UserRole[] = [
      'site_admin',
      'manager_viewer',
      'staff_encoder',
      'driver_agent',
    ];
    const validAdminKinds: AdminRoleKind[] = [
      'super_admin',
      'fleet_admin',
      'access_admin',
      'plant_admin',
    ];
    const assignedRole: UserRole = validRoles.includes(role) ? role : 'driver_agent';
    const assignedAdminKind: AdminRoleKind | null =
      assignedRole === 'site_admin'
        ? validAdminKinds.includes(admin_kind)
          ? admin_kind
          : 'plant_admin'
        : null;
    if (
      assignedRole === 'site_admin' &&
      assignedAdminKind === 'super_admin' &&
      req.user?.admin_kind &&
      req.user.admin_kind !== 'super_admin'
    ) {
      res.status(403).json({
        ok: false,
        error: 'Only a Super Admin can create another Super Admin account.',
      });
      return;
    }
    try {
      const safeAvatar =
        avatar_photo !== undefined ? validateSafeImageDataUrl(avatar_photo) : null;
      const user = store.createUser({
        full_name: String(full_name),
        username: cleanUser,
        password: String(password),
        role: assignedRole,
        admin_kind: assignedAdminKind,
        permissions: sanitizePermissionPatch(permissions),
        email: email ? String(email) : null,
        phone: phone ? String(phone) : null,
        avatar_photo: safeAvatar,
      });
      store.logAdminAudit(
        req.user,
        'create_user',
        'user',
        user.id,
        `Created @${user.username} as ${user.role}${user.admin_kind ? ` (${user.admin_kind})` : ''}`
      );
      res.status(201).json({ ok: true, user });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid user details.',
      });
    }
  });

  app.post('/api/users/bulk', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    if (!hasUserPermission(req.user, 'can_manage_devices_users')) {
      res.status(403).json({ ok: false, error: 'User & Device management permission is required.' });
      return;
    }
    const { user_ids, role, admin_kind, status } = req.body || {};
    const validStatus: AccountStatus[] = ['active', 'inactive'];
    const validRoles: UserRole[] = [
      'site_admin',
      'manager_viewer',
      'staff_encoder',
      'driver_agent',
    ];
    const validAdminKinds: AdminRoleKind[] = [
      'super_admin',
      'fleet_admin',
      'access_admin',
      'plant_admin',
    ];

    if (!Array.isArray(user_ids) || user_ids.length === 0) {
      res.status(422).json({ ok: false, error: 'Select at least one account.' });
      return;
    }
    const ids = user_ids.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0);
    if (ids.length === 0) {
      res.status(422).json({ ok: false, error: 'Invalid user IDs.' });
      return;
    }
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Unauthorized.' });
      return;
    }
    const result = store.bulkUpdateUsers(
      ids,
      {
        role: validRoles.includes(role) ? role : undefined,
        admin_kind: validAdminKinds.includes(admin_kind) ? admin_kind : undefined,
        status: validStatus.includes(status) ? status : undefined,
      },
      req.user
    );
    res.json({ ok: true, ...result });
  });

  app.patch('/api/users/:id', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    if (!hasUserPermission(req.user, 'can_manage_devices_users')) {
      res.status(403).json({ ok: false, error: 'User & Device management permission is required.' });
      return;
    }
    const id = Number(req.params.id);
    const { full_name, username, email, phone, role, admin_kind, permissions, status, password, avatar_photo } =
      req.body || {};
    const validStatus: AccountStatus[] = ['active', 'inactive'];
    const validRoles: UserRole[] = [
      'site_admin',
      'manager_viewer',
      'staff_encoder',
      'driver_agent',
    ];
    const validAdminKinds: AdminRoleKind[] = [
      'super_admin',
      'fleet_admin',
      'access_admin',
      'plant_admin',
    ];

    if (id === req.user?.id && status === 'inactive') {
      res.status(400).json({ ok: false, error: 'Cannot disable your own active administrator account.' });
      return;
    }

    const before = store.users.find((u) => u.id === id);
    try {
      const safeAvatar =
        avatar_photo !== undefined ? validateSafeImageDataUrl(avatar_photo) : undefined;
      const permPatch =
        permissions === null
          ? null
          : permissions !== undefined
          ? sanitizePermissionPatch(permissions)
          : undefined;
      const user = store.updateUser(
        id,
        {
          full_name: full_name !== undefined ? String(full_name) : undefined,
          username: username !== undefined ? String(username) : undefined,
          email: email !== undefined ? (email ? String(email) : null) : undefined,
          phone: phone !== undefined ? (phone ? String(phone) : null) : undefined,
          status: validStatus.includes(status) ? status : undefined,
          role: validRoles.includes(role) ? role : undefined,
          admin_kind: validAdminKinds.includes(admin_kind) ? admin_kind : undefined,
          permissions: permPatch,
          password: password ? String(password) : undefined,
          avatar_photo: safeAvatar,
        },
        req.user
      );
      if (!user) {
        res.status(404).json({ ok: false, error: 'User not found.' });
        return;
      }
      const notes: string[] = [];
      if (before && before.role !== user.role) notes.push(`role ${before.role} -> ${user.role}`);
      if (before && (before.admin_kind || null) !== (user.admin_kind || null)) {
        notes.push(`admin_kind ${before.admin_kind || 'none'} -> ${user.admin_kind || 'none'}`);
      }
      if (before && before.status !== user.status) notes.push(`status ${before.status} -> ${user.status}`);
      if (permPatch !== undefined) notes.push('permissions_updated');
      if (password && String(password).trim()) notes.push('password_reset');
      store.logAdminAudit(
        req.user,
        'update_user',
        'user',
        user.id,
        `Updated @${user.username}${notes.length ? ` (${notes.join(', ')})` : ''}`
      );
      res.json({ ok: true, user });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update user.',
      });
    }
  });

  app.patch('/api/users/:id/permissions', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    if (!req.user || !hasUserPermission(req.user, 'can_manage_devices_users')) {
      res.status(403).json({ ok: false, error: 'User & Device management permission is required.' });
      return;
    }
    const id = Number(req.params.id);
    const { permissions } = req.body || {};
    const permPatch = permissions === null ? null : sanitizePermissionPatch(permissions);
    if (permissions !== null && !permPatch) {
      res.status(422).json({ ok: false, error: 'Provide a valid permissions object or null to reset.' });
      return;
    }
    try {
      const user = store.updateUserPermissions(id, permPatch, req.user);
      if (!user) {
        res.status(404).json({ ok: false, error: 'User not found.' });
        return;
      }
      res.json({ ok: true, user });
    } catch (err: unknown) {
      res.status(403).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update permissions.',
      });
    }
  });

  app.post('/api/users/:id/revoke-sessions', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    if (!req.user || !hasUserPermission(req.user, 'can_manage_devices_users')) {
      res.status(403).json({ ok: false, error: 'User & Device management permission is required.' });
      return;
    }
    try {
      const revoked = store.revokeUserSessions(Number(req.params.id), req.user);
      res.json({ ok: true, revoked_sessions: revoked });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to revoke user sessions.',
      });
    }
  });

  app.delete('/api/users/:id', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    if (!req.user || !hasUserPermission(req.user, 'can_manage_devices_users')) {
      res.status(403).json({ ok: false, error: 'User & Device management permission is required.' });
      return;
    }
    const id = Number(req.params.id);
    if (id === req.user?.id) {
      res.status(400).json({ ok: false, error: 'Cannot delete your own active administrator account.' });
      return;
    }
    const target = store.users.find((u) => u.id === id);
    try {
      if (!store.deleteUser(id, req.user)) {
        res.status(404).json({ ok: false, error: 'User not found.' });
        return;
      }
      store.logAdminAudit(
        req.user,
        'delete_user',
        'user',
        id,
        `Deleted account @${target?.username || id} (${target?.role || 'unknown'})`
      );
      res.json({ ok: true });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to delete user.',
      });
    }
  });

  app.get('/api/phone-management', requireAuth(['site_admin']), (_req, res) => {
    res.json({
      ok: true,
      phoneCodes: store.phoneCodes,
      applications: store.phoneApplications.map((a) => ({
        id: a.id,
        phone_code_id: a.phone_code_id,
        display_name: a.display_name,
        truck_plate: a.truck_plate,
        unit_label: a.unit_label,
        device_label: a.device_label,
        phone_role: a.phone_role,
        assigned_user_id: a.assigned_user_id ?? null,
        assigned_user_name: a.assigned_user_name ?? null,
        status: a.status,
        requested_at: a.requested_at,
        reviewed_at: a.reviewed_at,
        review_note: a.review_note,
        device_id: a.device_id,
      })),
      devices: store.devices.map((d) => ({
        ...d,
        zero_login_token: store.getDeviceTokenRaw(d.id),
      })),
    });
  });

  app.post('/api/phone-codes', requireAuth(['site_admin']), (req, res) => {
    const { display_name, truck_plate, unit_label, phone_role, assigned_user_id } = req.body || {};
    const validRoles: UserRole[] = [
      'site_admin',
      'manager_viewer',
      'staff_encoder',
      'driver_agent',
    ];
    const role: UserRole = validRoles.includes(phone_role) ? phone_role : 'driver_agent';
    if (!display_name || !String(display_name).trim()) {
      res.status(422).json({ ok: false, error: 'Display label is required.' });
      return;
    }
    try {
      const phoneCode = store.createPhoneCode({
        display_name: String(display_name),
        truck_plate: truck_plate ? String(truck_plate) : null,
        unit_label: unit_label ? String(unit_label) : null,
        phone_role: role,
        assigned_user_id: assigned_user_id ? Number(assigned_user_id) : null,
      });
      res.status(201).json({ ok: true, phoneCode });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid activation code configuration.',
      });
    }
  });

  app.patch('/api/phone-codes/:id', requireAuth(['site_admin']), (req, res) => {
    const { display_name, truck_plate, unit_label, phone_role, assigned_user_id, status } = req.body || {};
    const validRoles: UserRole[] = [
      'site_admin',
      'manager_viewer',
      'staff_encoder',
      'driver_agent',
    ];
    try {
      const updated = store.updatePhoneCode(Number(req.params.id), {
        display_name: display_name !== undefined ? String(display_name) : undefined,
        truck_plate:
          truck_plate !== undefined ? (truck_plate ? String(truck_plate) : null) : undefined,
        unit_label:
          unit_label !== undefined ? (unit_label ? String(unit_label) : null) : undefined,
        phone_role: validRoles.includes(phone_role) ? phone_role : undefined,
        assigned_user_id:
          assigned_user_id !== undefined
            ? assigned_user_id
              ? Number(assigned_user_id)
              : null
            : undefined,
        status: status === 'active' || status === 'revoked' ? status : undefined,
      });
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Activation code not found.' });
        return;
      }
      res.json({ ok: true, phoneCode: updated });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update activation code.',
      });
    }
  });

  app.delete('/api/phone-codes/:id', requireAuth(['site_admin']), (req, res) => {
    if (!store.deletePhoneCode(Number(req.params.id))) {
      res.status(404).json({ ok: false, error: 'Activation code not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/phone-applications/:id/review', requireAuth(['site_admin']), (req, res) => {
    const validRoles: UserRole[] = [
      'site_admin',
      'manager_viewer',
      'staff_encoder',
      'driver_agent',
    ];
    const { decision, review_note, assigned_user_id, truck_plate, phone_role } = req.body || {};
    try {
      const application = store.reviewPhoneApplication(
        Number(req.params.id),
        decision === 'approve',
        review_note ? String(review_note) : null,
        {
          assigned_user_id:
            assigned_user_id !== undefined
              ? assigned_user_id
                ? Number(assigned_user_id)
                : null
              : undefined,
          truck_plate:
            truck_plate !== undefined ? (truck_plate ? String(truck_plate) : null) : undefined,
          phone_role: validRoles.includes(phone_role) ? phone_role : undefined,
        }
      );
      if (!application) {
        res.status(404).json({ ok: false, error: 'Application not found.' });
        return;
      }
      res.json({ ok: true, application });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to review phone enrollment.',
      });
    }
  });

  app.delete('/api/phone-applications/:id', requireAuth(['site_admin']), (req, res) => {
    if (!store.deletePhoneApplication(Number(req.params.id))) {
      res.status(404).json({ ok: false, error: 'Application not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/devices/self-register', requireAuth(), (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const { device_label, platform, truck_plate, enable_tracking } = req.body || {};
    try {
      const result = store.selfRegisterMobilePhone(req.user, {
        device_label: device_label ? String(device_label) : undefined,
        platform: platform ? String(platform) : 'android',
        truck_plate:
          truck_plate !== undefined ? (truck_plate ? String(truck_plate) : null) : undefined,
        enable_tracking: enable_tracking !== undefined ? Boolean(enable_tracking) : true,
      });
      res.status(result.created ? 201 : 200).json({ ok: true, ...result });
    } catch (err: unknown) {
      res.status(403).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to register phone for tracking.',
      });
    }
  });

  app.post('/api/devices', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    const { user_id, role, device_label, platform, truck_plate, unit_label } = req.body || {};
    const validRoles: UserRole[] = [
      'site_admin',
      'manager_viewer',
      'staff_encoder',
      'driver_agent',
    ];
    if (!user_id || !device_label || !String(device_label).trim()) {
      res.status(422).json({ ok: false, error: 'Assigned account and device label are required.' });
      return;
    }
    try {
      const device = store.createDevice({
        user_id: Number(user_id),
        role: validRoles.includes(role) ? role : undefined,
        device_label: String(device_label),
        platform: platform ? String(platform) : 'android',
        truck_plate: truck_plate ? String(truck_plate) : null,
        unit_label: unit_label ? String(unit_label) : null,
      });
      store.logAdminAudit(
        req.user,
        'pair_device',
        'device',
        device.id,
        `Paired "${device.device_label}" (${device.role}${device.truck_plate ? ` · ${device.truck_plate}` : ''}) to ${device.user_name}`
      );
      res.status(201).json({ ok: true, device });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to pair phone.',
      });
    }
  });

  app.post('/api/devices/:id/revoke', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    const dev = store.toggleDeviceStatus(Number(req.params.id));
    if (!dev) {
      res.status(404).json({ ok: false, error: 'Device not found.' });
      return;
    }
    store.logAdminAudit(
      req.user,
      dev.status === 'active' ? 'restore_device' : 'revoke_device',
      'device',
      dev.id,
      `${dev.status === 'active' ? 'Restored' : 'Revoked'} device "${dev.device_label}" (${dev.truck_plate || dev.user_name})`
    );
    res.json({ ok: true, device: dev });
  });

  app.post('/api/devices/:id/rotate-token', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Unauthorized.' });
      return;
    }
    const rotated = store.rotateDeviceToken(Number(req.params.id), req.user);
    if (!rotated) {
      res.status(404).json({ ok: false, error: 'Device not found.' });
      return;
    }
    res.json({ ok: true, ...rotated });
  });

  app.patch('/api/devices/:id', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    const { device_label, user_id, user_name, truck_plate, unit_label, role, status } = req.body || {};
    const validRoles: UserRole[] = [
      'site_admin',
      'manager_viewer',
      'staff_encoder',
      'driver_agent',
    ];
    try {
      const dev = store.updateDevice(Number(req.params.id), {
        device_label: device_label !== undefined ? String(device_label) : undefined,
        user_id: user_id !== undefined && user_id !== null && user_id !== '' ? Number(user_id) : undefined,
        user_name: user_name !== undefined ? String(user_name) : undefined,
        truck_plate:
          truck_plate !== undefined ? (truck_plate ? String(truck_plate) : null) : undefined,
        unit_label:
          unit_label !== undefined ? (unit_label ? String(unit_label) : null) : undefined,
        role: validRoles.includes(role) ? role : undefined,
        status: status === 'active' || status === 'revoked' ? status : undefined,
      });
      if (!dev) {
        res.status(404).json({ ok: false, error: 'Device not found.' });
        return;
      }
      store.logAdminAudit(
        req.user,
        'update_device',
        'device',
        dev.id,
        `Updated device "${dev.device_label}" -> ${dev.role}${dev.truck_plate ? ` · ${dev.truck_plate}` : ''} (${dev.user_name})`
      );
      res.json({ ok: true, device: dev });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update paired phone.',
      });
    }
  });

  app.delete('/api/devices/:id', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const existing = store.devices.find((d) => d.id === id);
    if (!store.deleteDevice(id)) {
      res.status(404).json({ ok: false, error: 'Device not found.' });
      return;
    }
    store.logAdminAudit(
      req.user,
      'delete_device',
      'device',
      id,
      `Deleted device "${existing?.device_label || id}"`
    );
    res.json({ ok: true });
  });

  const requireDirectoryAccess = (req: AuthedRequest, res: Response, next: NextFunction) => {
    requireAuth(['site_admin', 'staff_encoder'])(req, res, () => {
      if (
        !req.user ||
        (req.user.role !== 'site_admin' && !hasUserPermission(req.user, 'can_edit_directory_fleet'))
      ) {
        res.status(403).json({
          ok: false,
          error: 'Directory & Fleet permission is required to view or edit phone credentials.',
        });
        return;
      }
      next();
    });
  };

  app.get('/api/phone-directory', requireDirectoryAccess, (_req: AuthedRequest, res) => {
    res.json(store.getPhoneDirectory());
  });

  app.post('/api/phone-directory', requireDirectoryAccess, (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const {
      device_id,
      phone_label,
      handler_name,
      phone_number,
      gmail_address,
      app_login_username,
      app_password,
      truck_plate,
      notes,
      custom_fields,
    } = req.body || {};
    if (!phone_label || !String(phone_label).trim() || !handler_name || !String(handler_name).trim()) {
      res.status(422).json({ ok: false, error: 'Phone name/label and handler name are required.' });
      return;
    }
    try {
      const entry = store.createPhoneDirectoryEntry(req.user, {
        device_id: device_id ? Number(device_id) : null,
        phone_label: String(phone_label),
        handler_name: String(handler_name),
        phone_number: phone_number ? String(phone_number) : '',
        gmail_address: gmail_address ? String(gmail_address) : '',
        app_login_username: app_login_username ? String(app_login_username) : '',
        app_password: app_password ? String(app_password) : '',
        truck_plate: truck_plate ? String(truck_plate) : null,
        notes: notes ? String(notes) : '',
        custom_fields: custom_fields && typeof custom_fields === 'object' ? custom_fields : undefined,
      });
      res.status(201).json({ ok: true, entry });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to save phone directory entry.',
      });
    }
  });

  app.patch('/api/phone-directory/:id', requireDirectoryAccess, (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(422).json({ ok: false, error: 'Invalid record ID.' });
      return;
    }
    const {
      device_id,
      phone_label,
      handler_name,
      phone_number,
      gmail_address,
      app_login_username,
      app_password,
      truck_plate,
      notes,
      custom_fields,
    } = req.body || {};
    try {
      const entry = store.updatePhoneDirectoryEntry(req.user, id, {
        device_id:
          device_id !== undefined ? (device_id ? Number(device_id) : null) : undefined,
        phone_label: phone_label !== undefined ? String(phone_label) : undefined,
        handler_name: handler_name !== undefined ? String(handler_name) : undefined,
        phone_number: phone_number !== undefined ? String(phone_number) : undefined,
        gmail_address: gmail_address !== undefined ? String(gmail_address) : undefined,
        app_login_username:
          app_login_username !== undefined ? String(app_login_username) : undefined,
        app_password: app_password !== undefined ? String(app_password) : undefined,
        truck_plate:
          truck_plate !== undefined ? (truck_plate ? String(truck_plate) : null) : undefined,
        notes: notes !== undefined ? String(notes) : undefined,
        custom_fields:
          custom_fields !== undefined && custom_fields && typeof custom_fields === 'object'
            ? custom_fields
            : undefined,
      });
      if (!entry) {
        res.status(404).json({ ok: false, error: 'Phone directory entry not found.' });
        return;
      }
      res.json({ ok: true, entry });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update phone directory entry.',
      });
    }
  });

  app.delete('/api/phone-directory/:id', requireDirectoryAccess, (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const id = Number(req.params.id);
    if (!store.deletePhoneDirectoryEntry(req.user, id)) {
      res.status(404).json({ ok: false, error: 'Phone directory entry not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.put('/api/phone-directory/columns', requireDirectoryAccess, (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const { columns } = req.body || {};
    if (!Array.isArray(columns)) {
      res.status(422).json({ ok: false, error: 'Columns must be a list.' });
      return;
    }
    const updated = store.savePhoneDirectoryColumns(req.user, columns);
    res.json({ ok: true, custom_columns: updated });
  });

  const requirePairingAccess = (req: AuthedRequest, res: Response, next: NextFunction) => {
    requireAuth(['site_admin', 'staff_encoder'])(req, res, () => {
      if (
        !req.user ||
        (req.user.role !== 'site_admin' &&
          !hasUserPermission(req.user, 'can_edit_directory_fleet') &&
          !hasUserPermission(req.user, 'can_manage_dispatch'))
      ) {
        res.status(403).json({
          ok: false,
          error: 'Admin, Dispatch, or Directory permission is required to manage daily phone pairings.',
        });
        return;
      }
      next();
    });
  };

  app.get('/api/daily-pairings', requirePairingAccess, (req: AuthedRequest, res) => {
    const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
    res.json(store.getDailyPhonePairings(dateParam, true));
  });

  app.post('/api/daily-pairings', requirePairingAccess, (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const {
      assignment_date,
      device_id,
      new_phone_label,
      crew_user_id,
      crew_personnel_id,
      crew_name,
      crew_role,
      truck_plate,
      notes,
    } = req.body || {};
    const validRoles: UserRole[] = [
      'site_admin',
      'manager_viewer',
      'staff_encoder',
      'driver_agent',
    ];
    try {
      const saved = store.upsertDailyPhonePairing(req.user, {
        assignment_date: assignment_date ? String(assignment_date) : undefined,
        device_id: device_id ? Number(device_id) : null,
        new_phone_label: new_phone_label ? String(new_phone_label) : undefined,
        crew_user_id: crew_user_id ? Number(crew_user_id) : null,
        crew_personnel_id: crew_personnel_id ? Number(crew_personnel_id) : null,
        crew_name: crew_name ? String(crew_name) : undefined,
        crew_role: validRoles.includes(crew_role) ? crew_role : undefined,
        truck_plate:
          truck_plate !== undefined ? (truck_plate ? String(truck_plate) : null) : undefined,
        notes: notes ? String(notes) : undefined,
      });
      res.status(201).json({ ok: true, ...saved });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to save daily phone pairing.',
      });
    }
  });

  app.delete('/api/daily-pairings/:id', requirePairingAccess, (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const id = Number(req.params.id);
    if (!store.deleteDailyPhonePairing(req.user, id)) {
      res.status(404).json({ ok: false, error: 'Daily pairing record not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // Admin Command Center: Overview, Audit Logs, Sessions, Broadcast, Maintenance, Export
  app.get('/api/admin/overview', requireAuth(['site_admin']), (_req, res) => {
    res.json({ ok: true, overview: store.getAdminOverview() });
  });

  app.get('/api/admin/audit-logs', requireAuth(['site_admin']), (req, res) => {
    const logs = store.getAdminAuditLogs({
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      targetType: typeof req.query.target_type === 'string' ? req.query.target_type : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 150,
    });
    res.json({ ok: true, logs });
  });

  app.post('/api/admin/revoke-non-admin-sessions', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Unauthorized.' });
      return;
    }
    try {
      const revoked = store.revokeUserSessions('all_non_admin', req.user);
      res.json({ ok: true, revoked_sessions: revoked });
    } catch (err: unknown) {
      res.status(403).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Forbidden.',
      });
    }
  });

  app.post('/api/admin/broadcast', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Unauthorized.' });
      return;
    }
    const { body, target_group } = req.body || {};
    const group =
      target_group === 'drivers_only' || target_group === 'staff_only'
        ? target_group
        : 'all_active';
    try {
      const result = store.broadcastDispatchMessage(req.user, String(body || ''), group);
      res.json({ ok: true, sent_count: result.sent_count });
    } catch (err: unknown) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to send broadcast.',
      });
    }
  });

  app.post('/api/admin/maintenance/purge-gps', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Unauthorized.' });
      return;
    }
    const days = Number(req.body?.older_than_days ?? 60);
    try {
      const result = store.purgeOldLocationPoints(Number.isFinite(days) ? days : 60, req.user);
      res.json({ ok: true, ...result });
    } catch (err: unknown) {
      res.status(403).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to purge GPS records.',
      });
    }
  });

  app.post('/api/admin/maintenance/resolve-alerts', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Unauthorized.' });
      return;
    }
    const days = Number(req.body?.older_than_days ?? 0);
    const resolvedCount = store.resolveStaleAlerts(Number.isFinite(days) ? days : 0, req.user);
    res.json({ ok: true, resolved_count: resolvedCount });
  });

  app.get('/api/admin/export-snapshot', requireAuth(['site_admin']), (req: AuthedRequest, res) => {
    if (!req.user || !hasUserPermission(req.user, 'can_run_maintenance')) {
      res.status(403).json({ ok: false, error: 'Maintenance or Super Admin permission is required.' });
      return;
    }
    const snapshot = store.exportAdminSnapshot(req.user);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="mgtrack-admin-snapshot.json"');
    res.send(JSON.stringify(snapshot, null, 2));
  });

  // Customer Suggestions
  app.get('/api/customer-suggestions', requireAuth(), (_req, res) => {
    res.json({ ok: true, suggestions: store.suggestions });
  });

  app.post('/api/customer-suggestions', requireAuth(['site_admin', 'staff_encoder', 'driver_agent']), (req: AuthedRequest, res) => {
    const { possible_name, notes, latitude, longitude, accuracy_m, device_id } = req.body || {};
    const lat = Number(latitude);
    const lon = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      res.status(422).json({ ok: false, error: 'Valid coordinates are required.' });
      return;
    }
    const dev =
      store.devices.find((d) => d.id === Number(device_id)) ||
      store.devices.find((d) => d.user_id === req.user?.id) ||
      store.devices.find((d) => d.role === 'driver_agent');
    const suggestion = store.createSuggestion({
      device_id: dev?.id || 1,
      device_label: dev?.device_label || 'Web Field Tracker',
      user_id: req.user?.id || 1,
      submitted_by: req.user?.full_name || 'Field Driver',
      possible_name: possible_name ? String(possible_name) : null,
      notes: notes ? String(notes) : null,
      latitude: lat,
      longitude: lon,
      accuracy_m: accuracy_m != null ? Number(accuracy_m) : null,
    });
    res.status(201).json({ ok: true, suggestion });
  });

  app.patch(
    '/api/customer-suggestions/:id',
    requireAuth(['site_admin', 'staff_encoder']),
    (req, res) => {
      const { possible_name, notes, latitude, longitude, status } = req.body || {};
      const validStatuses = ['pending', 'reviewing', 'approved', 'rejected'] as const;
      const updated = store.updateSuggestion(Number(req.params.id), {
        possible_name: possible_name !== undefined ? String(possible_name) : undefined,
        notes: notes !== undefined ? (notes ? String(notes) : null) : undefined,
        latitude: latitude !== undefined ? Number(latitude) : undefined,
        longitude: longitude !== undefined ? Number(longitude) : undefined,
        status: validStatuses.includes(status) ? status : undefined,
      });
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Suggestion not found.' });
        return;
      }
      res.json({ ok: true, suggestion: updated });
    }
  );

  app.post(
    '/api/customer-suggestions/:id/review',
    requireAuth(['site_admin', 'staff_encoder']),
    (req, res) => {
      const result = store.reviewSuggestion(
        Number(req.params.id),
        req.body?.decision === 'approve',
        {
          name: req.body?.name ? String(req.body.name) : undefined,
          municipality: req.body?.municipality ? String(req.body.municipality) : undefined,
          address: req.body?.address ? String(req.body.address) : undefined,
          radius_m: req.body?.radius_m ? Number(req.body.radius_m) : undefined,
        }
      );
      if (!result) {
        res.status(404).json({ ok: false, error: 'Suggestion not found.' });
        return;
      }
      res.json({ ok: true, ...result });
    }
  );

  app.delete(
    '/api/customer-suggestions/:id',
    requireAuth(['site_admin', 'staff_encoder']),
    (req, res) => {
      if (!store.deleteSuggestion(Number(req.params.id))) {
        res.status(404).json({ ok: false, error: 'Suggestion not found.' });
        return;
      }
      res.json({ ok: true });
    }
  );

  // =========================================================================
  // MGTrack Android Mobile API v1 Compatibility (/api/v1/* and .php)
  // =========================================================================
  const v1Router = express.Router();

  v1Router.get(['/health', '/health.php'], (_req, res) => {
    res.json({
      ok: true,
      service: 'MGTrack API',
      version: '0.0080-sqlite',
      database: 'sqlite',
      server_time: nowManilaTimestamp(),
    });
  });

  v1Router.post(['/phone-enrollment', '/phone-enrollment.php'], (req, res) => {
    const {
      activation_code,
      device_label,
      requester_name,
      truck_plate,
      phone_role,
      action,
      poll_key,
    } = req.body || {};

    if (action === 'poll' && poll_key) {
      const polled = store.pollPhoneEnrollment(String(poll_key));
      if (!polled) {
        res.status(404).json({ ok: false, error: 'Pending enrollment not found.' });
        return;
      }
      res.json({ ok: true, ...polled });
      return;
    }

    const validRoles: UserRole[] = [
      'site_admin',
      'manager_viewer',
      'staff_encoder',
      'driver_agent',
    ];
    const submitted = store.submitPhoneEnrollment(
      String(activation_code || ''),
      String(device_label || 'Mobile Tracker Phone'),
      {
        requester_name: requester_name ? String(requester_name) : null,
        truck_plate: truck_plate ? String(truck_plate) : null,
        phone_role: validRoles.includes(phone_role) ? phone_role : 'driver_agent',
      }
    );
    if (!submitted) {
      res.status(404).json({ ok: false, error: 'Invalid or revoked activation code.' });
      return;
    }

    res.status(201).json({
      ok: true,
      status: 'pending',
      application_id: submitted.application_id,
      poll_key: submitted.poll_key,
      message: 'Phone registration submitted. Awaiting site administrator approval.',
    });
  });

  v1Router.get(['/latest-locations', '/latest-locations.php'], (req, res) => {
    const dev = requireDeviceAuth(req, res);
    if (!dev) return;
    const date = String(req.query.date || todayManilaDate());
    const viewer: User = {
      id: dev.user_id,
      full_name: dev.user_name,
      username: 'device',
      email: null,
      phone: null,
      role: dev.role,
      status: 'active',
      created_at: '',
      last_login_at: null,
    };
    res.json({
      ok: true,
      role: dev.role,
      selected_date: date,
      tracks: store.getTracksForDate(date, viewer),
      geofences: store.geofences.filter((g) => g.is_active === 1),
    });
  });

  v1Router.post(['/mobile-location', '/mobile-location.php'], (req, res) => {
    const dev = requireDeviceAuth(req, res);
    if (!dev) return;
    if (dev.role !== 'driver_agent' && !dev.is_sharing_live) {
      res.status(403).json({
        ok: false,
        error: 'Tracking requires a registered phone with location sharing enabled.',
      });
      return;
    }
    const {
      latitude,
      longitude,
      accuracy_m,
      speed_mps,
      heading_deg,
      recorded_at,
      client_id,
      is_mock,
      client_timestamp_ms,
      offline_queued,
      battery_pct,
    } = req.body || {};
    const lat = Number(latitude);
    const lon = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      res.status(422).json({ ok: false, error: 'Invalid coordinates.' });
      return;
    }
    const result = store.recordGpsPoint(dev, {
      latitude: lat,
      longitude: lon,
      accuracy_m: accuracy_m != null ? Number(accuracy_m) : null,
      speed_mps: speed_mps != null ? Number(speed_mps) : null,
      heading_deg: heading_deg != null ? Number(heading_deg) : null,
      recorded_at: recorded_at ? String(recorded_at) : undefined,
      client_id: client_id ? String(client_id) : undefined,
      source: 'android',
      requireTwoFixes: true,
      is_mock: Boolean(is_mock),
      client_timestamp_ms:
        client_timestamp_ms != null ? Number(client_timestamp_ms) : undefined,
      offline_queued: Boolean(offline_queued),
      battery_pct: battery_pct != null ? Number(battery_pct) : null,
    });
    res.json({
      ok: true,
      duplicate: result.duplicate,
      point_id: result.point?.id,
      integrity_flags: result.integrityFlags || [],
    });
  });

  v1Router.post(['/mobile-locations', '/mobile-locations.php'], (req, res) => {
    const dev = requireDeviceAuth(req, res);
    if (!dev) return;
    if (dev.role !== 'driver_agent' && !dev.is_sharing_live) {
      res.status(403).json({
        ok: false,
        error: 'Tracking requires a registered phone with location sharing enabled.',
      });
      return;
    }
    const points = Array.isArray(req.body?.points) ? req.body.points : [];
    const sorted = [...points.slice(0, 500)].sort((a, b) => {
      const ta = a?.recorded_at ? String(a.recorded_at) : '';
      const tb = b?.recorded_at ? String(b.recorded_at) : '';
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });
    let accepted = 0;
    let duplicates = 0;
    const touchedDates = new Set<string>();
    for (const pt of sorted) {
      const lat = Number(pt?.latitude);
      const lon = Number(pt?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      if (pt?.recorded_at) touchedDates.add(String(pt.recorded_at).slice(0, 10));
      const r = store.recordGpsPoint(dev, {
        latitude: lat,
        longitude: lon,
        accuracy_m: pt.accuracy_m != null ? Number(pt.accuracy_m) : null,
        speed_mps: pt.speed_mps != null ? Number(pt.speed_mps) : null,
        heading_deg: pt.heading_deg != null ? Number(pt.heading_deg) : null,
        recorded_at: pt.recorded_at ? String(pt.recorded_at) : undefined,
        client_id: pt.client_id ? String(pt.client_id) : undefined,
        source: 'android',
        requireTwoFixes: false,
        is_mock: Boolean(pt.is_mock),
        client_timestamp_ms:
          pt.client_timestamp_ms != null ? Number(pt.client_timestamp_ms) : undefined,
        offline_queued: pt.offline_queued !== undefined ? Boolean(pt.offline_queued) : true,
        battery_pct: pt.battery_pct != null ? Number(pt.battery_pct) : null,
        skipBroadcast: true,
      });
      if (r.duplicate) duplicates++;
      else accepted++;
    }
    if (accepted > 0) {
      const latestDate = Array.from(touchedDates).sort().slice(-1)[0] || todayManilaDate();
      store.broadcastTrackSnapshot(dev, latestDate);
    }
    res.json({ ok: true, accepted, duplicates, server_time: nowManilaTimestamp() });
  });

  v1Router.post(['/mobile-event', '/mobile-event.php'], (req, res) => {
    const dev = requireDeviceAuth(req, res);
    if (!dev) return;
    if (dev.role !== 'driver_agent' || !dev.truck_plate) {
      res.status(403).json({
        ok: false,
        error: 'TrackerPhones and Viewers are not connected to trucks.',
      });
      return;
    }
    const { event_type, note, client_event_id } = req.body || {};
    if (client_event_id) {
      const key = `${dev.id}:${client_event_id}`;
      if (store.mobileEventReceipts.has(key)) {
        res.json({ ok: true, duplicate: true, message: 'Event already recorded.' });
        return;
      }
      store.mobileEventReceipts.add(key);
    }
    const today = todayManilaDate();
    const plate = dev.truck_plate;
    const run = store.runs.find(
      (r) => r.run_date === today && r.truck_plate === plate && r.status !== 'cancelled'
    );
    if (!run) {
      res.status(409).json({ ok: false, error: 'No matching truck run exists for today.' });
      return;
    }
    const evType: TruckRunEvent['event_type'] =
      event_type === 'DEPARTED_FROM_PLANT'
        ? 'departure'
        : event_type === 'RETURNED_TO_PLANT'
        ? 'return'
        : event_type === 'DELIVERY_COMPLETED'
        ? 'delivery_completed'
        : event_type === 'ARRIVED_AT_CUSTOMER'
        ? 'arrival'
        : 'stop';
    const ev = store.addRunEvent(run, {
      event_type: evType,
      place_name:
        event_type === 'DEPARTED_FROM_PLANT' || event_type === 'RETURNED_TO_PLANT'
          ? 'MULTIGAS PLANT - ALICIA'
          : dev.active_geofence_label || 'Customer Stop',
      details: note ? String(note) : null,
      source: 'mobile',
    });
    res.json({ ok: true, event_id: ev.id, run_id: run.id });
  });

  v1Router.get(['/mobile-operations', '/mobile-operations.php'], (req, res) => {
    const dev = requireDeviceAuth(req, res);
    if (!dev) return;
    const today = todayManilaDate();
    const hasTruck = dev.role === 'driver_agent' && Boolean(dev.truck_plate);
    res.json({
      ok: true,
      today,
      device: dev,
      geofences: store.geofences.filter((g) => g.is_active === 1),
      runs: hasTruck
        ? store.runs.filter((r) => r.run_date === today && r.truck_plate === dev.truck_plate)
        : [],
      deliveries: hasTruck
        ? store.deliveries.filter((d) => d.delivery_date === today && d.truck_plate === dev.truck_plate)
        : [],
    });
  });

  v1Router.get(['/mobile-deliveries', '/mobile-deliveries.php'], (req, res) => {
    const dev = requireDeviceAuth(req, res);
    if (!dev) return;
    const today = todayManilaDate();
    const hasTruck = dev.role === 'driver_agent' && Boolean(dev.truck_plate);
    res.json({
      ok: true,
      deliveries: hasTruck
        ? store.deliveries.filter((d) => d.delivery_date === today && d.truck_plate === dev.truck_plate)
        : [],
    });
  });

  v1Router.post(['/customer-suggestions', '/customer-suggestions.php'], (req, res) => {
    const dev = requireDeviceAuth(req, res);
    if (!dev) return;
    if (dev.role === 'manager_viewer') {
      res.status(403).json({
        ok: false,
        error: 'Viewer phones are read-only and cannot submit field customer pins.',
      });
      return;
    }
    const { possible_name, notes, latitude, longitude, accuracy_m } = req.body || {};
    const lat = Number(latitude);
    const lon = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      res.status(422).json({ ok: false, error: 'Valid coordinates required.' });
      return;
    }
    const suggestion = store.createSuggestion({
      device_id: dev.id,
      device_label: dev.device_label,
      user_id: dev.user_id,
      submitted_by: dev.user_name,
      possible_name: possible_name ? String(possible_name) : null,
      notes: notes ? String(notes) : null,
      latitude: lat,
      longitude: lon,
      accuracy_m: accuracy_m != null ? Number(accuracy_m) : null,
    });
    res.status(201).json({ ok: true, suggestion });
  });

  v1Router.get(['/mobile-offline-pack', '/mobile-offline-pack.php'], async (req, res) => {
    const dev = requireDeviceAuth(req, res);
    if (!dev) return;
    if (dev.role !== 'driver_agent' || !dev.truck_plate) {
      res.status(403).json({
        ok: false,
        error: 'TrackerPhones and Viewers are not connected to trucks.',
      });
      return;
    }
    const date = String(req.query.date || todayManilaDate());
    const pack = await store.buildOfflineRoutePack(dev, date);
    res.json({ ok: true, pack });
  });

  v1Router.get(['/mobile-messages', '/mobile-messages.php'], (req, res) => {
    const dev = requireDeviceAuth(req, res);
    if (!dev) return;
    const messages = store.listMessages(dev.id);
    res.json({
      ok: true,
      messages,
      management_phone: store.getSecuritySettings().management_phone,
    });
  });

  v1Router.post(['/mobile-messages', '/mobile-messages.php'], (req, res) => {
    const dev = requireDeviceAuth(req, res);
    if (!dev) return;
    const { body, category, latitude, longitude } = req.body || {};
    const cleanBody = String(body || '').trim();
    if (!cleanBody) {
      res.status(422).json({ ok: false, error: 'Message body is required.' });
      return;
    }
    const sender = store.users.find((u) => u.id === dev.user_id) || {
      id: dev.user_id,
      full_name: dev.user_name,
      username: 'device',
      email: null,
      phone: null,
      role: dev.role,
      status: 'active' as const,
      created_at: '',
      last_login_at: null,
    };
    const msg = store.createDispatchMessage({
      device: dev,
      sender,
      category: category || 'general',
      body: cleanBody,
      latitude: latitude != null ? Number(latitude) : null,
      longitude: longitude != null ? Number(longitude) : null,
    });
    res.status(201).json({ ok: true, message: msg });
  });

  v1Router.post(['/mobile-tamper', '/mobile-tamper.php'], (req, res) => {
    const dev = requireDeviceAuth(req, res);
    if (!dev) return;
    if (dev.role !== 'driver_agent' || !dev.truck_plate) {
      res.status(403).json({
        ok: false,
        error: 'TrackerPhones and Viewers are not connected to trucks.',
      });
      return;
    }
    const { kind, details, latitude, longitude } = req.body || {};
    const validKinds = ['app_closed', 'gps_disabled', 'mock_gps', 'clock_tamper', 'pin_bypass'] as const;
    type TamperKind = (typeof validKinds)[number];
    const safeKind: TamperKind = validKinds.includes(kind as TamperKind) ? (kind as TamperKind) : 'app_closed';
    const alert = store.reportTamperEvent(dev, safeKind, details ? String(details) : undefined, {
      latitude: latitude != null ? Number(latitude) : null,
      longitude: longitude != null ? Number(longitude) : null,
    });
    res.json({ ok: true, alert });
  });

  app.use('/api/v1', v1Router);

  // =========================================================================
  // Capacitor Android / iOS Native Wrapper Starter Kit & Turnkey ZIP Bundle
  // (With Native Android Boot Auto-Start, Foreground GPS Service & Multi-Week SQLite Cache)
  // =========================================================================
  const buildCapacitorFiles = (req: Request, prePairedDeviceId?: number | null) => {
    const proto = isHttpsRequest(req) ? 'https' : req.protocol || 'http';
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000');
    const apiBaseUrl = `${proto}://${host}`;
    const pairedDev =
      prePairedDeviceId != null
        ? store.devices.find((d) => d.id === prePairedDeviceId && d.status === 'active') || null
        : null;
    const rawDevToken = pairedDev ? store.getDeviceTokenRaw(pairedDev.id) : null;
    const serverUrl = rawDevToken
      ? `${apiBaseUrl}/?app=mobile&device_token=${encodeURIComponent(rawDevToken)}`
      : `${apiBaseUrl}/?app=mobile`;

    const packageJson = {
      name: 'mgtrack-native-shell',
      version: '1.1.0',
      private: true,
      scripts: {
        'cap:add:android': 'npx cap add android',
        'cap:add:ios': 'npx cap add ios',
        'cap:sync': 'npx cap sync',
        'apk:debug': 'cd android && ./gradlew assembleDebug',
        'apk:release': 'cd android && ./gradlew assembleRelease',
        'ios:open': 'npx cap open ios',
      },
      dependencies: {
        '@capacitor/core': '^6.1.0',
        '@capacitor/android': '^6.1.0',
        '@capacitor/ios': '^6.1.0',
        '@capacitor/geolocation': '^6.0.0',
      },
      devDependencies: {
        '@capacitor/cli': '^6.1.0',
      },
    };
    const capacitorConfig = {
      appId: 'com.multigas.mgtrack',
      appName: pairedDev?.truck_plate ? `MGTrack · ${pairedDev.truck_plate}` : 'MGTrack',
      webDir: 'www',
      server: {
        url: serverUrl,
        cleartext: proto === 'http',
        androidScheme: 'https',
        errorPath: 'index.html',
      },
      plugins: {
        Geolocation: {
          enableHighAccuracy: true,
        },
      },
    };
    const mgtrackNativeConfig = {
      api_base_url: apiBaseUrl,
      device_id: pairedDev?.id ?? null,
      device_token: rawDevToken || '',
      truck_plate: pairedDev?.truck_plate || '',
      device_label: pairedDev?.device_label || 'MGTrack Field Unit',
      auto_start_on_boot: true,
      wifi_only_sync: true,
      gps_interval_ms: 3000,
      gps_min_distance_m: 5,
      parked_interval_ms: 20000,
      batch_size: 250,
    };
    return { proto, host, apiBaseUrl, serverUrl, packageJson, capacitorConfig, mgtrackNativeConfig, pairedDev };
  };

  app.get('/api/mobile/native-wrapper-kit', requireAuth(), (req: AuthedRequest, res) => {
    const rawReqDevId = req.query.device_id ? Number(req.query.device_id) : null;
    const requestedDevId =
      rawReqDevId &&
      (req.user?.role === 'site_admin' ||
        store.devices.some((d) => d.id === rawReqDevId && d.user_id === req.user?.id))
        ? rawReqDevId
        : null;
    const { serverUrl, packageJson, capacitorConfig } = buildCapacitorFiles(req, requestedDevId);
    const kit = {
      appName: 'MGTrack',
      appId: 'com.multigas.mgtrack',
      generated_at: nowManilaTimestamp(),
      target_mobile_url: serverUrl,
      zip_download_url: requestedDevId
        ? `/api/mobile/native-project.zip?device_id=${requestedDevId}`
        : '/api/mobile/native-project.zip',
      note: 'Compiled .apk binaries require Android SDK / Gradle (or GitHub Actions Android runner, no local Android Studio needed). Download /api/mobile/native-project.zip for a ready-to-build Capacitor + Native Android Boot/Background-GPS/SQLite project.',
      files: {
        'package.json': packageJson,
        'capacitor.config.json': capacitorConfig,
      },
      build_steps: {
        android_apk: [
          'Download mgtrack-capacitor-app.zip and extract it',
          'Push the folder to a GitHub repository -> Actions -> "Build MGTrack Android APK" -> Run workflow -> download app-debug.apk',
          'Or run ./scripts/build-apk.sh locally with Java 17 + Android SDK installed',
        ],
        ios_ipa: [
          'Requires macOS with Xcode installed',
          'Unzip mgtrack-capacitor-app.zip and run ./scripts/build-ipa.sh',
          'In Xcode: Signing & Capabilities -> Background Modes -> Location updates, then Product -> Archive -> Distribute App (.ipa / TestFlight)',
        ],
      },
    };
    if (String(req.query.download || '') === '1') {
      res.setHeader('Content-Disposition', 'attachment; filename="mgtrack-capacitor-kit.json"');
    }
    res.json({ ok: true, ...kit });
  });

  app.get('/api/mobile/native-project.zip', requireAuth(), (req: AuthedRequest, res) => {
    const rawReqDevId = req.query.device_id ? Number(req.query.device_id) : null;
    const requestedDevId =
      rawReqDevId &&
      (req.user?.role === 'site_admin' ||
        store.devices.some((d) => d.id === rawReqDevId && d.user_id === req.user?.id))
        ? rawReqDevId
        : null;
    const { serverUrl, packageJson, capacitorConfig, mgtrackNativeConfig } = buildCapacitorFiles(
      req,
      requestedDevId
    );
    const wwwIndexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>MGTrack Driver App</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #12334b; color: #fff; display: grid; place-items: center; min-height: 100vh; text-align: center; padding: 24px; }
    .card { max-width: 380px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.16); border-radius: 16px; padding: 24px; }
    .badge { display: inline-block; background: #0f766e; color: #fff; font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 999px; margin-bottom: 12px; }
    p { font-size: 14px; line-height: 1.5; color: #dbe7ee; }
    .btn { display: inline-block; margin-top: 14px; background: #14b8a6; color: #0b2232; font-weight: 700; padding: 10px 18px; border-radius: 10px; text-decoration: none; border: none; cursor: pointer; font-size: 14px; }
    .url { margin-top: 12px; font-size: 12px; color: #94a3b8; word-break: break-all; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">Offline GPS Queue Active</div>
    <h1 style="margin:0 0 8px;">MGTrack Field Unit</h1>
    <p>No mobile internet or Plant Wi-Fi detected right now. Background GPS fixes are still being saved locally to phone SQLite storage for automatic sync later.</p>
    <a class="btn" href="${serverUrl}">Retry Server Connection</a>
    <div class="url">${serverUrl}</div>
  </div>
</body>
</html>
`;

    const offlineDbJava = `package com.multigas.mgtrack;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;

/**
 * Persistent multi-week SQLite buffer for unattended field GPS points.
 * Stores up to ~100,000 breadcrumbs safely offline on phone flash until Wi-Fi / internet upload.
 */
public class MgTrackOfflineDb extends SQLiteOpenHelper {
    private static final String DB_NAME = "mgtrack_field_gps.db";
    private static final int DB_VERSION = 2;

    public static class GpsRow {
        public long id;
        public String clientId;
        public double lat;
        public double lon;
        public double accuracyM;
        public double speedMps;
        public double headingDeg;
        public String recordedAt;
        public long timestampMs;
        public int batteryPct;
        public int isMock;
    }

    public MgTrackOfflineDb(Context ctx) {
        super(ctx, DB_NAME, null, DB_VERSION);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS gps_queue (" +
            "id INTEGER PRIMARY KEY AUTOINCREMENT, " +
            "client_id TEXT UNIQUE, " +
            "latitude REAL NOT NULL, " +
            "longitude REAL NOT NULL, " +
            "accuracy_m REAL, " +
            "speed_mps REAL, " +
            "heading_deg REAL, " +
            "recorded_at TEXT NOT NULL, " +
            "client_timestamp_ms INTEGER NOT NULL, " +
            "battery_pct INTEGER, " +
            "is_mock INTEGER DEFAULT 0, " +
            "synced INTEGER DEFAULT 0)"
        );
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_gps_synced ON gps_queue(synced, id)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) {
            try {
                db.execSQL("ALTER TABLE gps_queue ADD COLUMN is_mock INTEGER DEFAULT 0");
            } catch (Exception ignored) {
                onCreate(db);
            }
        }
    }

    public synchronized void enqueue(
        String clientId, double lat, double lon, double acc, double speed, double heading,
        String recordedAt, long tsMs, int batteryPct, boolean isMock
    ) {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        cv.put("client_id", clientId);
        cv.put("latitude", lat);
        cv.put("longitude", lon);
        cv.put("accuracy_m", acc);
        cv.put("speed_mps", speed);
        cv.put("heading_deg", heading);
        cv.put("recorded_at", recordedAt);
        cv.put("client_timestamp_ms", tsMs);
        cv.put("battery_pct", batteryPct);
        cv.put("is_mock", isMock ? 1 : 0);
        cv.put("synced", 0);
        db.insertWithOnConflict("gps_queue", null, cv, SQLiteDatabase.CONFLICT_IGNORE);
        // Retain ~30 days of high-volume fixes safely without filling phone storage
        db.execSQL("DELETE FROM gps_queue WHERE synced = 1 AND id < (SELECT COALESCE(MAX(id),0) - 5000 FROM gps_queue)");
    }

    public synchronized int countUnsynced() {
        SQLiteDatabase db = getReadableDatabase();
        Cursor c = db.rawQuery("SELECT COUNT(*) FROM gps_queue WHERE synced = 0", null);
        int count = 0;
        if (c.moveToFirst()) count = c.getInt(0);
        c.close();
        return count;
    }

    public synchronized List<GpsRow> readUnsyncedBatch(int limit) {
        List<GpsRow> list = new ArrayList<>();
        SQLiteDatabase db = getReadableDatabase();
        Cursor c = db.rawQuery(
            "SELECT id, client_id, latitude, longitude, accuracy_m, speed_mps, heading_deg, recorded_at, client_timestamp_ms, battery_pct, is_mock " +
            "FROM gps_queue WHERE synced = 0 ORDER BY id ASC LIMIT ?",
            new String[]{ String.valueOf(limit) }
        );
        while (c.moveToNext()) {
            GpsRow r = new GpsRow();
            r.id = c.getLong(0);
            r.clientId = c.getString(1);
            r.lat = c.getDouble(2);
            r.lon = c.getDouble(3);
            r.accuracyM = c.getDouble(4);
            r.speedMps = c.getDouble(5);
            r.headingDeg = c.getDouble(6);
            r.recordedAt = c.getString(7);
            r.timestampMs = c.getLong(8);
            r.batteryPct = c.getInt(9);
            r.isMock = c.getInt(10);
            list.add(r);
        }
        c.close();
        return list;
    }

    public synchronized void markSynced(List<Long> ids) {
        if (ids.isEmpty()) return;
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            for (Long id : ids) {
                db.execSQL("UPDATE gps_queue SET synced = 1 WHERE id = ?", new Object[]{ id });
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    public JSONArray rowsToJson(List<GpsRow> rows) {
        JSONArray arr = new JSONArray();
        for (GpsRow r : rows) {
            try {
                JSONObject o = new JSONObject();
                o.put("client_id", r.clientId);
                o.put("latitude", r.lat);
                o.put("longitude", r.lon);
                o.put("accuracy_m", r.accuracyM);
                o.put("speed_mps", r.speedMps);
                o.put("heading_deg", r.headingDeg);
                o.put("recorded_at", r.recordedAt);
                o.put("client_timestamp_ms", r.timestampMs);
                o.put("offline_queued", true);
                if (r.isMock == 1) o.put("is_mock", true);
                if (r.batteryPct >= 0) o.put("battery_pct", r.batteryPct);
                arr.put(o);
            } catch (Exception ignored) {}
        }
        return arr;
    }
}
`;

    const gpsServiceJava = `package com.multigas.mgtrack;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * HelloTracks-Grade Headless Background Foreground Service:
 * - Auto-starts at phone boot (without requiring driver login).
 * - Prefers satellite GPS_PROVIDER over coarse Network/Cell triangulation whenever GPS is fresh.
 * - Adaptive polling cadence: 3s / 5m when driving or turning, stepping down to 20s / 10m when parked.
 * - Built-in 2D Position+Velocity Kalman smoothing & teleport/jitter compression in SQLite.
 * - Smart Background Synchronization throttles uploads by Wi-Fi, charging, and battery level.
 */
public class MgTrackGpsService extends Service implements LocationListener {
    private static final String CHANNEL_ID = "mgtrack_shift_gps";
    private static final int NOTIF_ID = 7001;
    public static final String PREFS = "mgtrack_native_prefs";

    private MgTrackOfflineDb db;
    private LocationManager locationManager;
    private PowerManager.WakeLock wakeLock;
    private ScheduledExecutorService syncExecutor;
    private Location lastSavedLoc = null;
    private long lastSavedMs = 0L;
    private long lastGpsFixMs = 0L;
    private long currentIntervalMs = 4000L;

    // Lightweight 2D local-tangent Kalman filter state
    private boolean kalmanReady = false;
    private double kLat = 0.0;
    private double kLon = 0.0;
    private double kVn = 0.0;
    private double kVe = 0.0;
    private double kVarM2 = 64.0;
    private long kLastMs = 0L;
    private float kLastBearing = -1f;

    public static boolean hasLocationPermission(Context ctx) {
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    public static void ensureConfigLoaded(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, MODE_PRIVATE);
        if (sp.contains("api_base_url") && !sp.getString("device_token", "").isEmpty()) {
            return;
        }
        try {
            int resId = ctx.getResources().getIdentifier("mgtrack_config", "raw", ctx.getPackageName());
            if (resId == 0) return;
            InputStream is = ctx.getResources().openRawResource(resId);
            BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            br.close();
            JSONObject cfg = new JSONObject(sb.toString());
            SharedPreferences.Editor ed = sp.edit();
            if (!sp.contains("api_base_url")) ed.putString("api_base_url", cfg.optString("api_base_url", ""));
            if (sp.getString("device_token", "").isEmpty()) ed.putString("device_token", cfg.optString("device_token", ""));
            if (!sp.contains("truck_plate")) ed.putString("truck_plate", cfg.optString("truck_plate", ""));
            if (!sp.contains("wifi_only_sync")) ed.putBoolean("wifi_only_sync", cfg.optBoolean("wifi_only_sync", true));
            if (!sp.contains("auto_start_on_boot")) ed.putBoolean("auto_start_on_boot", cfg.optBoolean("auto_start_on_boot", true));
            ed.apply();
        } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        if (!hasLocationPermission(this)) {
            stopSelf();
            return;
        }
        ensureConfigLoaded(this);
        db = new MgTrackOfflineDb(this);
        createChannel();
        Notification notif = buildNotification("High-Accuracy GPS Active (Offline Safe)");
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(NOTIF_ID, notif);
            }
        } catch (SecurityException se) {
            stopSelf();
            return;
        }

        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MGTrack::BackgroundGpsWakeLock");
            wakeLock.acquire(12 * 60 * 60 * 1000L);
        }

        requestGpsCadence(4000L, 5f);
        syncExecutor = Executors.newSingleThreadScheduledExecutor();
        syncExecutor.scheduleWithFixedDelay(this::flushPendingBatches, 10, 45, TimeUnit.SECONDS);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!hasLocationPermission(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (intent != null && "FLUSH_NOW".equals(intent.getAction()) && syncExecutor != null) {
            syncExecutor.execute(this::flushPendingBatches);
        }
        requestGpsCadence(currentIntervalMs, currentIntervalMs <= 6000L ? 5f : 10f);
        return START_STICKY;
    }

    private void requestGpsCadence(long intervalMs, float minDistM) {
        locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);
        if (locationManager == null || !hasLocationPermission(this)) return;
        currentIntervalMs = intervalMs;
        try {
            locationManager.removeUpdates(this);
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, intervalMs, minDistM, this, Looper.getMainLooper());
            }
            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, Math.max(15000L, intervalMs * 2), 20f, this, Looper.getMainLooper());
            }
        } catch (SecurityException ignored) {}
    }

    private static double angleDiffDeg(double a, double b) {
        double d = Math.abs(a - b) % 360.0;
        return d > 180.0 ? 360.0 - d : d;
    }

    @Override
    public void onLocationChanged(Location loc) {
        if (loc == null || db == null) return;
        long nowMs = loc.getTime() > 0 ? loc.getTime() : System.currentTimeMillis();
        boolean isGpsProvider = LocationManager.GPS_PROVIDER.equals(loc.getProvider());

        // Prefer satellite GPS whenever a genuine GPS fix arrived within 25s
        if (isGpsProvider) {
            lastGpsFixMs = nowMs;
        } else if (lastGpsFixMs > 0 && (nowMs - lastGpsFixMs) < 25_000L) {
            return;
        }

        float acc = loc.hasAccuracy() ? Math.max(1f, loc.getAccuracy()) : 12f;
        float maxAcc = lastSavedLoc == null ? 120f : 55f;
        if (acc > maxAcc) return;

        double rawLat = loc.getLatitude();
        double rawLon = loc.getLongitude();
        double speedMps = loc.hasSpeed() ? Math.max(0.0, loc.getSpeed()) : 0.0;
        double bearingDeg = loc.hasBearing() ? loc.getBearing() : 0.0;

        // Teleport spike check (> 280m at implied > 135 km/h)
        if (lastSavedLoc != null) {
            float movedM = loc.distanceTo(lastSavedLoc);
            double dtSec = Math.max(0.5, (nowMs - lastSavedMs) / 1000.0);
            if (dtSec < 180.0 && movedM > 280f && ((movedM / dtSec) * 3.6) > 135.0) {
                return;
            }
            // Stationary compression (< 6.5m around parked anchor unless 120s heartbeat)
            if (movedM < 6.5f && speedMps < 0.6 && (nowMs - lastSavedMs) < 120_000L) {
                if (currentIntervalMs < 15000L && (nowMs - lastSavedMs) >= 45_000L) {
                    requestGpsCadence(20000L, 10f);
                }
                return;
            }
        }

        // Adapt GPS cadence dynamically to motion
        long desiredInterval = speedMps >= 2.2 ? 3000L : speedMps >= 0.6 ? 5000L : 12000L;
        if (Math.abs(desiredInterval - currentIntervalMs) >= 4000L) {
            requestGpsCadence(desiredInterval, desiredInterval <= 6000L ? 5f : 8f);
        }

        // 2D Local-Tangent Kalman Smoothing with Corner Preservation
        double outLat = rawLat;
        double outLon = rawLon;
        if (!kalmanReady || (nowMs - kLastMs) > 25_000L || (lastSavedLoc != null && loc.distanceTo(lastSavedLoc) > 180f)) {
            kalmanReady = true;
            kLat = rawLat;
            kLon = rawLon;
            kVn = 0.0;
            kVe = 0.0;
            kVarM2 = acc * acc;
            kLastMs = nowMs;
        } else {
            double kDt = Math.max(0.3, (nowMs - kLastMs) / 1000.0);
            double mLon = Math.max(10000.0, 111320.0 * Math.cos(Math.toRadians(kLat)));
            boolean isTurn = kLastBearing >= 0f && loc.hasBearing() && angleDiffDeg(kLastBearing, loc.getBearing()) >= 22.0;
            double velDecay = isTurn ? 0.30 : Math.exp(-kDt / 8.0);
            double predN = kVn * velDecay * kDt;
            double predE = kVe * velDecay * kDt;
            double measN = (rawLat - kLat) * 110574.0;
            double measE = (rawLon - kLon) * mLon;
            double qSigma = isTurn ? 5.8 : (speedMps >= 3.2 ? 3.2 : 1.7);
            double predVar = kVarM2 + qSigma * qSigma * kDt;
            double measR = acc * acc;
            double gain = predVar / (predVar + measR);
            if (isTurn && acc <= 24f) gain = Math.max(gain, 0.86);
            if (acc <= 7f) gain = Math.max(gain, 0.88);
            gain = Math.max(0.28, Math.min(1.0, gain));

            double estN = predN + gain * (measN - predN);
            double estE = predE + gain * (measE - predE);
            outLat = Math.round((kLat + estN / 110574.0) * 1e7) / 1e7;
            outLon = Math.round((kLon + estE / mLon) * 1e7) / 1e7;
            kLat = outLat;
            kLon = outLon;
            kVarM2 = Math.max(4.0, (1.0 - gain) * predVar);
            kLastMs = nowMs;

            double instVn = estN / kDt;
            double instVe = estE / kDt;
            double vAlpha = Math.min(0.85, Math.max(0.35, gain));
            kVn = kVn * velDecay * (1.0 - vAlpha) + instVn * vAlpha;
            kVe = kVe * velDecay * (1.0 - vAlpha) + instVe * vAlpha;
        }
        if (loc.hasBearing()) {
            kLastBearing = loc.getBearing();
        }

        lastSavedLoc = new Location(loc);
        lastSavedMs = nowMs;

        boolean isMock = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            isMock = loc.isMock();
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN_MR2) {
            isMock = loc.isFromMockProvider();
        }

        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US);
        fmt.setTimeZone(TimeZone.getTimeZone("Asia/Manila"));
        String recordedAt = fmt.format(new Date(nowMs));
        String clientId = "apk-" + nowMs + "-" + UUID.randomUUID().toString().substring(0, 6);

        int batt = -1;
        BatteryManager bm = (BatteryManager) getSystemService(BATTERY_SERVICE);
        if (bm != null) batt = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);

        db.enqueue(
            clientId, outLat, outLon,
            acc, speedMps, bearingDeg,
            recordedAt, nowMs, batt, isMock
        );

        int queued = db.countUnsynced();
        updateNotification("GPS ±" + Math.round(acc) + "m · Queue: " + queued + " · " + recordedAt.substring(11));
    }

    private boolean isCharging() {
        Intent battStatus = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (battStatus == null) return false;
        int plugged = battStatus.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1);
        return plugged == BatteryManager.BATTERY_PLUGGED_AC
            || plugged == BatteryManager.BATTERY_PLUGGED_USB
            || plugged == BatteryManager.BATTERY_PLUGGED_WIRELESS;
    }

    private int getBatteryPct() {
        BatteryManager bm = (BatteryManager) getSystemService(BATTERY_SERVICE);
        if (bm == null) return 100;
        int pct = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
        return pct >= 0 ? pct : 100;
    }

    private String evaluateSmartSyncPauseReason(SharedPreferences sp) {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (cm == null) return "waiting network";
        Network net = cm.getActiveNetwork();
        if (net == null) return "offline";
        NetworkCapabilities caps = cm.getNetworkCapabilities(net);
        if (caps == null || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return "offline";

        boolean isWifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
            || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
        boolean charging = isCharging();
        int battPct = getBatteryPct();

        String policyMode = sp.getBoolean("wifi_only_sync", true) ? "wifi_only" : "smart_adaptive";
        int deferPct = 20;
        try {
            String rawJson = sp.getString("smart_sync_policy", "");
            if (!rawJson.isEmpty()) {
                JSONObject pol = new JSONObject(rawJson);
                policyMode = pol.optString("mode", policyMode);
                deferPct = pol.optInt("deferGpsWhenLowBatteryPct", 20);
            }
        } catch (Exception ignored) {}

        if ("wifi_only".equals(policyMode) && !isWifi) {
            return "waiting Wi-Fi";
        }
        if ("charging_wifi".equals(policyMode) && (!isWifi || !charging)) {
            return !charging ? "waiting cab charger + Wi-Fi" : "waiting Wi-Fi";
        }
        if (!"live".equals(policyMode) && !charging && battPct <= deferPct) {
            return "battery saver (" + battPct + "%)";
        }
        return null;
    }

    public void flushPendingBatches() {
        if (db == null) return;
        try {
            SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
            String baseUrl = sp.getString("api_base_url", "");
            String devToken = sp.getString("device_token", "");
            if (baseUrl.isEmpty() || devToken.isEmpty()) return;

            String pauseReason = evaluateSmartSyncPauseReason(sp);
            if (pauseReason != null) {
                int remaining = db.countUnsynced();
                if (remaining > 0) {
                    updateNotification("Queued offline: " + remaining + " fixes (" + pauseReason + ")");
                }
                return;
            }

            while (true) {
                List<MgTrackOfflineDb.GpsRow> batch = db.readUnsyncedBatch(250);
                if (batch.isEmpty()) break;

                JSONObject payload = new JSONObject();
                payload.put("points", db.rowsToJson(batch));
                URL url = new URL(baseUrl + "/api/v1/mobile-locations");
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(20000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("Authorization", "Bearer " + devToken);

                byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                int code = conn.getResponseCode();
                conn.disconnect();
                if (code >= 200 && code < 300) {
                    List<Long> ids = new ArrayList<>();
                    for (MgTrackOfflineDb.GpsRow r : batch) ids.add(r.id);
                    db.markSynced(ids);
                } else if (code == 401 || code == 403) {
                    int remaining = db.countUnsynced();
                    updateNotification("Sync paused by server (Queued: " + remaining + ")");
                    return;
                } else {
                    break;
                }
            }
            int remaining = db.countUnsynced();
            updateNotification(remaining == 0 ? "All GPS routes synced to plant" : "Queued offline: " + remaining + " fixes (retrying)");
        } catch (Exception ignored) {}
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "MGTrack Background GPS", NotificationManager.IMPORTANCE_LOW);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private Notification buildNotification(String text) {
        Intent openIntent = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(this, 0, openIntent, PendingIntent.FLAG_IMMUTABLE);
        String plate = getSharedPreferences(PREFS, MODE_PRIVATE).getString("truck_plate", "");
        String title = plate.isEmpty() ? "MGTrack GPS Active" : "MGTrack · " + plate;
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentIntent(pi)
            .setOngoing(true)
            .build();
    }

    private void updateNotification(String text) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIF_ID, buildNotification(text));
    }

    @Override public void onStatusChanged(String p, int s, Bundle b) {}
    @Override public void onProviderEnabled(String p) {}
    @Override public void onProviderDisabled(String p) {}
    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onDestroy() {
        if (syncExecutor != null) syncExecutor.shutdownNow();
        if (locationManager != null) locationManager.removeUpdates(this);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }
}
`;

    const bootReceiverJava = `package com.multigas.mgtrack;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.UserManager;

/**
 * Automatically starts MGTrack headless GPS logger when phone turns on at MH. Del Pilar plant,
 * even before anyone opens the app or signs in.
 */
public class BootCompletedReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent != null ? intent.getAction() : null;
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) ||
            Intent.ACTION_LOCKED_BOOT_COMPLETED.equals(action) ||
            Intent.ACTION_USER_UNLOCKED.equals(action) ||
            Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                UserManager um = (UserManager) context.getSystemService(Context.USER_SERVICE);
                if (um != null && !um.isUserUnlocked()) {
                    return;
                }
            }
            try {
                MgTrackGpsService.ensureConfigLoaded(context);
                SharedPreferences sp = context.getSharedPreferences(MgTrackGpsService.PREFS, Context.MODE_PRIVATE);
                if (!sp.getBoolean("auto_start_on_boot", true)) return;
                if (!MgTrackGpsService.hasLocationPermission(context)) return;

                Intent svc = new Intent(context, MgTrackGpsService.class);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(svc);
                } else {
                    context.startService(svc);
                }
            } catch (Exception ignored) {
                // Guard against Android 14+ OEM background start restrictions before UI launch
            }
        }
    }
}
`;

    const mainActivityJava = `package com.multigas.mgtrack;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        MgTrackGpsService.ensureConfigLoaded(this);
        requestGpsPermissions();
        if (MgTrackGpsService.hasLocationPermission(this)) {
            startTrackerService();
        }
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebSettings ws = getBridge().getWebView().getSettings();
            ws.setGeolocationEnabled(true);
            ws.setDomStorageEnabled(true);
            getBridge().getWebView().addJavascriptInterface(new MgTrackBridge(), "MgTrackNative");
        }
    }

    private void requestGpsPermissions() {
        List<String> perms = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            perms.add(Manifest.permission.ACCESS_FINE_LOCATION);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            perms.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!perms.isEmpty()) {
            ActivityCompat.requestPermissions(this, perms.toArray(new String[0]), 101);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.ACCESS_BACKGROUND_LOCATION}, 102);
        }
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                i.setData(Uri.parse("package:" + getPackageName()));
                startActivity(i);
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 101 && MgTrackGpsService.hasLocationPermission(this)) {
            startTrackerService();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.ACCESS_BACKGROUND_LOCATION}, 102);
            }
        }
    }

    private void startTrackerService() {
        if (!MgTrackGpsService.hasLocationPermission(this)) return;
        Intent svc = new Intent(this, MgTrackGpsService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(svc);
            } else {
                startService(svc);
            }
        } catch (Exception ignored) {}
    }

    public class MgTrackBridge {
        @JavascriptInterface
        public void configureDevice(String apiBaseUrl, String deviceToken, String truckPlate, boolean wifiOnly) {
            SharedPreferences sp = getSharedPreferences(MgTrackGpsService.PREFS, MODE_PRIVATE);
            sp.edit()
                .putString("api_base_url", apiBaseUrl)
                .putString("device_token", deviceToken)
                .putString("truck_plate", truckPlate)
                .putBoolean("wifi_only_sync", wifiOnly)
                .apply();
            startTrackerService();
        }

        @JavascriptInterface
        public void setWifiOnlySync(boolean wifiOnly) {
            getSharedPreferences(MgTrackGpsService.PREFS, MODE_PRIVATE)
                .edit().putBoolean("wifi_only_sync", wifiOnly).apply();
        }

        @JavascriptInterface
        public void setSmartSyncPolicy(String policyJson) {
            if (policyJson == null) return;
            SharedPreferences.Editor ed = getSharedPreferences(MgTrackGpsService.PREFS, MODE_PRIVATE).edit();
            ed.putString("smart_sync_policy", policyJson);
            try {
                org.json.JSONObject obj = new org.json.JSONObject(policyJson);
                String mode = obj.optString("mode", "smart_adaptive");
                ed.putBoolean("wifi_only_sync", "wifi_only".equals(mode) || "charging_wifi".equals(mode));
            } catch (Exception ignored) {}
            ed.apply();
        }

        @JavascriptInterface
        public int getQueuedFixCount() {
            try {
                return new MgTrackOfflineDb(MainActivity.this).countUnsynced();
            } catch (Exception e) {
                return 0;
            }
        }

        @JavascriptInterface
        public void triggerSyncNow() {
            Intent svc = new Intent(MainActivity.this, MgTrackGpsService.class);
            svc.setAction("FLUSH_NOW");
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(svc);
                } else {
                    startService(svc);
                }
            } catch (Exception ignored) {}
        }
    }
}
`;

    const patchAndroidJs = `const fs = require('fs');
const path = require('path');

const appJavaDir = path.join('android', 'app', 'src', 'main', 'java', 'com', 'multigas', 'mgtrack');
fs.mkdirSync(appJavaDir, { recursive: true });
for (const file of ['MgTrackOfflineDb.java', 'MgTrackGpsService.java', 'BootCompletedReceiver.java', 'MainActivity.java']) {
  fs.copyFileSync(path.join('native-android', file), path.join(appJavaDir, file));
}

const rawDir = path.join('android', 'app', 'src', 'main', 'res', 'raw');
fs.mkdirSync(rawDir, { recursive: true });
fs.copyFileSync(path.join('native-android', 'mgtrack_config.json'), path.join(rawDir, 'mgtrack_config.json'));

const manifestPath = path.join('android', 'app', 'src', 'main', 'AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');
const perms = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.WAKE_LOCK',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
];
const missingPerms = perms.filter((p) => !manifest.includes('"' + p + '"'));
if (missingPerms.length > 0) {
  const permBlock = missingPerms.map((p) => '    <uses-permission android:name="' + p + '" />').join('\\n');
  manifest = manifest.replace('<application', permBlock + '\\n\\n    <application');
}
const serviceAndReceiver = \`
        <service
            android:name=".MgTrackGpsService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="location" />
        <receiver
            android:name=".BootCompletedReceiver"
            android:enabled="true"
            android:exported="true"
            android:directBootAware="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.LOCKED_BOOT_COMPLETED" />
                <action android:name="android.intent.action.USER_UNLOCKED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>
\`;
if (!manifest.includes('MgTrackGpsService')) {
  manifest = manifest.replace('</application>', serviceAndReceiver + '    </application>');
}
fs.writeFileSync(manifestPath, manifest);
console.log('Patched Android project with MGTrack boot receiver, adaptive Kalman GPS service & SQLite buffer.');
`;

    const androidPermissionsXml = `<!-- Automatically applied by scripts/patch-android.js -->
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
<uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
`;
    const iosPlistSnippet = `<!-- Merge into ios/App/App/Info.plist inside <dict> -->
<key>NSLocationWhenInUseUsageDescription</key>
<string>MGTrack uses live GPS to verify customer delivery arrivals and route tracking.</string>
<key>NSLocationAlwaysAndWhenInUseUsageDescription</key>
<string>MGTrack keeps route and walking delivery tracking active during your shift.</string>
<key>NSCameraUsageDescription</key>
<string>Capture proof-of-delivery photos at customer stores.</string>
<key>UIBackgroundModes</key>
<array>
  <string>location</string>
</array>
`;
    const buildApkSh = `#!/usr/bin/env bash
set -euo pipefail
npm install
if [ ! -d "android" ]; then
  npx cap add android
fi
npx cap sync android
node scripts/patch-android.js
cd android
chmod +x gradlew
./gradlew assembleDebug
echo "APK ready at: android/app/build/outputs/apk/debug/app-debug.apk"
`;
    const buildIpaSh = `#!/usr/bin/env bash
set -euo pipefail
if [ "$(uname)" != "Darwin" ]; then
  echo "iOS .ipa builds require macOS with Xcode installed."
  exit 1
fi
npm install
if [ ! -d "ios" ]; then
  npx cap add ios
fi
npx cap sync ios
echo "Remember to merge ios-permissions/Info.plist.snippet.xml into ios/App/App/Info.plist."
npx cap open ios
`;
    const ghActionYml = `name: Build MGTrack Android APK
on:
  workflow_dispatch:
  push:
    branches: [main, master]

jobs:
  android-apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: 17
      - name: Setup Gradle Cache
        uses: gradle/actions/setup-gradle@v4
      - name: Install Capacitor & Patch Native Android Boot/GPS Service
        run: |
          npm install
          npx cap add android
          npx cap sync android
          node scripts/patch-android.js
      - name: Compile Debug APK
        run: |
          cd android
          chmod +x gradlew
          ./gradlew assembleDebug
      - name: Upload app-debug.apk
        uses: actions/upload-artifact@v4
        with:
          name: mgtrack-android-apk
          path: android/app/build/outputs/apk/debug/app-debug.apk
`;
    const readmeMd = `# MGTrack Native Android APK (Boot Auto-Start + Adaptive Kalman GPS + SQLite)

Pre-configured for: \`${serverUrl}\`
${mgtrackNativeConfig.truck_plate ? `Pre-paired Vehicle: **${mgtrackNativeConfig.truck_plate}** (${mgtrackNativeConfig.device_label})\n` : ''}
## Built-In Field Capabilities
- **Boot Auto-Start & Zero Sign-In:** Turning on the phone automatically starts \`MgTrackGpsService\` via \`BootCompletedReceiver\` and opens directly into the paired truck unit without anyone typing a password.
- **HelloTracks-Grade Background GPS:** Adaptive 3s/5m polling while driving & turning (20s/10m when parked), GPS-over-Network priority, 2D Kalman smoothing, and mock-location flagging.
- **Multi-Week Offline SQLite Queue & Plant Wi-Fi Only Sync:** Saves weeks of GPS fixes locally on the phone with zero prepaid cellular usage until it reconnects to Plant Wi-Fi (configurable).

## Option 1 — Build APK in Cloud via GitHub (No Android Studio needed)
1. Unzip this folder and push it to a private GitHub repository.
2. Go to **Actions -> Build MGTrack Android APK -> Run workflow**.
3. Download \`mgtrack-android-apk\` (\`app-debug.apk\`) and copy/install it onto each Android truck phone.

## Option 2 — Local Android APK Build (Android Studio / Gradle)
Requirements: Node.js 20+, Java 17, Android SDK.
\`\`\`bash
chmod +x scripts/build-apk.sh
./scripts/build-apk.sh
\`\`\`
Output APK: \`android/app/build/outputs/apk/debug/app-debug.apk\`.
`;

    const zipBuffer = buildZipArchive([
      { name: 'mgtrack-capacitor-app/package.json', content: JSON.stringify(packageJson, null, 2) },
      {
        name: 'mgtrack-capacitor-app/capacitor.config.json',
        content: JSON.stringify(capacitorConfig, null, 2),
      },
      { name: 'mgtrack-capacitor-app/www/index.html', content: wwwIndexHtml },
      { name: 'mgtrack-capacitor-app/native-android/mgtrack_config.json', content: JSON.stringify(mgtrackNativeConfig, null, 2) },
      { name: 'mgtrack-capacitor-app/native-android/MgTrackOfflineDb.java', content: offlineDbJava },
      { name: 'mgtrack-capacitor-app/native-android/MgTrackGpsService.java', content: gpsServiceJava },
      { name: 'mgtrack-capacitor-app/native-android/BootCompletedReceiver.java', content: bootReceiverJava },
      { name: 'mgtrack-capacitor-app/native-android/MainActivity.java', content: mainActivityJava },
      { name: 'mgtrack-capacitor-app/scripts/patch-android.js', content: patchAndroidJs },
      {
        name: 'mgtrack-capacitor-app/android-permissions/AndroidManifest.permissions.xml',
        content: androidPermissionsXml,
      },
      {
        name: 'mgtrack-capacitor-app/ios-permissions/Info.plist.snippet.xml',
        content: iosPlistSnippet,
      },
      { name: 'mgtrack-capacitor-app/scripts/build-apk.sh', content: buildApkSh, mode: 0o755 },
      { name: 'mgtrack-capacitor-app/scripts/build-ipa.sh', content: buildIpaSh, mode: 0o755 },
      {
        name: 'mgtrack-capacitor-app/.github/workflows/build-android-apk.yml',
        content: ghActionYml,
      },
      { name: 'mgtrack-capacitor-app/README.md', content: readmeMd },
    ]);

    const fname = mgtrackNativeConfig.truck_plate
      ? `mgtrack-apk-${mgtrackNativeConfig.truck_plate.replace(/[^A-Za-z0-9_-]/g, '_')}.zip`
      : 'mgtrack-capacitor-app.zip';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  });

  // =========================================================================
  // Vite Dev Middleware or Static Production Build
  // =========================================================================
  const distExists = fs.existsSync(path.join(__dirname, 'dist'));
  const isProd =
    distExists &&
    (process.env.NODE_ENV === 'production' || process.env.npm_lifecycle_event === 'start');
  if (isProd) {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server, path: '/__vite_hmr' },
        ...(process.env.DISABLE_HMR === 'true'
          ? { hmr: false, watch: null }
          : { hmr: { server, path: '/__vite_hmr' } }),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(3000, '0.0.0.0', () => {
    console.log('MGTrack server listening on http://0.0.0.0:3000');
  });
}

startServer().catch((err) => {
  console.error('Failed to start MGTrack server:', err);
  process.exit(1);
});
