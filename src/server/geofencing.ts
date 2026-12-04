import type { Geofence, GeofenceEvent, TruckRunEvent } from '../shared/types.ts';

export interface DeviceFenceState {
  candidateFenceId: number | null;
  candidateCount: number;
  activeFenceId: number | null;
  activeFenceName: string | null;
  enteredAtMs: number | null;
  dwellLoggedForFenceId: number | null;
  stillSinceMs: number;
  stillLat: number;
  stillLon: number;
  unmatchedStopPrompted: boolean;
  lastAcceptedLat: number | null;
  lastAcceptedLon: number | null;
  lastAcceptedTimeMs: number;
}

/**
 * Haversine distance in meters between two WGS84 coordinates.
 */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findMatchingGeofence(
  lat: number,
  lon: number,
  geofences: Geofence[]
): { geofence: Geofence; distance_m: number } | null {
  let best: { geofence: Geofence; distance_m: number } | null = null;
  for (const gf of geofences) {
    if (gf.is_active !== 1) continue;
    const dist = haversineMeters(lat, lon, gf.latitude, gf.longitude);
    if (dist <= gf.radius_m) {
      if (!best || dist < best.distance_m) {
        best = { geofence: gf, distance_m: Math.round(dist) };
      }
    }
  }
  return best;
}

export function findNearestGeofences(
  lat: number,
  lon: number,
  geofences: Geofence[],
  limit = 5
): Array<{ geofence: Geofence; distance_m: number }> {
  const list: Array<{ geofence: Geofence; distance_m: number }> = [];
  for (const gf of geofences) {
    if (gf.is_active !== 1) continue;
    const dist = haversineMeters(lat, lon, gf.latitude, gf.longitude);
    list.push({ geofence: gf, distance_m: Math.round(dist) });
  }
  list.sort((a, b) => a.distance_m - b.distance_m);
  return list.slice(0, limit);
}

export interface EvaluatedTransition {
  events: Array<{
    geofence_id: number | null;
    geofence_name: string;
    zone_type: GeofenceEvent['zone_type'];
    event_type: GeofenceEvent['event_type'];
    distance_m: number | null;
    dwell_seconds: number | null;
    run_milestone_type?: TruckRunEvent['event_type'];
    mobile_event_label?: string;
  }>;
  activeGeofenceId: number | null;
  activeGeofenceName: string | null;
}

/**
 * Mirrors MGTrack Android TrackingService.kt geofence transition & unmatched-stop logic:
 * - Requires 2 consecutive GPS fixes inside/outside a fence (or immediate when debounce=false)
 *   to prevent GPS boundary jitter.
 * - Emits ENTERED, EXITED, DWELL (> 3 minutes inside a customer zone), and UNMATCHED_STOP.
 */
