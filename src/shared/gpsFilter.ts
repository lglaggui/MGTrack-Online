import type { MotionState } from './types.ts';

export interface GpsFixCandidate {
  latitude: number;
  longitude: number;
  accuracy_m?: number | null;
  speed_mps?: number | null;
  heading_deg?: number | null;
  source?: string;
  timeMs: number;
}

export interface GpsPrevFix {
  latitude: number;
  longitude: number;
  accuracy_m?: number | null;
  heading_deg?: number | null;
  timeMs: number;
}

export type GpsFilterRejectReason =
  | 'invalid_coords'
  | 'low_accuracy'
  | 'teleport_spike'
  | 'multipath_bounce'
  | 'stationary_jitter';

export interface GpsMotionSample {
  latitude: number;
  longitude: number;
  accuracy_m: number;
  speed_mps: number;
  timeMs: number;
}

export interface GpsMotionTrackerState {
  anchorLat: number | null;
  anchorLon: number | null;
  anchorAccuracyM: number | null;
  anchorSetAtMs: number;
  motionState: MotionState;
  walkDistanceM: number;
  jitterSuppressedCount: number;
  lastFilterReason: string | null;
  recentRawWindow: GpsMotionSample[];
  pendingOutwardSample?: GpsMotionSample | null;
  // 2D Position + Velocity Kalman Filter state
  kalmanLat: number | null;
  kalmanLon: number | null;
  kalmanVn: number;
  kalmanVe: number;
  kalmanVarianceM2: number;
  kalmanLastMs: number;
  lastHeadingDeg: number | null;
  lastSpeedMps: number;
}

export function createGpsMotionState(): GpsMotionTrackerState {
  return {
    anchorLat: null,
    anchorLon: null,
    anchorAccuracyM: null,
    anchorSetAtMs: 0,
    motionState: 'parked',
    walkDistanceM: 0,
    jitterSuppressedCount: 0,
    lastFilterReason: null,
    recentRawWindow: [],
    pendingOutwardSample: null,
    kalmanLat: null,
    kalmanLon: null,
    kalmanVn: 0,
    kalmanVe: 0,
    kalmanVarianceM2: 64,
    kalmanLastMs: 0,
    lastHeadingDeg: null,
    lastSpeedMps: 0,
  };
}

export const MIN_MOVEMENT_NOISE_THRESHOLD_M = 5;
export const MAX_MOVEMENT_NOISE_THRESHOLD_M = 10;
export const DEFAULT_MOVEMENT_NOISE_THRESHOLD_M = 7;
export const STANDARD_MOVEMENT_NOISE_THRESHOLD_M = 9;
export const DEFAULT_MOVEMENT_NOISE_WINDOW_MS = 12_000;

export type GpsFilterResult =
  | {
      accepted: true;
      latitude: number;
      longitude: number;
      distanceM: number;
      smoothed: boolean;
      headingDeg: number | null;
      isTurn: boolean;
      kalmanGain: number;
      recommendedSampleMs: number;
      motionState: MotionState;
      walkDistanceM: number;
      anchorLatitude: number;
      anchorLongitude: number;
      straightnessRatio: number;
      jitterSuppressedCount: number;
      movementNoiseThresholdM: number;
      windowDisplacementM: number;
    }
  | {
      accepted: false;
      reason: GpsFilterRejectReason;
      distanceM: number;
      impliedKmh?: number;
      recommendedSampleMs: number;
      motionState: MotionState;
      walkDistanceM: number;
      anchorLatitude: number | null;
      anchorLongitude: number | null;
      jitterSuppressedCount: number;
      movementNoiseThresholdM: number;
      windowDisplacementM: number;
    };

