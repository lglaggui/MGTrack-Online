import { bearingDegShared } from '../shared/gpsFilter.ts';
import type { RoadRouteResult, RoadStepInstruction } from '../shared/types.ts';
import { haversineMeters } from './geofencing.ts';

const routeCache = new Map<string, RoadRouteResult>();
const MAX_CACHE_SIZE = 400;

export interface RawTracePoint {
  latitude: number;
  longitude: number;
  accuracy_m?: number | null;
  speed_mps?: number | null;
  heading_deg?: number | null;
  recorded_at?: string | null;
}

export function computePolylineDistanceM(coords: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  return Math.round(total);
}

/**
 * Shortest distance in meters from a point (lat, lon) to a polyline of [lat, lon] pairs.
 */
export function pointToPolylineMeters(
  lat: number,
  lon: number,
  coords: [number, number][]
): number {
  if (coords.length === 0) return Number.POSITIVE_INFINITY;
  if (coords.length === 1) return haversineMeters(lat, lon, coords[0][0], coords[0][1]);

  const cosLat = Math.cos((lat * Math.PI) / 180);
  const toXY = (pLat: number, pLon: number): [number, number] => [
    (pLon - lon) * 111_320 * cosLat,
    (pLat - lat) * 110_574,
  ];

  let bestSq = Number.POSITIVE_INFINITY;
  for (let i = 1; i < coords.length; i++) {
    const [ax, ay] = toXY(coords[i - 1][0], coords[i - 1][1]);
    const [bx, by] = toXY(coords[i][0], coords[i][1]);
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0.01) {
      t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
    }
    const px = ax + t * dx;
    const py = ay + t * dy;
    const distSq = px * px + py * py;
    if (distSq < bestSq) bestSq = distSq;
  }
  return Math.round(Math.sqrt(bestSq));
}

function perpendicularDistMeters(
  pt: RawTracePoint,
  a: RawTracePoint,
  b: RawTracePoint
): number {
  const cosLat = Math.cos((a.latitude * Math.PI) / 180);
  const toXY = (p: RawTracePoint): [number, number] => [
    (p.longitude - a.longitude) * 111_320 * cosLat,
    (p.latitude - a.latitude) * 110_574,
  ];
  const [px, py] = toXY(pt);
  const [bx, by] = toXY(b);
  const lenSq = bx * bx + by * by;
  if (lenSq <= 0.01) return Math.hypot(px, py);
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
  return Math.hypot(px - t * bx, py - t * by);
}

/**
 * Corner-preserving Ramer-Douglas-Peucker simplification keeping exact road turns
 * and roundabouts intact while thinning straight highway segments.
 */
function simplifyTraceRDP(
  pts: RawTracePoint[],
  epsilonM: number,
  maxPoints: number
): RawTracePoint[] {
  if (pts.length <= maxPoints || pts.length <= 2) return pts;

  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;
    let maxDist = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const d = perpendicularDistMeters(pts[i], pts[start], pts[end]);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    if (maxIdx !== -1 && maxDist > epsilonM) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  let simplified = pts.filter((_, idx) => keep[idx] === 1);
  if (simplified.length <= maxPoints) return simplified;

  // If still slightly above maxPoints, re-run with wider epsilon before uniform cap
  if (epsilonM < 28) {
    simplified = simplifyTraceRDP(simplified, epsilonM * 1.9, maxPoints);
    if (simplified.length <= maxPoints) return simplified;
  }

  const capped: RawTracePoint[] = [simplified[0]];
  const step = (simplified.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    capped.push(simplified[Math.round(i * step)]);
  }
  capped.push(simplified[simplified.length - 1]);
  return capped;
}