export function evaluateGeofenceTransition(
  state: DeviceFenceState,
  lat: number,
  lon: number,
  geofences: Geofence[],
  nowMs: number,
  options: { requireTwoFixes?: boolean } = {}
): EvaluatedTransition {
  const requireTwoFixes = options.requireTwoFixes ?? false;
  const hit = findMatchingGeofence(lat, lon, geofences);
  let effectiveFenceId = hit ? hit.geofence.id : null;

  // Exit hysteresis: if currently inside an active geofence, stay inside until clearly outside radius + buffer
  // so boundary GPS jitter doesn't break one continuous stop into split EXITED/ENTERED visits.
  if (state.activeFenceId !== null && effectiveFenceId !== state.activeFenceId) {
    const activePrev = geofences.find((g) => g.id === state.activeFenceId);
    if (activePrev && activePrev.is_active === 1) {
      const distFromActiveCenter = haversineMeters(
        lat,
        lon,
        activePrev.latitude,
        activePrev.longitude
      );
      const exitHysteresisM = Math.max(25, Math.round(activePrev.radius_m * 0.25));
      if (effectiveFenceId === null && distFromActiveCenter <= activePrev.radius_m + exitHysteresisM) {
        effectiveFenceId = state.activeFenceId;
      }
    }
  }

  const newFenceId = effectiveFenceId;

  if (state.candidateFenceId === newFenceId) {
    state.candidateCount += 1;
  } else {
    state.candidateFenceId = newFenceId;
    state.candidateCount = 1;
  }

  const threshold = requireTwoFixes ? 2 : 1;
  const events: EvaluatedTransition['events'] = [];

  if (state.candidateCount >= threshold && state.activeFenceId !== newFenceId) {
    // Exited previous fence
    if (state.activeFenceId !== null) {
      const prevFence = geofences.find((g) => g.id === state.activeFenceId);
      const prevName = state.activeFenceName || prevFence?.name || 'Geofence';
      const prevType = prevFence?.zone_type ?? 'customer';
      const dwellSeconds = state.enteredAtMs
        ? Math.max(0, Math.round((nowMs - state.enteredAtMs) / 1000))
        : null;
      const isPlant = prevType === 'plant' || prevName.toLowerCase().includes('plant');
      events.push({
        geofence_id: state.activeFenceId,
        geofence_name: prevName,
        zone_type: prevType,
        event_type: 'EXITED',
        distance_m: prevFence
          ? Math.round(haversineMeters(lat, lon, prevFence.latitude, prevFence.longitude))
          : null,
        dwell_seconds: dwellSeconds,
        run_milestone_type: isPlant ? 'departure' : 'geofence_exit',
        mobile_event_label: isPlant ? 'DEPARTED_FROM_PLANT' : 'DEPARTED_CUSTOMER',
      });
    }

    // Entered new fence
    if (hit) {
      const gf = hit.geofence;
      const isPlant =
        gf.zone_type === 'plant' || gf.name.toLowerCase().includes('plant');
      events.push({
        geofence_id: gf.id,
        geofence_name: gf.name,
        zone_type: gf.zone_type,
        event_type: 'ENTERED',
        distance_m: hit.distance_m,
        dwell_seconds: null,
        run_milestone_type: isPlant ? 'return' : 'arrival',
        mobile_event_label: isPlant ? 'RETURNED_TO_PLANT' : 'ARRIVED_AT_CUSTOMER',
      });
      state.activeFenceId = gf.id;
      state.activeFenceName = gf.name;
      state.enteredAtMs = nowMs;
      state.dwellLoggedForFenceId = null;
      state.unmatchedStopPrompted = false;
    } else {
      state.activeFenceId = null;
      state.activeFenceName = null;
      state.enteredAtMs = null;
      state.dwellLoggedForFenceId = null;
    }
  } else if (
    state.activeFenceId !== null &&
    state.enteredAtMs !== null &&
    state.dwellLoggedForFenceId !== state.activeFenceId &&
    nowMs - state.enteredAtMs >= 180_000
  ) {
    // 3-minute dwell notification inside an active geofence
    const currentFence = geofences.find((g) => g.id === state.activeFenceId);
    if (currentFence) {
      state.dwellLoggedForFenceId = currentFence.id;
      events.push({
        geofence_id: currentFence.id,
        geofence_name: currentFence.name,
        zone_type: currentFence.zone_type,
        event_type: 'DWELL',
        distance_m: hit?.distance_m ?? 0,
        dwell_seconds: Math.round((nowMs - state.enteredAtMs) / 1000),
      });
    }
  }

  // Unmatched stop detection (stationary > 5 minutes outside any saved geofence)
  if (state.stillSinceMs === 0) {
    state.stillSinceMs = nowMs;
    state.stillLat = lat;
    state.stillLon = lon;
  } else {
    const moved = haversineMeters(state.stillLat, state.stillLon, lat, lon);
    if (moved > 100) {
      state.stillSinceMs = nowMs;
      state.stillLat = lat;
      state.stillLon = lon;
      state.unmatchedStopPrompted = false;
    } else if (
      !state.unmatchedStopPrompted &&
      state.activeFenceId === null &&
      nowMs - state.stillSinceMs >= 300_000
    ) {
      state.unmatchedStopPrompted = true;
      events.push({
        geofence_id: null,
        geofence_name: 'Unmatched stop (outside saved geofences)',
        zone_type: 'unknown',
        event_type: 'UNMATCHED_STOP',
        distance_m: null,
        dwell_seconds: Math.round((nowMs - state.stillSinceMs) / 1000),
        run_milestone_type: 'stop',
        mobile_event_label: 'UNMATCHED_STOP',
      });
    }
  }

  state.lastAcceptedLat = lat;
  state.lastAcceptedLon = lon;
  state.lastAcceptedTimeMs = nowMs;

  return {
    events,
    activeGeofenceId: state.activeFenceId,
    activeGeofenceName: state.activeFenceName,
  };
}
