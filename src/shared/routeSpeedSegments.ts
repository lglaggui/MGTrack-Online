import { haversineMetersShared, parseGpsTimestampMs } from './gpsFilter.ts';

export type SpeedBand = 'fast' | 'moderate' | 'slow' | 'stopped';

export interface SpeedPointInput {
  latitude: number;
  longitude: number;
  speed_mps?: number | null;
  recorded_at?: string | null;
}

export interface SpeedRouteSegment {
  coords: [number, number][];
  band: SpeedBand;
  color: string;
  avgKmh: number;
}

export interface RouteStopClue {
  latitude: number;
  longitude: number;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  durationLabel: string;
  isOngoing?: boolean;
  pointCount?: number;
}

export interface SpeedRouteOptions {
  asOfTimestamp?: string | null;
  areaRadiusM?: number;
}

export interface SpeedRouteData {
  segments: SpeedRouteSegment[];
  stops: RouteStopClue[];
  paceSummary: {
    currentKmh: number;
    currentBand: SpeedBand;
    avgMovingKmh: number;
    maxKmh: number;
    stopCount: number;
    totalStoppedSec: number;
  };
}

export const SPEED_BAND_META: Record<
  SpeedBand,
  { label: string; rangeLabel: string; color: string; textColor: string }
> = {
  fast: {
    label: 'Fast',
    rangeLabel: '45+ km/h',
    color: '#16a34a',
    textColor: '#15803d',
  },
  moderate: {
    label: 'Normal',
    rangeLabel: '20–44 km/h',
    color: '#0284c7',
    textColor: '#0369a1',
  },
  slow: {
    label: 'Slow',
    rangeLabel: '4–19 km/h',
    color: '#f59e0b',
    textColor: '#b45309',
  },
  stopped: {
    label: 'Stopped',
    rangeLabel: '<4 km/h',
    color: '#dc2626',
    textColor: '#dc2626',
  },
};

export const TRUCK_ROUTE_COLOR_PALETTE: Array<{ hex: string; name: string }> = [
  { hex: '#0f766e', name: 'Deep Teal' },
  { hex: '#1d4ed8', name: 'Royal Blue' },
  { hex: '#7c3aed', name: 'Violet' },
  { hex: '#be185d', name: 'Magenta' },
  { hex: '#c2410c', name: 'Burnt Orange' },
  { hex: '#0e7490', name: 'Cyan' },
  { hex: '#4338ca', name: 'Indigo' },
  { hex: '#047857', name: 'Emerald' },
  { hex: '#9f1239', name: 'Crimson' },
  { hex: '#334155', name: 'Slate' },
];

export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return null;
}

export function getDefaultTruckColor(seedKey: string | number): string {
  const str = String(seedKey || '0');
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return TRUCK_ROUTE_COLOR_PALETTE[hash % TRUCK_ROUTE_COLOR_PALETTE.length].hex;
}

export function classifyMovingSpeedKmh(kmh: number): SpeedBand {
  if (kmh < 4) return 'stopped';
  if (kmh >= 45) return 'fast';
  if (kmh >= 20) return 'moderate';
  return 'slow';
}

export function classifyCurrentState(kmh: number): SpeedBand {
  return classifyMovingSpeedKmh(kmh);
}

export function formatStopDurationShort(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`;
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h${rem}m` : `${hrs}h`;
}

export function computePointSpeedKmh(
  prev: SpeedPointInput | null,
  cur: SpeedPointInput
): number {
  if (cur.speed_mps != null && Number.isFinite(cur.speed_mps) && cur.speed_mps >= 0) {
    const reportedKmh = cur.speed_mps * 3.6;
    if (cur.speed_mps === 0) return 0;
    if (reportedKmh > 0.8 || !prev) {
      return Math.min(115, Math.round(reportedKmh));
    }
    // Explicit sub-1km/h sensor speed while near previous point stays stopped
    if (prev) {
      const distM = haversineMetersShared(prev.latitude, prev.longitude, cur.latitude, cur.longitude);
      if (distM < 45) return 0;
    }
  }
  if (!prev) return 0;

  const distM = haversineMetersShared(
    prev.latitude,
    prev.longitude,
    cur.latitude,
    cur.longitude
  );
  const tPrev = parseGpsTimestampMs(prev.recorded_at);
  const tCur = parseGpsTimestampMs(cur.recorded_at);
  if (tPrev !== null && tCur !== null && tCur > tPrev) {
    const dtSec = (tCur - tPrev) / 1000;
    if (dtSec >= 1 && dtSec <= 600) {
      return Math.min(115, Math.round((distM / dtSec) * 3.6));
    }
  }
  return 0;
}