function parseEpochSeconds(ts: string | null | undefined): number | null {
  if (!ts) return null;
  const iso = ts.includes('T') ? ts : `${ts.replace(' ', 'T')}+08:00`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/**
 * Filters GPS noise spikes (> 135 km/h implied teleportation or coarse cell/IP accuracy > 90 m)
 * while preserving corners via Ramer-Douglas-Peucker simplification and keeping 3.5 m walking/yard resolution.
 */
export function cleanGpsTrace(
  pts: RawTracePoint[],
  maxPoints = 220,
  minSpacingM = 3.5
): RawTracePoint[] {
  const finitePts = pts.filter(
    (p) =>
      Number.isFinite(p.latitude) &&
      Number.isFinite(p.longitude) &&
      Math.abs(p.latitude) <= 90 &&
      Math.abs(p.longitude) <= 180 &&
      !(Math.abs(p.latitude) < 0.0001 && Math.abs(p.longitude) < 0.0001)
  );
  if (finitePts.length <= 1) return finitePts;

  const sorted = [...finitePts].sort((a, b) => {
    const ta = parseEpochSeconds(a.recorded_at);
    const tb = parseEpochSeconds(b.recorded_at);
    if (ta !== null && tb !== null && ta !== tb) return ta - tb;
    return 0;
  });

  const tight = sorted.filter((p) => p.accuracy_m == null || p.accuracy_m <= 85);
  const valid =
    tight.length >= 2
      ? tight
      : sorted.filter((p) => p.accuracy_m == null || p.accuracy_m <= 150);
  if (valid.length <= 1) return valid;

  const cleaned: RawTracePoint[] = [valid[0]];
  for (let i = 1; i < valid.length; i++) {
    const cur = valid[i];
    const prev = cleaned[cleaned.length - 1];
    const dist = haversineMeters(prev.latitude, prev.longitude, cur.latitude, cur.longitude);
    const tPrev = parseEpochSeconds(prev.recorded_at);
    const tCur = parseEpochSeconds(cur.recorded_at);
    if (tPrev !== null && tCur !== null && tCur > tPrev) {
      const speedKmh = (dist / (tCur - tPrev)) * 3.6;
      if (dist > 280 && speedKmh > 135) {
        continue;
      }
    }
    if (dist >= minSpacingM || i === valid.length - 1) {
      cleaned.push(cur);
    }
  }

  if (cleaned.length <= maxPoints) return cleaned;
  return simplifyTraceRDP(cleaned, 7, maxPoints);
}

/**
 * Finds contiguous GPS breadcrumb segments that venture >16 m off the road-snapped polyline
 * (e.g., private customer compounds, unpaved off-road paths, or walking paths up to buildings).
 */
export function extractOffRoadSpurs(
  cleanedPts: RawTracePoint[],
  snappedCoords: [number, number][],
  thresholdM = 16
): [number, number][][] {
  if (cleanedPts.length < 2 || snappedCoords.length < 2) return [];
  const spurs: [number, number][][] = [];
  let activeSpur: [number, number][] = [];

  for (let i = 0; i < cleanedPts.length; i++) {
    const pt = cleanedPts[i];
    const distOffRoad = pointToPolylineMeters(pt.latitude, pt.longitude, snappedCoords);
    if (distOffRoad > thresholdM) {
      if (activeSpur.length === 0 && i > 0) {
        activeSpur.push([cleanedPts[i - 1].latitude, cleanedPts[i - 1].longitude]);
      }
      activeSpur.push([pt.latitude, pt.longitude]);
    } else if (activeSpur.length > 0) {
      activeSpur.push([pt.latitude, pt.longitude]);
      if (activeSpur.length >= 2) {
        spurs.push(activeSpur);
      }
      activeSpur = [];
    }
  }
  if (activeSpur.length >= 2) {
    spurs.push(activeSpur);
  }
  return spurs;
}

function setCache(key: string, result: RoadRouteResult): void {
  if (routeCache.size >= MAX_CACHE_SIZE) {
    const firstKey = routeCache.keys().next().value;
    if (firstKey) routeCache.delete(firstKey);
  }
  routeCache.set(key, result);
}

function appendDedupedCoords(target: [number, number][], incoming: [number, number][]): void {
  for (const [lat, lon] of incoming) {
    const last = target[target.length - 1];
    if (!last || Math.abs(last[0] - lat) > 1e-6 || Math.abs(last[1] - lon) > 1e-6) {
      target.push([lat, lon]);
    }
  }
}

async function matchOsrmChunk(chunk: RawTracePoint[]): Promise<{
  coordinates: [number, number][];
  distance_m: number;
  duration_s: number;
  confidence: number;
  method: 'osrm_match' | 'osrm_route';
} | null> {
  if (chunk.length < 2) return null;
  const coordParam = chunk.map((p) => `${p.longitude},${p.latitude}`).join(';');
  const radiusParam = chunk
    .map((p) => Math.max(12, Math.min(42, Math.round(p.accuracy_m ?? 22))))
    .join(';');

  // Directional bearings prevent snapping onto wrong side of divided highways / frontage roads
  const bearingsParam = chunk
    .map((p, idx) => {
      if (p.heading_deg != null && Number.isFinite(p.heading_deg) && p.heading_deg >= 0) {
        if ((p.speed_mps ?? 0) >= 1.8) {
          return `${Math.round(((p.heading_deg % 360) + 360) % 360)},40`;
        }
      }
      if (idx > 0) {
        const prev = chunk[idx - 1];
        const distM = haversineMeters(prev.latitude, prev.longitude, p.latitude, p.longitude);
        const tPrev = parseEpochSeconds(prev.recorded_at);
        const tCur = parseEpochSeconds(p.recorded_at);
        const dt = tPrev !== null && tCur !== null ? tCur - tPrev : 10;
        if (distM >= 10 && dt > 0 && dt <= 45) {
          const deg = Math.round(
            bearingDegShared(prev.latitude, prev.longitude, p.latitude, p.longitude)
          );
          return `${deg},42`;
        }
      }
      return '';
    })
    .join(';');

  try {
    const matchParams = new URLSearchParams({
      overview: 'full',
      geometries: 'geojson',
      gaps: 'split',
      tidy: 'true',
      radiuses: radiusParam,
    });
    if (bearingsParam.replace(/;/g, '').length > 0) {
      matchParams.set('bearings', bearingsParam);
    }
    const epochs = chunk.map((p) => parseEpochSeconds(p.recorded_at));
    if (epochs.every((t, idx) => t !== null && (idx === 0 || t > (epochs[idx - 1] as number)))) {
      matchParams.set('timestamps', epochs.join(';'));
    }

    const matchUrl = `https://router.project-osrm.org/match/v1/driving/${coordParam}?${matchParams.toString()}`;
    const resp = await fetch(matchUrl, {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const json = (await resp.json()) as {
        code?: string;
        matchings?: Array<{
          distance?: number;
          duration?: number;
          confidence?: number;
          geometry?: { coordinates?: [number, number][] };
        }>;
      };
      if (json.code === 'Ok' && Array.isArray(json.matchings) && json.matchings.length > 0) {
        const stitched: [number, number][] = [];
        let totalDist = 0;
        let totalDur = 0;
        let confSum = 0;
        for (const leg of json.matchings) {
          const coords = (leg.geometry?.coordinates || []).map(
            ([lon, lat]) => [lat, lon] as [number, number]
          );
          appendDedupedCoords(stitched, coords);
          totalDist += leg.distance ?? 0;
          totalDur += leg.duration ?? 0;
          confSum += leg.confidence ?? 0.88;
        }
        if (stitched.length >= 2) {
          return {
            coordinates: stitched,
            distance_m: Math.round(totalDist || computePolylineDistanceM(stitched)),
            duration_s: Math.round(totalDur),
            confidence: Number((confSum / json.matchings.length).toFixed(2)),
            method: 'osrm_match',
          };
        }
      }
    }
  } catch {
    // Fall back to /route for this chunk
  }

  // Fallback: OSRM /route/v1/driving
  const routePts = chunk.length > 42 ? simplifyTraceRDP(chunk, 12, 42) : chunk;
  const routeCoordParam = routePts.map((p) => `${p.longitude},${p.latitude}`).join(';');
  try {
    const routeUrl = `https://router.project-osrm.org/route/v1/driving/${routeCoordParam}?overview=full&geometries=geojson&continue_straight=false`;
    const resp = await fetch(routeUrl, {
      signal: AbortSignal.timeout(3500),
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const json = (await resp.json()) as {
        code?: string;
        routes?: Array<{
          distance?: number;
          duration?: number;
          geometry?: { coordinates?: [number, number][] };
        }>;
      };
      const route = json.routes?.[0];
      const osrmCoords = route?.geometry?.coordinates;
      if (json.code === 'Ok' && Array.isArray(osrmCoords) && osrmCoords.length >= 2) {
        const latLngCoords: [number, number][] = osrmCoords.map(([lon, lat]) => [lat, lon]);
        return {
          coordinates: latLngCoords,
          distance_m: Math.round(route?.distance ?? computePolylineDistanceM(latLngCoords)),
          duration_s: Math.round(route?.duration ?? 0),
          confidence: 0.78,
          method: 'osrm_route',
        };
      }
    }
  } catch {
    // Offline fallback handled by caller
  }
  return null;
}

/**
 * Snaps recorded GPS breadcrumbs to exact roads using multi-window overlapping OSRM HMM Map Matching
 * (/match/v1/driving with directional bearings + dynamic radiuses + RDP corner preservation),
 * gracefully falling back to OSRM /route/v1/driving or cleaned breadcrumbs when offline.
 */
export async function snapPointsToRoad(points: RawTracePoint[]): Promise<RoadRouteResult> {
  const fullTrace = cleanGpsTrace(points, 420, 3.5);
  const rawCoords: [number, number][] = fullTrace.map((p) => [p.latitude, p.longitude]);

  if (rawCoords.length < 2) {
    return {
      coordinates: rawCoords,
      distance_m: 0,
      duration_s: 0,
      snapped: false,
      method: 'gps_filtered',
      off_road_spurs: [],
    };
  }

  const cacheKey =
    'match2:' +
    fullTrace.map((p) => `${p.latitude.toFixed(5)},${p.longitude.toFixed(5)}`).join(';');
  const cached = routeCache.get(cacheKey);
  if (cached) return cached;

  const CHUNK_SIZE = 85;
  const OVERLAP = 6;
  const chunks: RawTracePoint[][] = [];
  if (fullTrace.length <= CHUNK_SIZE) {
    chunks.push(fullTrace);
  } else {
    for (let start = 0; start < fullTrace.length; start += CHUNK_SIZE - OVERLAP) {
      const slice = fullTrace.slice(start, start + CHUNK_SIZE);
      if (slice.length >= 2) chunks.push(slice);
      if (start + CHUNK_SIZE >= fullTrace.length) break;
    }
  }

  const chunkResults = await Promise.all(chunks.map((c) => matchOsrmChunk(c)));
  const stitched: [number, number][] = [];
  let totalDist = 0;
  let totalDur = 0;
  let confSum = 0;
  let snappedChunkCount = 0;
  let primaryMethod: 'osrm_match' | 'osrm_route' = 'osrm_match';

  chunkResults.forEach((res, idx) => {
    if (res && res.coordinates.length >= 2) {
      appendDedupedCoords(stitched, res.coordinates);
      totalDist += res.distance_m;
      totalDur += res.duration_s;
      confSum += res.confidence;
      snappedChunkCount++;
      if (res.method === 'osrm_route') primaryMethod = 'osrm_route';
    } else {
      // Preserve offline/unmatched chunk coordinates seamlessly instead of cutting the line
      const fallbackChunk = chunks[idx].map((p) => [p.latitude, p.longitude] as [number, number]);
      appendDedupedCoords(stitched, fallbackChunk);
      totalDist += computePolylineDistanceM(fallbackChunk);
    }
  });

  if (snappedChunkCount > 0 && stitched.length >= 2) {
    const result: RoadRouteResult = {
      coordinates: stitched,
      distance_m: computePolylineDistanceM(stitched) || Math.round(totalDist),
      duration_s: Math.round(totalDur),
      snapped: true,
      method: primaryMethod,
      confidence: Number((confSum / snappedChunkCount).toFixed(2)),
      off_road_spurs: extractOffRoadSpurs(fullTrace, stitched, 16),
    };
    setCache(cacheKey, result);
    return result;
  }

  return {
    coordinates: rawCoords,
    distance_m: computePolylineDistanceM(rawCoords),
    duration_s: 0,
    snapped: false,
    method: 'gps_filtered',
    off_road_spurs: [],
  };
}

function formatManeuver(step: {
  name?: string;
  maneuver?: { type?: string; modifier?: string; location?: [number, number] };
  distance?: number;
}): string {
  const t = step.maneuver?.type || 'continue';
  const mod = step.maneuver?.modifier ? `${step.maneuver.modifier} ` : '';
  const road = step.name?.trim() ? `onto ${step.name.trim()}` : '';
  if (t === 'depart') return `Depart ${road || 'from start'}`.trim();
  if (t === 'arrive') return 'Arrive at destination';
  if (t === 'roundabout' || t === 'rotary') return `Take roundabout ${road}`.trim();
  return `${t.charAt(0).toUpperCase() + t.slice(1)} ${mod}${road}`.replace(/\s+/g, ' ').trim();
}

/**
 * Computes planned turn-by-turn road route from origin through ordered delivery stops (and back).
 * Designed to be saved locally on phones for offline turn-by-turn navigation & corridor checks.
 */
export async function computePlannedRoadRoute(
  waypoints: Array<{ latitude: number; longitude: number; label?: string }>
): Promise<RoadRouteResult> {
  const valid = waypoints.filter(
    (w) => Number.isFinite(w.latitude) && Number.isFinite(w.longitude)
  );
  const rawCoords: [number, number][] = valid.map((w) => [w.latitude, w.longitude]);
  if (rawCoords.length < 2) {
    return {
      coordinates: rawCoords,
      distance_m: 0,
      duration_s: 0,
      snapped: false,
      method: 'gps_filtered',
      steps: [],
    };
  }

  const cacheKey =
    'plan:' + valid.map((p) => `${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`).join(';');
  const cached = routeCache.get(cacheKey);
  if (cached) return cached;

  const coordStr = valid.map((p) => `${p.longitude},${p.latitude}`).join(';');
  const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson&steps=true&continue_straight=true`;

  try {
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(4500),
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const json = (await resp.json()) as {
        code?: string;
        routes?: Array<{
          distance?: number;
          duration?: number;
          geometry?: { coordinates?: [number, number][] };
          legs?: Array<{
            steps?: Array<{
              name?: string;
              distance?: number;
              duration?: number;
              maneuver?: { type?: string; modifier?: string; location?: [number, number] };
            }>;
          }>;
        }>;
      };
      const route = json.routes?.[0];
      const osrmCoords = route?.geometry?.coordinates;
      if (json.code === 'Ok' && Array.isArray(osrmCoords) && osrmCoords.length >= 2) {
        const latLngCoords: [number, number][] = osrmCoords.map(([lon, lat]) => [lat, lon]);
        const steps: RoadStepInstruction[] = [];
        for (const leg of route?.legs || []) {
          for (const st of leg.steps || []) {
            const loc = st.maneuver?.location;
            if (!loc) continue;
            steps.push({
              instruction: formatManeuver(st),
              road_name: st.name?.trim() || 'Highway / Local Road',
              distance_m: Math.round(st.distance ?? 0),
              duration_s: Math.round(st.duration ?? 0),
              latitude: loc[1],
              longitude: loc[0],
            });
          }
        }
        const result: RoadRouteResult = {
          coordinates: latLngCoords,
          distance_m: Math.round(route?.distance ?? computePolylineDistanceM(latLngCoords)),
          duration_s: Math.round(route?.duration ?? 0),
          snapped: true,
          method: 'osrm_route',
          steps: steps.slice(0, 120),
        };
        setCache(cacheKey, result);
        return result;
      }
    }
  } catch {
    // Offline fallback
  }

  return {
    coordinates: rawCoords,
    distance_m: computePolylineDistanceM(rawCoords),
    duration_s: 0,
    snapped: false,
    method: 'gps_filtered',
    steps: valid.slice(1).map((w, idx) => ({
      instruction: `Proceed toward ${w.label || `Stop ${idx + 1}`}`,
      road_name: w.label || 'Assigned Corridor',
      distance_m: Math.round(
        haversineMeters(valid[idx].latitude, valid[idx].longitude, w.latitude, w.longitude)
      ),
      duration_s: 0,
      latitude: w.latitude,
      longitude: w.longitude,
    })),
  };
}

/**
 * Computes shortest visit order starting from origin using OSRM driving duration matrix
 * (falling back cleanly to Haversine greedy nearest-neighbor when offline).
 */
export async function computeOptimizedStopOrder<
  T extends { id: number; latitude: number | null; longitude: number | null }
>(
  origin: { latitude: number; longitude: number },
  stops: T[]
): Promise<{ ordered: T[]; total_distance_m: number; snapped: boolean }> {
  const withCoords = stops.filter(
    (s) =>
      s.latitude != null &&
      s.longitude != null &&
      Number.isFinite(s.latitude) &&
      Number.isFinite(s.longitude)
  );
  const withoutCoords = stops.filter(
    (s) =>
      s.latitude == null ||
      s.longitude == null ||
      !Number.isFinite(s.latitude) ||
      !Number.isFinite(s.longitude)
  );

  if (withCoords.length <= 1) {
    return {
      ordered: [...withCoords, ...withoutCoords],
      total_distance_m:
        withCoords.length === 1
          ? Math.round(
              haversineMeters(
                origin.latitude,
                origin.longitude,
                withCoords[0].latitude as number,
                withCoords[0].longitude as number
              )
            )
          : 0,
      snapped: false,
    };
  }

  let distancesMatrix: number[][] | null = null;
  if (withCoords.length <= 24) {
    try {
      const allPts = [
        { latitude: origin.latitude, longitude: origin.longitude },
        ...withCoords.map((s) => ({
          latitude: s.latitude as number,
          longitude: s.longitude as number,
        })),
      ];
      const coordsStr = allPts.map((p) => `${p.longitude},${p.latitude}`).join(';');
      const url = `https://router.project-osrm.org/table/v1/driving/${coordsStr}?annotations=distance`;
      const resp = await fetch(url, {
        signal: AbortSignal.timeout(3500),
        headers: { Accept: 'application/json' },
      });
      if (resp.ok) {
        const data = (await resp.json()) as { code?: string; distances?: number[][] };
        if (data.code === 'Ok' && Array.isArray(data.distances)) {
          distancesMatrix = data.distances;
        }
      }
    } catch {
      // Fallback to Haversine
    }
  }

  const remaining = withCoords.map((stop, idx) => ({ stop, matrixIdx: idx + 1 }));
  const ordered: T[] = [];
  let currentMatrixIdx = 0;
  let currentLat = origin.latitude;
  let currentLon = origin.longitude;
  let totalDist = 0;

  while (remaining.length > 0) {
    let bestPos = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      let d: number;
      if (distancesMatrix && distancesMatrix[currentMatrixIdx]?.[cand.matrixIdx] != null) {
        d = distancesMatrix[currentMatrixIdx][cand.matrixIdx];
      } else {
        d = haversineMeters(
          currentLat,
          currentLon,
          cand.stop.latitude as number,
          cand.stop.longitude as number
        );
      }
      if (d < bestDist) {
        bestDist = d;
        bestPos = i;
      }
    }
    const chosen = remaining.splice(bestPos, 1)[0];
    ordered.push(chosen.stop);
    totalDist += Math.round(bestDist);
    currentMatrixIdx = chosen.matrixIdx;
    currentLat = chosen.stop.latitude as number;
    currentLon = chosen.stop.longitude as number;
  }

  return {
    ordered: [...ordered, ...withoutCoords],
    total_distance_m: totalDist,
    snapped: Boolean(distancesMatrix),
  };
}
