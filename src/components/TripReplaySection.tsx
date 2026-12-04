import L from 'leaflet';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Gauge, MapPin, Pause, Play, RotateCcw } from 'lucide-react';
import { apiFetch } from '../client/api';
import { haversineMetersShared } from '../shared/gpsFilter';
import type { FleetTruck, TripReplayResponse } from '../shared/types';
import {
  createGeofencePointIcon,
  createMgTrackMap,
  createRouteStopIcon,
  createTruckMarkerIcon,
  escapeHtml,
  type MgMapLayers,
} from './leafletHelper';

function formatDurationMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  if (safe < 60) return `${safe}m`;
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

export interface TripReplaySectionProps {
  trucks: FleetTruck[];
  replayTruck: string;
  setReplayTruck: React.Dispatch<React.SetStateAction<string>>;
  replayDate: string;
  setReplayDate: React.Dispatch<React.SetStateAction<string>>;
  replayStartTime: string;
  setReplayStartTime: React.Dispatch<React.SetStateAction<string>>;
  replayEndTime: string;
  setReplayEndTime: React.Dispatch<React.SetStateAction<string>>;
}

export const TripReplaySection: React.FC<TripReplaySectionProps> = ({
  trucks,
  replayTruck,
  setReplayTruck,
  replayDate,
  setReplayDate,
  replayStartTime,
  setReplayStartTime,
  replayEndTime,
  setReplayEndTime,
}) => {
  const [replayData, setReplayData] = useState<TripReplayResponse | null>(null);
  const [replayLoading, setReplayLoading] = useState(false);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<1 | 2 | 5 | 10 | 20>(5);

  const replayMapHostRef = useRef<HTMLDivElement | null>(null);
  const replayMapRef = useRef<MgMapLayers | null>(null);
  const replayLayersRef = useRef<{
    fullLine: L.Polyline;
    trailLine: L.Polyline;
    stopsGroup: L.LayerGroup;
    truckMarker: L.Marker | null;
    truckIconKey: string;
  } | null>(null);

  const loadReplay = async (
    targetTruck = replayTruck,
    targetDate = replayDate,
    startTime = replayStartTime,
    endTime = replayEndTime
  ) => {
    setReplayLoading(true);
    setReplayError(null);
    setReplayPlaying(false);
    try {
      const params = new URLSearchParams({
        date: targetDate,
        start_time: startTime || '00:00',
        end_time: endTime || '23:59',
      });
      if (targetTruck) params.set('truck', targetTruck);
      const res = await apiFetch<TripReplayResponse>(`/api/reports/trip-replay?${params.toString()}`);
      setReplayData(res);
      setReplayIndex(0);
    } catch (err: unknown) {
      setReplayError(err instanceof Error ? err.message : 'Unable to load trip replay.');
    } finally {
      setReplayLoading(false);
    }
  };

  useEffect(() => {
    if (!replayTruck && trucks[0]) {
      setReplayTruck(trucks[0].plate_number);
      return;
    }
    if (replayTruck) {
      loadReplay(replayTruck, replayDate, replayStartTime, replayEndTime);
    }
  }, [replayTruck, replayDate]);

  useEffect(() => {
    if (!replayPlaying || !replayData || replayData.points.length <= 1) return;
    const intervalMs = Math.max(40, Math.round(600 / replaySpeed));
    const timer = window.setInterval(() => {
      setReplayIndex((prev) => {
        if (prev >= replayData.points.length - 1) {
          setReplayPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [replayPlaying, replaySpeed, replayData]);

  useEffect(() => {
    if (!replayMapHostRef.current || replayMapRef.current) return;

    const layers = createMgTrackMap(replayMapHostRef.current, [16.77, 121.66], 12, {
      defaultLayer: 'street',
      showBuiltInLayerControl: true,
    });
    replayMapRef.current = layers;

    const fullLine = L.polyline([], {
      pane: layers.routeLinePane,
      color: '#94a3b8',
      weight: 4,
      opacity: 0.45,
      dashArray: '6 6',
      lineCap: 'round',
    }).addTo(layers.map);

    const trailLine = L.polyline([], {
      pane: layers.routeLinePane,
      color: '#0f766e',
      weight: 5,
      opacity: 0.95,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(layers.map);

    const stopsGroup = L.layerGroup().addTo(layers.map);

    replayLayersRef.current = {
      fullLine,
      trailLine,
      stopsGroup,
      truckMarker: null,
      truckIconKey: '',
    };

    return () => {
      replayLayersRef.current = null;
      layers.map.remove();
      replayMapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const mapObj = replayMapRef.current;
    const rl = replayLayersRef.current;
    if (!mapObj || !rl) return;

    rl.stopsGroup.clearLayers();
    if (rl.truckMarker) {
      mapObj.map.removeLayer(rl.truckMarker);
      rl.truckMarker = null;
      rl.truckIconKey = '';
    }

    if (!replayData || replayData.points.length === 0) {
      rl.fullLine.setLatLngs([]);
      rl.trailLine.setLatLngs([]);
      return;
    }

    const fullLatLngs: [number, number][] =
      replayData.road?.coordinates && replayData.road.coordinates.length >= 2
        ? replayData.road.coordinates.map((c) => [c[0], c[1]])
        : replayData.points.map((p) => [p.latitude, p.longitude]);

    rl.fullLine.setLatLngs(fullLatLngs);
    rl.trailLine.setStyle({ color: replayData.route_color || '#0f766e' });

    for (const gf of replayData.geofences || []) {
      L.marker([gf.latitude, gf.longitude], {
        pane: mapObj.geofenceMarkerPane,
        icon: createGeofencePointIcon(false, gf.zone_type),
      })
        .bindTooltip(escapeHtml(gf.name), { direction: 'top' })
        .addTo(rl.stopsGroup);
    }

    replayData.deliveries.forEach((del, idx) => {
      const gf = replayData.geofences.find((g) => g.id === del.geofence_id);
      if (!gf) return;
      L.marker([gf.latitude, gf.longitude], {
        pane: mapObj.geofenceMarkerPane,
        icon: createRouteStopIcon(del.status === 'completed' ? 'Done' : 'Pending', {
          stopNumber: idx + 1,
        }),
      })
        .bindTooltip(
          `${idx + 1}. ${escapeHtml(del.customer_name)} (${escapeHtml(del.status)})`,
          { direction: 'top' }
        )
        .addTo(rl.stopsGroup);
    });

    const bounds = L.latLngBounds(
      replayData.points.map((p) => [p.latitude, p.longitude] as [number, number])
    );
    mapObj.map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
  }, [replayData]);

  useEffect(() => {
    const mapObj = replayMapRef.current;
    const rl = replayLayersRef.current;
    if (!mapObj || !rl || !replayData || replayData.points.length === 0) return;

    const clampedIdx = Math.max(0, Math.min(replayIndex, replayData.points.length - 1));
    const slice = replayData.points.slice(0, clampedIdx + 1);
    const current = slice[slice.length - 1];
    rl.trailLine.setLatLngs(slice.map((p) => [p.latitude, p.longitude] as [number, number]));

    const color = replayData.route_color || '#0f766e';
    const label = replayData.truck_plate || 'UNIT';
    const iconKey = `${label}|${color}`;
    if (!rl.truckMarker || rl.truckIconKey !== iconKey) {
      if (rl.truckMarker) mapObj.map.removeLayer(rl.truckMarker);
      rl.truckMarker = L.marker([current.latitude, current.longitude], {
        pane: mapObj.gpsMarkerPane,
        icon: createTruckMarkerIcon(label, color),
        zIndexOffset: 900,
      }).addTo(mapObj.map);
      rl.truckIconKey = iconKey;
    } else {
      rl.truckMarker.setLatLng([current.latitude, current.longitude]);
    }
  }, [replayIndex, replayData]);

  const replayCumDistancesKm = useMemo(() => {
    if (!replayData || replayData.points.length === 0) return [];
    const out: number[] = [0];
    let totalM = 0;
    for (let i = 1; i < replayData.points.length; i++) {
      const a = replayData.points[i - 1];
      const b = replayData.points[i];
      totalM += haversineMetersShared(a.latitude, a.longitude, b.latitude, b.longitude);
      out.push(Number((totalM / 1000).toFixed(2)));
    }
    return out;
  }, [replayData]);

  const pts = replayData?.points || [];
  const activePt = pts[Math.min(replayIndex, Math.max(0, pts.length - 1))] || null;
  const activeSpeedKmh = activePt ? Math.round((activePt.speed_mps || 0) * 3.6) : 0;
  const cumKm = replayCumDistancesKm[Math.min(replayIndex, Math.max(0, pts.length - 1))] ?? 0;

  return (
    <div className="p-4 space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          loadReplay(replayTruck, replayDate, replayStartTime, replayEndTime);
        }}
        className="bg-[#f8fafb] border border-[#dce5ea] rounded-xl p-3 flex flex-wrap items-end gap-2.5 text-xs"
      >
        <div>
          <label className="block text-[10px] font-bold uppercase text-[#5b6e7d] mb-1">
            Fleet Truck
          </label>
          <select
            value={replayTruck}
            onChange={(e) => setReplayTruck(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white font-mono text-xs"
          >
            {trucks.map((t) => (
              <option key={t.id} value={t.plate_number}>
                {t.plate_number} {t.truck_label ? `· ${t.truck_label}` : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[10px] font-bold uppercase text-[#5b6e7d] mb-1">
            Trip Date
          </label>
          <input
            type="date"
            value={replayDate}
            onChange={(e) => setReplayDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white font-mono text-xs"
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold uppercase text-[#5b6e7d] mb-1">
            Start Time
          </label>
          <input
            type="time"
            value={replayStartTime}
            onChange={(e) => setReplayStartTime(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white font-mono text-xs"
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold uppercase text-[#5b6e7d] mb-1">
            End Time
          </label>
          <input
            type="time"
            value={replayEndTime}
            onChange={(e) => setReplayEndTime(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white font-mono text-xs"
          />
        </div>
        <button
          type="submit"
          disabled={replayLoading}
          className="px-3.5 py-1.5 rounded-lg bg-[#12334b] text-white font-semibold cursor-pointer disabled:opacity-60"
        >
          {replayLoading ? 'Loading…' : 'Load Route Window'}
        </button>
        {replayData?.driver_name && (
          <div className="ml-auto text-[11px] text-[#475569] font-medium">
            Driver: <span className="font-bold text-[#0f172a]">{replayData.driver_name}</span> ·{' '}
            <span className="font-mono">{replayData.summary.points_count} GPS fixes</span>
          </div>
        )}
      </form>

      {replayError && (
        <div className="px-3 py-2 rounded-lg bg-[#fff0ef] border border-[#efc5c1] text-xs font-semibold text-[#9e413d]">
          {replayError}
        </div>
      )}

      {replayData && (
        <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#dce5ea] border border-[#dce5ea] rounded-xl bg-white">
          <div className="px-3.5 py-2.5">
            <div className="text-[10px] font-bold uppercase text-[#5b6e7d]">Distance</div>
            <div className="font-mono font-bold text-sm text-[#0f766e] tabular-nums">
              {replayData.summary.distance_km} km
            </div>
          </div>
          <div className="px-3.5 py-2.5">
            <div className="text-[10px] font-bold uppercase text-[#5b6e7d]">Engine-On</div>
            <div className="font-mono font-bold text-sm text-[#0f172a] tabular-nums">
              {formatDurationMinutes(replayData.summary.engine_on_minutes)}
            </div>
          </div>
          <div className="px-3.5 py-2.5">
            <div className="text-[10px] font-bold uppercase text-[#5b6e7d]">Idle / Stops</div>
            <div className="font-mono font-bold text-sm text-[#b45309] tabular-nums">
              {formatDurationMinutes(replayData.summary.idle_minutes)} · {replayData.summary.stops_count}
            </div>
          </div>
          <div className="px-3.5 py-2.5">
            <div className="text-[10px] font-bold uppercase text-[#5b6e7d]">Avg / Max Speed</div>
            <div className="font-mono font-bold text-sm text-[#0f172a] tabular-nums">
              {replayData.summary.avg_speed_kmh} / {replayData.summary.max_speed_kmh} km/h
            </div>
          </div>
          <div className="px-3.5 py-2.5">
            <div className="text-[10px] font-bold uppercase text-[#5b6e7d]">Fuel Est. / Stops</div>
            <div className="font-mono font-bold text-sm text-[#075fc5] tabular-nums">
              {replayData.summary.fuel_liters} L · {replayData.summary.deliveries_completed} deliv
            </div>
          </div>
        </div>
      )}

      <div className="relative h-[420px] rounded-xl overflow-hidden border border-[#dce5ea] bg-[#e9eff3]">
        <div ref={replayMapHostRef} className="w-full h-full" />
        {pts.length === 0 && !replayLoading && (
          <div className="absolute inset-0 z-[400] bg-white/80 flex flex-col items-center justify-center p-4 text-center">
            <MapPin className="w-6 h-6 text-[#64748b] mb-2" />
            <div className="text-xs font-bold text-[#0f172a]">
              No GPS route points recorded for {replayTruck || 'this unit'} on {replayDate} ({replayStartTime}–{replayEndTime})
            </div>
            <div className="text-[11px] text-[#5b6e7d] mt-1">
              Try widening the time window or choosing another date with completed runs.
            </div>
          </div>
        )}

        {activePt && (
          <div className="absolute top-3 left-3 z-[450] bg-white/95 backdrop-blur border border-[#dce5ea] rounded-xl px-3 py-2 text-xs shadow-sm space-y-1">
            <div className="font-mono font-bold text-[#12334b] flex items-center gap-2">
              <span>{replayData?.truck_plate}</span>
              <span className="text-[#cbd5e1]">·</span>
              <span className="inline-flex items-center gap-1 text-[#0f766e]">
                <Clock className="w-3 h-3" /> {activePt.recorded_at.slice(11, 19)}
              </span>
            </div>
            <div className="font-mono text-[11px] text-[#475569] tabular-nums flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1">
                <Gauge className="w-3 h-3 text-[#075fc5]" /> {activeSpeedKmh} km/h
              </span>
              <span>· {cumKm} km elapsed</span>
              <span>
                · {activePt.latitude.toFixed(4)}, {activePt.longitude.toFixed(4)}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="bg-[#f8fafb] border border-[#dce5ea] rounded-xl p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pts.length <= 1}
              onClick={() => {
                if (replayIndex >= pts.length - 1) setReplayIndex(0);
                setReplayPlaying((p) => !p);
              }}
              className="px-3.5 py-1.5 rounded-lg bg-[#0f766e] hover:bg-[#0d625b] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {replayPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" /> Pause
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" /> Play
                </>
              )}
            </button>
            <button
              type="button"
              disabled={pts.length === 0}
              onClick={() => {
                setReplayPlaying(false);
                setReplayIndex(0);
              }}
              className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white hover:bg-[#f4f7f9] disabled:opacity-50 text-xs font-semibold text-[#12334b] inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          </div>

          <div className="flex items-center gap-1 bg-white border border-[#dce5ea] p-0.5 rounded-lg text-[11px]">
            {([1, 2, 5, 10, 20] as const).map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => setReplaySpeed(spd)}
                className={`px-2 py-1 rounded font-mono font-bold cursor-pointer ${
                  replaySpeed === spd
                    ? 'bg-[#12334b] text-white'
                    : 'text-[#5b6e7d] hover:text-[#0f172a]'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-[#475569]">
          <span>{pts[0] ? pts[0].recorded_at.slice(11, 16) : '--:--'}</span>
          <input
            type="range"
            min={0}
            max={Math.max(0, pts.length - 1)}
            value={Math.min(replayIndex, Math.max(0, pts.length - 1))}
            disabled={pts.length <= 1}
            onChange={(e) => {
              setReplayPlaying(false);
              setReplayIndex(Number(e.target.value));
            }}
            aria-label="Trip replay timeline slider"
            className="flex-1 accent-[#0f766e] cursor-pointer"
          />
          <span>
            {pts.length > 0
              ? `${replayIndex + 1}/${pts.length} · ${pts[pts.length - 1].recorded_at.slice(11, 16)}`
              : '0/0'}
          </span>
        </div>
      </div>

      {replayData && replayData.geofence_events.length > 0 && (
        <div className="bg-white border border-[#dce5ea] rounded-xl overflow-hidden">
          <div className="px-4 py-2 bg-[#f8fafb] border-b border-[#dce5ea] text-xs font-bold text-[#0f172a]">
            Geofence Events During Window ({replayData.geofence_events.length})
          </div>
          <div className="divide-y divide-[#eef3f6] max-h-44 overflow-y-auto text-xs">
            {replayData.geofence_events.map((evt) => (
              <div key={evt.id} className="px-4 py-2 flex items-center justify-between gap-3">
                <div>
                  <span className="font-semibold text-[#0f172a]">{evt.geofence_name}</span>{' '}
                  <span className="font-mono text-[10px] uppercase text-[#0f766e]">
                    [{evt.event_type}]
                  </span>
                </div>
                <span className="font-mono text-[11px] text-[#5b6e7d] tabular-nums">
                  {evt.recorded_at.slice(11, 19)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