function sqDistDeg(a: [number, number], b: [number, number]): number {
  const dLat = a[0] - b[0];
  const dLon = a[1] - b[1];
  return dLat * dLat + dLon * dLon;
}

function formatTimestampManila(ms: number): string {
  const manila = new Date(ms + 8 * 3600_000);
  const y = manila.getUTCFullYear();
  const m = String(manila.getUTCMonth() + 1).padStart(2, '0');
  const d = String(manila.getUTCDate()).padStart(2, '0');
  const hh = String(manila.getUTCHours()).padStart(2, '0');
  const mm = String(manila.getUTCMinutes()).padStart(2, '0');
  const ss = String(manila.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}

/**
 * Splits a route (raw GPS breadcrumbs and optional OSRM road-snapped polyline) into
 * Fast / Normal / Slow / Stopped color-coded outer segments plus prominent Stop pins.
 *
 * Continuous stop rules:
 * - A stop remains 1 continuous stop while the unit stays inside the local stop area
 *   (default 65m radius) even if brief speed noise or walking occurs around the vehicle.
 * - Stop duration accounts for stationary time spent at the anchor prior to the first
 *   departing fix (or up to `asOfTimestamp` when currently parked).
 */
export function buildSpeedRouteData(
  rawPoints: SpeedPointInput[],
  snappedCoords?: [number, number][] | null,
  options: SpeedRouteOptions = {}
): SpeedRouteData {
  const empty: SpeedRouteData = {
    segments: [],
    stops: [],
    paceSummary: {
      currentKmh: 0,
      currentBand: 'stopped',
      avgMovingKmh: 0,
      maxKmh: 0,
      stopCount: 0,
      totalStoppedSec: 0,
    },
  };
  if (rawPoints.length === 0) return empty;

  const areaRadiusM = options.areaRadiusM ?? 65;
  const sorted = [...rawPoints].sort((a, b) => {
    const ta = a.recorded_at || '';
    const tb = b.recorded_at || '';
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  });

  const speedsKmh: number[] = [];
  let movingSum = 0;
  let movingCount = 0;
  let maxKmh = 0;

  for (let i = 0; i < sorted.length; i++) {
    const kmh = computePointSpeedKmh(i > 0 ? sorted[i - 1] : null, sorted[i]);
    speedsKmh.push(kmh);
    if (kmh > maxKmh) maxKmh = kmh;
    if (kmh >= 4) {
      movingSum += kmh;
      movingCount++;
    }
  }

  interface InternalStopCluster extends RouteStopClue {
    startIdx: number;
    endIdx: number;
    startMs: number | null;
    endMs: number | null;
  }

  const rawClusters: InternalStopCluster[] = [];
  let clusterStartIdx: number | null = null;

  const finalizeCluster = (startIdx: number, endIdx: number) => {
    const first = sorted[startIdx];
    const last = sorted[endIdx];
    const t0 = parseGpsTimestampMs(first.recorded_at);
    const t1 = parseGpsTimestampMs(last.recorded_at);

    let effectiveEndMs = t1;
    let endedAtLabel = last.recorded_at || '';
    const isOngoing = endIdx === sorted.length - 1 && speedsKmh[endIdx] < 4;

    if (isOngoing && t1 !== null && options.asOfTimestamp) {
      const tAsOf = parseGpsTimestampMs(options.asOfTimestamp);
      if (tAsOf !== null && tAsOf > t1 && tAsOf - t1 <= 8 * 3600_000) {
        effectiveEndMs = tAsOf;
        endedAtLabel = options.asOfTimestamp;
      }
    } else if (endIdx + 1 < sorted.length && t1 !== null) {
      // Estimate true departure moment when stationary jitter filtering suppressed intermediate points
      const nextPt = sorted[endIdx + 1];
      const tNext = parseGpsTimestampMs(nextPt.recorded_at);
      if (tNext !== null && tNext > t1) {
        const gapSec = (tNext - t1) / 1000;
        const distToNextM = haversineMetersShared(
          last.latitude,
          last.longitude,
          nextPt.latitude,
          nextPt.longitude
        );
        const departMps = Math.max(4.5, (speedsKmh[endIdx + 1] || 18) / 3.6);
        const travelSec = Math.min(gapSec, Math.round(distToNextM / departMps));
        // Only credit stationary dwell when the next point is a plausible pull-out (not a multi-hour GPS outage)
        if (distToNextM <= 600 || travelSec <= 180) {
          const departureMs = Math.max(t1, tNext - travelSec * 1000);
          if (departureMs > t1) {
            effectiveEndMs = departureMs;
            endedAtLabel = formatTimestampManila(departureMs);
          }
        }
      }
    }

    const rawDurationSec =
      t0 !== null && effectiveEndMs !== null && effectiveEndMs >= t0
        ? Math.round((effectiveEndMs - t0) / 1000)
        : (endIdx - startIdx) * 15;

    const isExplicitStopPoint =
      startIdx > 0 &&
      sorted[startIdx].speed_mps != null &&
      sorted[startIdx].speed_mps === 0;

    if (rawDurationSec < 25 && endIdx - startIdx < 1 && !isExplicitStopPoint && !isOngoing) {
      return;
    }

    let latSum = 0;
    let lonSum = 0;
    const count = endIdx - startIdx + 1;
    for (let k = startIdx; k <= endIdx; k++) {
      latSum += sorted[k].latitude;
      lonSum += sorted[k].longitude;
    }

    let effectiveDurationSec = rawDurationSec;
    if (effectiveDurationSec === 0 && isExplicitStopPoint) {
      effectiveDurationSec = 45;
    }
    if (isOngoing && effectiveDurationSec < 25) {
      return;
    }

    const displaySec = Math.max(25, effectiveDurationSec);
    rawClusters.push({
      startIdx,
      endIdx,
      startMs: t0,
      endMs: effectiveEndMs,
      latitude: Number((latSum / count).toFixed(6)),
      longitude: Number((lonSum / count).toFixed(6)),
      startedAt: first.recorded_at || '',
      endedAt: endedAtLabel,
      durationSec: displaySec,
      durationLabel: formatStopDurationShort(displaySec),
      isOngoing,
      pointCount: count,
    });
  };

  for (let i = 0; i < sorted.length; i++) {
    const isSlowOrIdle = speedsKmh[i] < 4;
    if (clusterStartIdx === null) {
      if (isSlowOrIdle) {
        clusterStartIdx = i;
      } else if (i + 1 < sorted.length) {
        // Detect parked dwell when the arrival fix still had moving speed and stationary jitter suppressed intermediate fixes
        const tCur = parseGpsTimestampMs(sorted[i].recorded_at);
        const tNext = parseGpsTimestampMs(sorted[i + 1].recorded_at);
        if (tCur !== null && tNext !== null && tNext > tCur) {
          const gapSec = (tNext - tCur) / 1000;
          const distToNextM = haversineMetersShared(
            sorted[i].latitude,
            sorted[i].longitude,
            sorted[i + 1].latitude,
            sorted[i + 1].longitude
          );
          const departMps = Math.max(4.5, (speedsKmh[i + 1] || 18) / 3.6);
          const travelSec = Math.min(gapSec, Math.round(distToNextM / departMps));
          const impliedKmh = (distToNextM / gapSec) * 3.6;
          if (
            gapSec >= 45 &&
            distToNextM <= 600 &&
            impliedKmh < 4 &&
            gapSec - travelSec >= 35
          ) {
            const departureMs = Math.max(tCur, tNext - travelSec * 1000);
            const dwellSec = Math.round((departureMs - tCur) / 1000);
            if (dwellSec >= 35) {
              rawClusters.push({
                startIdx: i,
                endIdx: i,
                startMs: tCur,
                endMs: departureMs,
                latitude: Number(sorted[i].latitude.toFixed(6)),
                longitude: Number(sorted[i].longitude.toFixed(6)),
                startedAt: sorted[i].recorded_at || '',
                endedAt: formatTimestampManila(departureMs),
                durationSec: dwellSec,
                durationLabel: formatStopDurationShort(dwellSec),
                isOngoing: false,
                pointCount: 1,
              });
            }
          }
        }
      } else if (options.asOfTimestamp) {
        // Tail arrival point still parked up to asOfTimestamp while jitter filter holds position
        const tCur = parseGpsTimestampMs(sorted[i].recorded_at);
        const tAsOf = parseGpsTimestampMs(options.asOfTimestamp);
        if (tCur !== null && tAsOf !== null && tAsOf - tCur >= 45_000 && tAsOf - tCur <= 8 * 3600_000) {
          const dwellSec = Math.round((tAsOf - tCur) / 1000);
          rawClusters.push({
            startIdx: i,
            endIdx: i,
            startMs: tCur,
            endMs: tAsOf,
            latitude: Number(sorted[i].latitude.toFixed(6)),
            longitude: Number(sorted[i].longitude.toFixed(6)),
            startedAt: sorted[i].recorded_at || '',
            endedAt: options.asOfTimestamp,
            durationSec: dwellSec,
            durationLabel: formatStopDurationShort(dwellSec),
            isOngoing: true,
            pointCount: 1,
          });
        }
      }
    } else {
      const anchor = sorted[clusterStartIdx];
      const distFromAnchor = haversineMetersShared(
        anchor.latitude,
        anchor.longitude,
        sorted[i].latitude,
        sorted[i].longitude
      );

      // Remain in the same continuous stop while inside the stop area unless genuinely driving away
      let trulyDeparted = distFromAnchor > areaRadiusM;
      if (!trulyDeparted && !isSlowOrIdle) {
        if (speedsKmh[i] >= 12) {
          // Only treat >= 12 km/h inside the radius as departure if subsequent point actually exits the area
          const nextPt = i + 1 < sorted.length ? sorted[i + 1] : null;
          if (nextPt) {
            const nextDist = haversineMetersShared(
              anchor.latitude,
              anchor.longitude,
              nextPt.latitude,
              nextPt.longitude
            );
            if (nextDist > areaRadiusM || speedsKmh[i + 1] >= 12) {
              trulyDeparted = true;
            }
          } else {
            trulyDeparted = true;
          }
        }
      }

      if (trulyDeparted) {
        finalizeCluster(clusterStartIdx, i - 1);
        clusterStartIdx = isSlowOrIdle ? i : null;
      }
    }
  }
  if (clusterStartIdx !== null) {
    finalizeCluster(clusterStartIdx, sorted.length - 1);
  }

  // Merge consecutive stop clusters in the same area when the user did not actually move away (> 80m excursion)
  const mergedInternal: InternalStopCluster[] = [];
  for (const cl of rawClusters) {
    const prev = mergedInternal.length > 0 ? mergedInternal[mergedInternal.length - 1] : null;
    if (prev) {
      const centroidDist = haversineMetersShared(
        prev.latitude,
        prev.longitude,
        cl.latitude,
        cl.longitude
      );
      let leftAreaBetween = false;
      if (centroidDist <= areaRadiusM) {
        for (let k = prev.endIdx + 1; k < cl.startIdx; k++) {
          const d = haversineMetersShared(
            prev.latitude,
            prev.longitude,
            sorted[k].latitude,
            sorted[k].longitude
          );
          if (d > areaRadiusM + 15) {
            leftAreaBetween = true;
            break;
          }
        }
      } else {
        leftAreaBetween = true;
      }

      if (!leftAreaBetween) {
        const mergedEndMs = cl.endMs ?? prev.endMs;
        const mergedSec =
          prev.startMs !== null && mergedEndMs !== null && mergedEndMs >= prev.startMs
            ? Math.max(25, Math.round((mergedEndMs - prev.startMs) / 1000))
            : prev.durationSec + cl.durationSec;
        prev.endIdx = cl.endIdx;
        prev.endMs = mergedEndMs;
        prev.endedAt = cl.endedAt || prev.endedAt;
        prev.durationSec = mergedSec;
        prev.durationLabel = formatStopDurationShort(mergedSec);
        prev.isOngoing = Boolean(cl.isOngoing);
        prev.pointCount = (prev.pointCount ?? 1) + (cl.pointCount ?? 1);
        continue;
      }
    }
    mergedInternal.push({ ...cl });
  }

  const stops: RouteStopClue[] = mergedInternal.map(
    ({ startIdx: _s, endIdx: _e, startMs: _sm, endMs: _em, ...rest }) => rest
  );

  const totalStoppedSec = stops.reduce((s, st) => s + st.durationSec, 0);
  const currentKmh = speedsKmh[speedsKmh.length - 1] ?? 0;

  // Choose polyline vertices (prefer road-snapped coords when available)
  const polyCoords: [number, number][] =
    snappedCoords && snappedCoords.length >= 2
      ? snappedCoords
      : sorted.map((p) => [p.latitude, p.longitude] as [number, number]);

  const segments: SpeedRouteSegment[] = [];
  if (polyCoords.length >= 2) {
    let rawCursor = 0;
    const edgeBands: { band: SpeedBand; kmh: number }[] = [];

    if (snappedCoords && snappedCoords.length >= 2) {
      // Map each snapped vertex monotonically onto the closest chronological GPS breadcrumb
      const rawCoords: [number, number][] = sorted.map((p) => [p.latitude, p.longitude]);
      for (let i = 0; i < polyCoords.length - 1; i++) {
        const mid: [number, number] = [
          (polyCoords[i][0] + polyCoords[i + 1][0]) / 2,
          (polyCoords[i][1] + polyCoords[i + 1][1]) / 2,
        ];
        let bestIdx = rawCursor;
        let bestD = sqDistDeg(mid, rawCoords[rawCursor]);
        const lookaheadLimit = Math.min(rawCoords.length - 1, rawCursor + 12);
        for (let r = rawCursor + 1; r <= lookaheadLimit; r++) {
          const d = sqDistDeg(mid, rawCoords[r]);
          if (d <= bestD) {
            bestD = d;
            bestIdx = r;
          }
        }
        rawCursor = bestIdx;
        const kmh = speedsKmh[bestIdx] ?? currentKmh;
        edgeBands.push({ band: classifyMovingSpeedKmh(kmh), kmh });
      }
    } else {
      for (let i = 0; i < sorted.length - 1; i++) {
        const minKmh = Math.min(speedsKmh[i], speedsKmh[i + 1]);
        const maxSegKmh = Math.max(speedsKmh[i], speedsKmh[i + 1]);
        const distM = haversineMetersShared(
          sorted[i].latitude,
          sorted[i].longitude,
          sorted[i + 1].latitude,
          sorted[i + 1].longitude
        );
        const kmh = minKmh < 4 && distM < 45 ? minKmh : maxSegKmh;
        edgeBands.push({ band: classifyMovingSpeedKmh(kmh), kmh });
      }
    }

    // Merge contiguous edges sharing the same speed band
    let curBand = edgeBands[0].band;
    let curCoords: [number, number][] = [polyCoords[0], polyCoords[1]];
    let kmhSum = edgeBands[0].kmh;
    let kmhCount = 1;

    for (let i = 1; i < edgeBands.length; i++) {
      const eb = edgeBands[i];
      if (eb.band === curBand) {
        curCoords.push(polyCoords[i + 1]);
        kmhSum += eb.kmh;
        kmhCount++;
      } else {
        segments.push({
          coords: curCoords,
          band: curBand,
          color: SPEED_BAND_META[curBand].color,
          avgKmh: Math.round(kmhSum / kmhCount),
        });
        curBand = eb.band;
        curCoords = [polyCoords[i], polyCoords[i + 1]];
        kmhSum = eb.kmh;
        kmhCount = 1;
      }
    }
    segments.push({
      coords: curCoords,
      band: curBand,
      color: SPEED_BAND_META[curBand].color,
      avgKmh: Math.round(kmhSum / kmhCount),
    });
  }

  return {
    segments,
    stops,
    paceSummary: {
      currentKmh,
      currentBand: classifyCurrentState(currentKmh),
      avgMovingKmh: movingCount > 0 ? Math.round(movingSum / movingCount) : 0,
      maxKmh,
      stopCount: stops.length,
      totalStoppedSec,
    },
  };
}