export function haversineMetersShared(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6_371_000;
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

export function bearingDegShared(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLam = toRad(lon2 - lon1);
  const y = Math.sin(dLam) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function angleDiffDegShared(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

export function computeTrajectoryCoherence(samples: GpsMotionSample[]): {
  netDisplacementM: number;
  pathLengthM: number;
  straightnessRatio: number;
  hasBearingReversal: boolean;
} {
  if (samples.length < 2) {
    return {
      netDisplacementM: 0,
      pathLengthM: 0,
      straightnessRatio: 1,
      hasBearingReversal: false,
    };
  }
  const first = samples[0];
  const last = samples[samples.length - 1];
  const netDisplacementM = haversineMetersShared(
    first.latitude,
    first.longitude,
    last.latitude,
    last.longitude
  );
  let pathLengthM = 0;
  const stepBearings: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const segM = haversineMetersShared(
      samples[i - 1].latitude,
      samples[i - 1].longitude,
      samples[i].latitude,
      samples[i].longitude
    );
    pathLengthM += segM;
    if (segM >= 2.5) {
      stepBearings.push(
        bearingDegShared(
          samples[i - 1].latitude,
          samples[i - 1].longitude,
          samples[i].latitude,
          samples[i].longitude
        )
      );
    }
  }
  let hasBearingReversal = false;
  if (stepBearings.length >= 2) {
    const lastB = stepBearings[stepBearings.length - 1];
    const prevB = stepBearings[stepBearings.length - 2];
    if (angleDiffDegShared(lastB, prevB) > 125) {
      hasBearingReversal = true;
    }
  }
  const straightnessRatio =
    pathLengthM >= 1 ? Math.min(1, netDisplacementM / pathLengthM) : 1;

  return {
    netDisplacementM,
    pathLengthM,
    straightnessRatio,
    hasBearingReversal,
  };
}

export function parseGpsTimestampMs(ts: string | null | undefined): number | null {
  if (!ts) return null;
  const iso = ts.includes('T') ? ts : `${ts.replace(' ', 'T')}+08:00`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function normalizeHeading(deg: number | null | undefined): number | null {
  if (deg == null || !Number.isFinite(deg) || deg < 0) return null;
  return ((deg % 360) + 360) % 360;
}

function metersPerDegLon(latDeg: number): number {
  return Math.max(10_000, 111_320 * Math.cos((latDeg * Math.PI) / 180));
}

function chooseAdaptiveSampleMs(
  motionState: MotionState,
  speedMps: number,
  isTurn: boolean
): number {
  if (isTurn || speedMps >= 10) return 2500;
  if (motionState === 'driving' || speedMps >= 3.2) return 4000;
  if (motionState === 'walking_away' || speedMps >= 0.8) return 5000;
  return 15000;
}

/**
 * HelloTracks-grade 2D velocity-aware Kalman GPS filter & motion state engine:
 * - Rejects coarse IP/cell fixes, teleport spikes, and highway multipath bounces
 * - Preserves sharp corners/turns via turn-aware covariance inflation & velocity damping
 * - Distinguishes stationary drift (5–10m noise threshold) from true >= 10m walk excursions
 * - Emits recommended adaptive polling cadence (`recommendedSampleMs`) for battery efficiency
 */
export function filterAndSmoothGpsFix(
  prev: GpsPrevFix | null,
  candidate: GpsFixCandidate,
  options: {
    allowFirstCoarseUpToM?: number;
    maxAccuracyM?: number;
    precisionMode?: 'standard' | 'high_precision';
    motionState?: GpsMotionTrackerState;
    movementNoiseThresholdM?: number;
    movementNoiseWindowMs?: number;
  } = {}
): GpsFilterResult {
  const tracker = options.motionState ?? createGpsMotionState();
  const highPrecision = options.precisionMode === 'high_precision';
  const rawThreshold = options.movementNoiseThresholdM;
  const movementNoiseThresholdM =
    rawThreshold != null && Number.isFinite(rawThreshold)
      ? Math.min(
          MAX_MOVEMENT_NOISE_THRESHOLD_M,
          Math.max(MIN_MOVEMENT_NOISE_THRESHOLD_M, rawThreshold)
        )
      : highPrecision
      ? DEFAULT_MOVEMENT_NOISE_THRESHOLD_M
      : STANDARD_MOVEMENT_NOISE_THRESHOLD_M;
  const movementNoiseWindowMs =
    options.movementNoiseWindowMs != null && Number.isFinite(options.movementNoiseWindowMs)
      ? Math.max(3_000, Math.min(30_000, options.movementNoiseWindowMs))
      : DEFAULT_MOVEMENT_NOISE_WINDOW_MS;

  const { latitude: rawLat, longitude: rawLon } = candidate;

  if (
    !Number.isFinite(rawLat) ||
    !Number.isFinite(rawLon) ||
    Math.abs(rawLat) > 90 ||
    Math.abs(rawLon) > 180 ||
    (Math.abs(rawLat) < 0.0001 && Math.abs(rawLon) < 0.0001)
  ) {
    tracker.lastFilterReason = 'invalid_coords';
    return {
      accepted: false,
      reason: 'invalid_coords',
      distanceM: 0,
      recommendedSampleMs: 10_000,
      motionState: tracker.motionState,
      walkDistanceM: tracker.walkDistanceM,
      anchorLatitude: tracker.anchorLat,
      anchorLongitude: tracker.anchorLon,
      jitterSuppressedCount: tracker.jitterSuppressedCount,
      movementNoiseThresholdM,
      windowDisplacementM: 0,
    };
  }

  const effAcc =
    candidate.accuracy_m != null && Number.isFinite(candidate.accuracy_m)
      ? Math.max(1, candidate.accuracy_m)
      : 12;
  const reportedSpeedMps =
    candidate.speed_mps != null && Number.isFinite(candidate.speed_mps)
      ? Math.max(0, candidate.speed_mps)
      : 0;
  const sensorHeading = normalizeHeading(candidate.heading_deg);

  if (candidate.source === 'simulator') {
    const d = prev
      ? haversineMetersShared(prev.latitude, prev.longitude, rawLat, rawLon)
      : 0;
    const h =
      sensorHeading ??
      (prev && d >= 3 ? bearingDegShared(prev.latitude, prev.longitude, rawLat, rawLon) : tracker.lastHeadingDeg);
    tracker.anchorLat = rawLat;
    tracker.anchorLon = rawLon;
    tracker.anchorAccuracyM = effAcc;
    tracker.anchorSetAtMs = candidate.timeMs;
    tracker.kalmanLat = rawLat;
    tracker.kalmanLon = rawLon;
    tracker.kalmanVarianceM2 = effAcc * effAcc;
    tracker.kalmanLastMs = candidate.timeMs;
    tracker.lastHeadingDeg = h;
    tracker.lastSpeedMps = reportedSpeedMps;
    tracker.motionState = reportedSpeedMps >= 1.1 ? 'driving' : 'parked';
    tracker.walkDistanceM = 0;
    tracker.lastFilterReason = null;
    return {
      accepted: true,
      latitude: rawLat,
      longitude: rawLon,
      distanceM: d,
      smoothed: false,
      headingDeg: h != null ? Math.round(h) : null,
      isTurn: false,
      kalmanGain: 1,
      recommendedSampleMs: chooseAdaptiveSampleMs(tracker.motionState, reportedSpeedMps, false),
      motionState: tracker.motionState,
      walkDistanceM: 0,
      anchorLatitude: rawLat,
      anchorLongitude: rawLon,
      straightnessRatio: 1,
      jitterSuppressedCount: tracker.jitterSuppressedCount,
      movementNoiseThresholdM,
      windowDisplacementM: Number(d.toFixed(1)),
    };
  }

  const maxAcc = options.maxAccuracyM ?? (highPrecision ? 60 : 75);
  const firstMaxAcc = options.allowFirstCoarseUpToM ?? 220;
  const acc =
    candidate.accuracy_m != null && Number.isFinite(candidate.accuracy_m)
      ? Math.max(1, candidate.accuracy_m)
      : null;

  if (!prev) {
    if (acc !== null && acc > firstMaxAcc) {
      tracker.lastFilterReason = 'low_accuracy';
      return {
        accepted: false,
        reason: 'low_accuracy',
        distanceM: 0,
        recommendedSampleMs: 5_000,
        motionState: tracker.motionState,
        walkDistanceM: tracker.walkDistanceM,
        anchorLatitude: tracker.anchorLat,
        anchorLongitude: tracker.anchorLon,
        jitterSuppressedCount: tracker.jitterSuppressedCount,
        movementNoiseThresholdM,
        windowDisplacementM: 0,
      };
    }
    tracker.anchorLat = rawLat;
    tracker.anchorLon = rawLon;
    tracker.anchorAccuracyM = effAcc;
    tracker.anchorSetAtMs = candidate.timeMs;
    tracker.kalmanLat = rawLat;
    tracker.kalmanLon = rawLon;
    tracker.kalmanVn = 0;
    tracker.kalmanVe = 0;
    tracker.kalmanVarianceM2 = effAcc * effAcc;
    tracker.kalmanLastMs = candidate.timeMs;
    tracker.lastHeadingDeg = sensorHeading;
    tracker.lastSpeedMps = reportedSpeedMps;
    tracker.motionState = reportedSpeedMps >= 3.1 ? 'driving' : 'parked';
    tracker.walkDistanceM = 0;
    tracker.lastFilterReason = null;
    tracker.recentRawWindow = [
      {
        latitude: rawLat,
        longitude: rawLon,
        accuracy_m: effAcc,
        speed_mps: reportedSpeedMps,
        timeMs: candidate.timeMs,
      },
    ];
    return {
      accepted: true,
      latitude: rawLat,
      longitude: rawLon,
      distanceM: 0,
      smoothed: false,
      headingDeg: sensorHeading != null ? Math.round(sensorHeading) : null,
      isTurn: false,
      kalmanGain: 1,
      recommendedSampleMs: chooseAdaptiveSampleMs(tracker.motionState, reportedSpeedMps, false),
      motionState: tracker.motionState,
      walkDistanceM: 0,
      anchorLatitude: rawLat,
      anchorLongitude: rawLon,
      straightnessRatio: 1,
      jitterSuppressedCount: tracker.jitterSuppressedCount,
      movementNoiseThresholdM,
      windowDisplacementM: 0,
    };
  }

  // Ensure anchor & Kalman seed exist even if caller didn't persist fix #1 state
  if (tracker.anchorLat === null || tracker.anchorLon === null) {
    tracker.anchorLat = prev.latitude;
    tracker.anchorLon = prev.longitude;
    tracker.anchorAccuracyM = prev.accuracy_m ?? 12;
    tracker.anchorSetAtMs = prev.timeMs;
  }
  if (tracker.kalmanLat === null || tracker.kalmanLon === null) {
    tracker.kalmanLat = prev.latitude;
    tracker.kalmanLon = prev.longitude;
    tracker.kalmanVarianceM2 = Math.pow(prev.accuracy_m ?? 12, 2);
    tracker.kalmanLastMs = prev.timeMs;
  }

  // Reject blurry Wi-Fi/IP/cell-tower fixes once an established fix exists
  if (acc !== null && acc > maxAcc) {
    tracker.lastFilterReason = 'low_accuracy';
    return {
      accepted: false,
      reason: 'low_accuracy',
      distanceM: 0,
      recommendedSampleMs: chooseAdaptiveSampleMs(tracker.motionState, tracker.lastSpeedMps, false),
      motionState: tracker.motionState,
      walkDistanceM: tracker.walkDistanceM,
      anchorLatitude: tracker.anchorLat,
      anchorLongitude: tracker.anchorLon,
      jitterSuppressedCount: tracker.jitterSuppressedCount,
      movementNoiseThresholdM,
      windowDisplacementM: 0,
    };
  }

  const distM = haversineMetersShared(prev.latitude, prev.longitude, rawLat, rawLon);
  const dtSec = Math.max(0, (candidate.timeMs - prev.timeMs) / 1000);
  const impliedMps = dtSec >= 0.8 ? distM / dtSec : reportedSpeedMps;
  const effectiveSpeedMps =
    reportedSpeedMps > 0.08 ? reportedSpeedMps : dtSec >= 1 && dtSec <= 120 ? impliedMps : 0;

  // Reject impossible teleport jumps (both macro >280m jumps and short-interval high-blur jumps)
  // Also guard dtSec === 0 (sub-second arrival with 1s DB string timestamps) when distM > 120m
  if (dtSec >= 0 && dtSec < 180 && distM >= 120) {
    const safeDtSec = Math.max(0.25, dtSec);
    const impliedKmh = (distM / safeDtSec) * 3.6;
    if (
      (distM > 280 && impliedKmh > 135) ||
      (dtSec <= 8 && distM > Math.max(120, effAcc * 3.2) && impliedKmh > 125 && effAcc > 24)
    ) {
      tracker.lastFilterReason = 'teleport_spike';
      return {
        accepted: false,
        reason: 'teleport_spike',
        distanceM: distM,
        impliedKmh,
        recommendedSampleMs: 4_000,
        motionState: tracker.motionState,
        walkDistanceM: tracker.walkDistanceM,
        anchorLatitude: tracker.anchorLat,
        anchorLongitude: tracker.anchorLon,
        jitterSuppressedCount: tracker.jitterSuppressedCount,
        movementNoiseThresholdM,
        windowDisplacementM: Number(distM.toFixed(1)),
      };
    }
  }

  const stepBearingDeg =
    distM >= 3 ? bearingDegShared(prev.latitude, prev.longitude, rawLat, rawLon) : null;

  // Multipath highway bounce guard: moving cleanly >= 22 km/h and suddenly jumping backwards >135 deg with coarse accuracy
  if (
    tracker.lastSpeedMps >= 6 &&
    tracker.lastHeadingDeg !== null &&
    stepBearingDeg !== null &&
    dtSec > 0 &&
    dtSec <= 5 &&
    distM >= 18 &&
    effAcc > 16
  ) {
    const revAngle = angleDiffDegShared(tracker.lastHeadingDeg, stepBearingDeg);
    const sensorAgreesForward =
      sensorHeading !== null && angleDiffDegShared(tracker.lastHeadingDeg, sensorHeading) < 60;
    if (revAngle > 135 && (sensorHeading === null || sensorAgreesForward)) {
      tracker.jitterSuppressedCount += 1;
      tracker.lastFilterReason = 'multipath_bounce';
      return {
        accepted: false,
        reason: 'multipath_bounce',
        distanceM: distM,
        recommendedSampleMs: 2500,
        motionState: tracker.motionState,
        walkDistanceM: tracker.walkDistanceM,
        anchorLatitude: tracker.anchorLat,
        anchorLongitude: tracker.anchorLon,
        jitterSuppressedCount: tracker.jitterSuppressedCount,
        movementNoiseThresholdM,
        windowDisplacementM: Number(distM.toFixed(1)),
      };
    }
  }

  const sample: GpsMotionSample = {
    latitude: rawLat,
    longitude: rawLon,
    accuracy_m: effAcc,
    speed_mps: effectiveSpeedMps,
    timeMs: candidate.timeMs,
  };
  const windowWithCandidate = [...tracker.recentRawWindow, sample].slice(-5);
  const coherence = computeTrajectoryCoherence(windowWithCandidate);
  const distFromAnchorM = haversineMetersShared(
    tracker.anchorLat,
    tracker.anchorLon,
    rawLat,
    rawLon
  );

  const shortWindowSamples = tracker.recentRawWindow.filter(
    (s) => candidate.timeMs - s.timeMs >= 0 && candidate.timeMs - s.timeMs <= movementNoiseWindowMs
  );
  const windowRefLat =
    shortWindowSamples.length > 0 ? shortWindowSamples[0].latitude : tracker.anchorLat;
  const windowRefLon =
    shortWindowSamples.length > 0 ? shortWindowSamples[0].longitude : tracker.anchorLon;
  const windowDisplacementM = haversineMetersShared(windowRefLat, windowRefLon, rawLat, rawLon);

  const isDriving =
    reportedSpeedMps >= 3.2 || (distFromAnchorM > 180 && effectiveSpeedMps >= 2.8);

  const accuracyImproved =
    prev.accuracy_m != null &&
    acc !== null &&
    acc <= 20 &&
    acc <= prev.accuracy_m * 0.5;

  // 1) Coherent ~10m+ walking excursion from parked vehicle/anchor
  const walkMinDistM = Math.max(9.5, movementNoiseThresholdM);
  const crispWalkFromAnchor =
    !isDriving &&
    distFromAnchorM >= walkMinDistM &&
    distFromAnchorM <= 180 &&
    effAcc <= (highPrecision ? 22 : 16) &&
    !coherence.hasBearingReversal &&
    (coherence.straightnessRatio >= 0.56 || windowWithCandidate.length <= 2) &&
    (reportedSpeedMps >= 0.4 ||
      (effectiveSpeedMps >= 0.35 && effectiveSpeedMps <= 3.1));

  const candOutwardBearing =
    distFromAnchorM >= 2
      ? bearingDegShared(tracker.anchorLat, tracker.anchorLon, rawLat, rawLon)
      : null;
  const pendingAligned =
    tracker.pendingOutwardSample != null &&
    candidate.timeMs - tracker.pendingOutwardSample.timeMs <= 45_000 &&
    candOutwardBearing !== null &&
    angleDiffDegShared(
      bearingDegShared(
        tracker.anchorLat,
        tracker.anchorLon,
        tracker.pendingOutwardSample.latitude,
        tracker.pendingOutwardSample.longitude
      ),
      candOutwardBearing
    ) <= 75
      ? 1
      : 0;

  const sustainedOutwardCount =
    windowWithCandidate.filter(
      (s) =>
        haversineMetersShared(
          tracker.anchorLat as number,
          tracker.anchorLon as number,
          s.latitude,
          s.longitude
        ) >= Math.max(9.0, movementNoiseThresholdM) && s.accuracy_m <= 28
    ).length + pendingAligned;

  const sustainedWalkFromAnchor =
    !isDriving &&
    distFromAnchorM >= walkMinDistM &&
    sustainedOutwardCount >= 2 &&
    !coherence.hasBearingReversal &&
    coherence.straightnessRatio >= 0.55;

  const isTrueWalkingExcursion = crispWalkFromAnchor || sustainedWalkFromAnchor;

  const isReturningToCab =
    tracker.motionState === 'walking_away' &&
    !isDriving &&
    distFromAnchorM <= 7.5 &&
    effAcc <= (highPrecision ? 22 : 16) &&
    effectiveSpeedMps >= 0.35;

  // 2) Movement Noise Threshold + oscillatory GPS jitter rules
  const exceedsNoiseThreshold =
    distFromAnchorM > movementNoiseThresholdM &&
    (shortWindowSamples.length === 0 || windowDisplacementM > movementNoiseThresholdM);

  const belowMovementNoiseThreshold =
    tracker.motionState === 'parked' &&
    !isDriving &&
    !isTrueWalkingExcursion &&
    !exceedsNoiseThreshold;

  const deadbandM =
    highPrecision || isTrueWalkingExcursion || isReturningToCab
      ? Math.min(8, Math.max(2.5, effAcc * 0.28))
      : Math.min(18, Math.max(6.5, effAcc * 0.5));

  const insideAccuracyBlurCloud =
    !isDriving &&
    !isTrueWalkingExcursion &&
    !isReturningToCab &&
    distFromAnchorM < Math.max(movementNoiseThresholdM, effAcc * 0.85) &&
    reportedSpeedMps < 0.45;

  const oscillatoryBounce =
    !isDriving &&
    !isTrueWalkingExcursion &&
    !isReturningToCab &&
    distFromAnchorM < 32 &&
    (coherence.hasBearingReversal ||
      (windowWithCandidate.length >= 3 && coherence.straightnessRatio < 0.46));

  const isMovingNormally = highPrecision ? effectiveSpeedMps >= 0.45 : effectiveSpeedMps >= 1.1;

  if (
    !isDriving &&
    !isTrueWalkingExcursion &&
    !isReturningToCab &&
    !accuracyImproved &&
    (belowMovementNoiseThreshold ||
      insideAccuracyBlurCloud ||
      oscillatoryBounce ||
      (dtSec < 120 && !isMovingNormally && distM < deadbandM))
  ) {
    tracker.pendingOutwardSample =
      distFromAnchorM >= 9.0 && effAcc <= 28 ? sample : null;
    tracker.jitterSuppressedCount += 1;
    tracker.lastFilterReason = 'stationary_jitter';
    tracker.kalmanVn = 0;
    tracker.kalmanVe = 0;
    tracker.lastSpeedMps = 0;
    if (tracker.motionState !== 'walking_away') {
      tracker.motionState = 'parked';
      tracker.walkDistanceM = 0;
    }
    return {
      accepted: false,
      reason: 'stationary_jitter',
      distanceM: distM,
      recommendedSampleMs: 15_000,
      motionState: tracker.motionState,
      walkDistanceM: tracker.walkDistanceM,
      anchorLatitude: tracker.anchorLat,
      anchorLongitude: tracker.anchorLon,
      jitterSuppressedCount: tracker.jitterSuppressedCount,
      movementNoiseThresholdM,
      windowDisplacementM: Number(windowDisplacementM.toFixed(1)),
    };
  }

  // 3) Accepted Fix -> 2D Position+Velocity Kalman Filter with Corner Preservation
  const measuredHeading = sensorHeading ?? stepBearingDeg ?? tracker.lastHeadingDeg;
  const turnDeltaDeg =
    tracker.lastHeadingDeg !== null && stepBearingDeg !== null
      ? angleDiffDegShared(tracker.lastHeadingDeg, stepBearingDeg)
      : 0;
  const isTurn = turnDeltaDeg >= 22 && distM >= 5;

  let acceptedLat = rawLat;
  let acceptedLon = rawLon;
  let smoothed = false;
  let kalmanGain = 1;

  const kDt =
    tracker.kalmanLastMs > 0
      ? (candidate.timeMs - tracker.kalmanLastMs) / 1000
      : dtSec;

  if (
    isTrueWalkingExcursion && effAcc <= 16
  ) {
    // High-clarity foot step away from cab -> keep raw meter precision
    tracker.kalmanLat = rawLat;
    tracker.kalmanLon = rawLon;
    tracker.kalmanVn = 0;
    tracker.kalmanVe = 0;
    tracker.kalmanVarianceM2 = effAcc * effAcc;
    tracker.kalmanLastMs = candidate.timeMs;
  } else if (kDt >= 0.25 && kDt <= 25 && distM < 180) {
    const baseLat = tracker.kalmanLat;
    const baseLon = tracker.kalmanLon;
    const mLon = metersPerDegLon(baseLat);

    // Decay prior velocity aggressively on corners so Kalman tracks tight 90-deg turns cleanly
    const velDecay = isTurn ? 0.3 : Math.exp(-kDt / 8);
    const predN = tracker.kalmanVn * velDecay * kDt;
    const predE = tracker.kalmanVe * velDecay * kDt;

    const measN = (rawLat - baseLat) * 110_574;
    const measE = (rawLon - baseLon) * mLon;

    const qSigma = isTurn ? 5.8 : isDriving ? 3.2 : 1.7;
    const predVar = tracker.kalmanVarianceM2 + qSigma * qSigma * kDt;
    const measR =
      highPrecision && effAcc <= 14 ? effAcc * effAcc * 0.68 : effAcc * effAcc;

    let K = predVar / (predVar + measR);
    if (isTurn && effAcc <= 24) {
      K = Math.max(K, 0.86);
    } else if (effAcc <= 7) {
      K = Math.max(K, 0.88);
    }
    K = Math.max(0.28, Math.min(1, K));
    kalmanGain = Number(K.toFixed(2));

    const estN = predN + K * (measN - predN);
    const estE = predE + K * (measE - predE);

    acceptedLat = Number((baseLat + estN / 110_574).toFixed(7));
    acceptedLon = Number((baseLon + estE / mLon).toFixed(7));
    smoothed = K < 0.96;

    tracker.kalmanLat = acceptedLat;
    tracker.kalmanLon = acceptedLon;
    tracker.kalmanVarianceM2 = Math.max(4, (1 - K) * predVar);
    tracker.kalmanLastMs = candidate.timeMs;

    const instVn = estN / kDt;
    const instVe = estE / kDt;
    const vAlpha = Math.min(0.85, Math.max(0.35, K));
    let nextVn = tracker.kalmanVn * velDecay * (1 - vAlpha) + instVn * vAlpha;
    let nextVe = tracker.kalmanVe * velDecay * (1 - vAlpha) + instVe * vAlpha;
    const vMag = Math.hypot(nextVn, nextVe);
    if (vMag > 38) {
      nextVn = (nextVn / vMag) * 38;
      nextVe = (nextVe / vMag) * 38;
    }
    tracker.kalmanVn = nextVn;
    tracker.kalmanVe = nextVe;
  } else {
    // Re-seed Kalman directly on sparse updates (>25s gap)
    tracker.kalmanLat = rawLat;
    tracker.kalmanLon = rawLon;
    tracker.kalmanVn = 0;
    tracker.kalmanVe = 0;
    tracker.kalmanVarianceM2 = effAcc * effAcc;
    tracker.kalmanLastMs = candidate.timeMs;
  }

  const finalHeadingDeg =
    distM >= 3
      ? bearingDegShared(prev.latitude, prev.longitude, acceptedLat, acceptedLon)
      : measuredHeading;

  // Update motion state & anchor
  const acceptedDistFromAnchor = haversineMetersShared(
    tracker.anchorLat,
    tracker.anchorLon,
    acceptedLat,
    acceptedLon
  );

  if (isDriving) {
    tracker.anchorLat = acceptedLat;
    tracker.anchorLon = acceptedLon;
    tracker.anchorAccuracyM = effAcc;
    tracker.anchorSetAtMs = candidate.timeMs;
    tracker.motionState = 'driving';
    tracker.walkDistanceM = 0;
  } else if (
    isTrueWalkingExcursion ||
    (tracker.motionState === 'walking_away' && acceptedDistFromAnchor >= 8)
  ) {
    tracker.motionState = 'walking_away';
    tracker.walkDistanceM = Math.round(acceptedDistFromAnchor);
  } else if (acceptedDistFromAnchor <= 6.5) {
    tracker.motionState = 'parked';
    tracker.walkDistanceM = 0;
  } else if (distFromAnchorM >= 20 && !isDriving) {
    tracker.anchorLat = acceptedLat;
    tracker.anchorLon = acceptedLon;
    tracker.anchorAccuracyM = effAcc;
    tracker.anchorSetAtMs = candidate.timeMs;
    tracker.motionState = effectiveSpeedMps >= 1.1 ? 'driving' : 'parked';
    tracker.walkDistanceM = 0;
  }

  if (finalHeadingDeg !== null) {
    tracker.lastHeadingDeg = finalHeadingDeg;
  }
  tracker.lastSpeedMps = effectiveSpeedMps;
  tracker.pendingOutwardSample = null;
  tracker.recentRawWindow = [
    ...tracker.recentRawWindow,
    {
      latitude: acceptedLat,
      longitude: acceptedLon,
      accuracy_m: effAcc,
      speed_mps: effectiveSpeedMps,
      timeMs: candidate.timeMs,
    },
  ].slice(-5);
  tracker.lastFilterReason = null;

  return {
    accepted: true,
    latitude: acceptedLat,
    longitude: acceptedLon,
    distanceM: distM,
    smoothed,
    headingDeg: finalHeadingDeg != null ? Math.round(finalHeadingDeg) : null,
    isTurn,
    kalmanGain,
    recommendedSampleMs: chooseAdaptiveSampleMs(tracker.motionState, effectiveSpeedMps, isTurn),
    motionState: tracker.motionState,
    walkDistanceM: tracker.walkDistanceM,
    anchorLatitude: tracker.anchorLat,
    anchorLongitude: tracker.anchorLon,
    straightnessRatio: Number(coherence.straightnessRatio.toFixed(2)),
    jitterSuppressedCount: tracker.jitterSuppressedCount,
    movementNoiseThresholdM,
    windowDisplacementM: Number(windowDisplacementM.toFixed(1)),
  };
}
