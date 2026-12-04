import L from 'leaflet';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, MapPin } from 'lucide-react';
import type { LocalRecordedPoint } from '../client/offlineRouteDb';
import {
  buildSpeedRouteData,
  getDefaultTruckColor,
  SPEED_BAND_META,
} from '../shared/routeSpeedSegments';
import type {
  DailyDelivery,
  Geofence,
  MotionState,
  OfflineRoutePack,
  RoadStepInstruction,
  TrackSummary,
} from '../shared/types';
import {
  createMgTrackMap,
  createRouteStopIcon,
  createTruckMarkerIcon,
  escapeHtml,
  getSavedMapBaseLayer,
  smoothMoveMarker,
  type MapBaseLayerId,
} from './leafletHelper';
import { MapLayerControlPanel } from './MapLayerControlPanel';
import { MapLegendPanel } from './MapLegendPanel';

function manilaTimestamp(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hr = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day} ${hr}:${map.minute}:${map.second}`;
}

export interface MobileRouteMapProps {
  activeTrack: TrackSummary | null;
  offlinePack: OfflineRoutePack | null;
  localRoutePoints: LocalRecordedPoint[];
  unsyncedPointsCount: number;
  sortedStops: Array<{
    stop: DailyDelivery;
    gf: Geofence | null | undefined;
    distKm: number | null;
    sortDistKm: number | null;
  }>;
  trackingEnabled: boolean;
  isDriver: boolean;
  effectiveDeviceId: number | null;
  precisionMode: 'standard' | 'high_precision';
  togglePrecisionMode: () => void;
  liteMode: boolean;
  tvMode: boolean;
  mobileView: 'stops' | 'map' | 'dispatch' | 'sync';
  motionDiagnostics: {
    motionState: MotionState;
    walkDistanceM: number;
    anchorLat: number | null;
    anchorLon: number | null;
    jitterFilteredCount: number;
  };
  lastKnownLat: number;
  lastKnownLon: number;
  plannedSteps: RoadStepInstruction[];
}

export const MobileRouteMap: React.FC<MobileRouteMapProps> = ({
  activeTrack,
  offlinePack,
  localRoutePoints,
  unsyncedPointsCount,
  sortedStops,
  trackingEnabled,
  isDriver,
  effectiveDeviceId,
  precisionMode,
  togglePrecisionMode,
  liteMode,
  tvMode,
  mobileView,
  motionDiagnostics,
  lastKnownLat,
  lastKnownLon,
  plannedSteps,
}) => {
  const [baseLayer, setBaseLayer] = useState<MapBaseLayerId>(() => getSavedMapBaseLayer());
  const [showSatelliteLabels, setShowSatelliteLabels] = useState(true);
  const [layersPanelOpen, setLayersPanelOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [stepsExpanded, setStepsExpanded] = useState(false);

  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const mapLayerRef = useRef<ReturnType<typeof createMgTrackMap> | null>(null);
  const mapLayersStateRef = useRef<{
    plannedCasing: L.Polyline;
    plannedLine: L.Polyline;
    speedRouteGroup: L.LayerGroup;
    stopsGroup: L.LayerGroup;
    truckMarker: L.Marker | null;
    truckIconKey: string;
  } | null>(null);
  const hasFittedMapRef = useRef(false);

  useEffect(() => {
    if (!mapHostRef.current || mapLayerRef.current) return;
    const layers = createMgTrackMap(mapHostRef.current, [16.77, 121.66], 12, {
      defaultLayer: baseLayer,
      showSatelliteLabels,
      showBuiltInLayerControl: false,
      zoomPosition: 'bottomright',
    });
    mapLayerRef.current = layers;

    layers.map.on('click', () => {
      setLayersPanelOpen(false);
      setLegendOpen(false);
    });
    layers.map.on('popupopen', () => {
      setLayersPanelOpen(false);
      setLegendOpen(false);
    });

    const plannedCasing = L.polyline([], {
      pane: layers.routeLinePane,
      color: '#0f172a',
      weight: 7,
      opacity: 0.45,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(layers.map);
    const plannedLine = L.polyline([], {
      pane: layers.routeLinePane,
      color: '#38bdf8',
      weight: 3.5,
      opacity: 0.95,
      dashArray: '10 7',
      lineCap: 'round',
    }).addTo(layers.map);
    const speedRouteGroup = L.layerGroup().addTo(layers.map);
    const stopsGroup = L.layerGroup().addTo(layers.map);

    mapLayersStateRef.current = {
      plannedCasing,
      plannedLine,
      speedRouteGroup,
      stopsGroup,
      truckMarker: null,
      truckIconKey: '',
    };

    return () => {
      mapLayersStateRef.current = null;
      hasFittedMapRef.current = false;
      layers.map.remove();
      mapLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!liteMode) return;
    setBaseLayer('street');
    setShowSatelliteLabels(false);
    mapLayerRef.current?.setBaseLayer('street');
    mapLayerRef.current?.setSatelliteLabels(false);
  }, [liteMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (layersPanelOpen || legendOpen) {
        setLayersPanelOpen(false);
        setLegendOpen(false);
      }
      mapLayerRef.current?.map.closePopup();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [layersPanelOpen, legendOpen]);

  const computeMiniMapBounds = useCallback((): [number, number][] => {
    const pts: [number, number][] = [];
    const plannedCoords = offlinePack?.planned_road?.coordinates || [];
    if (plannedCoords.length >= 2) pts.push(...plannedCoords);
    if (activeTrack && activeTrack.points.length > 0) {
      for (const p of activeTrack.points) pts.push([p.latitude, p.longitude]);
    }
    const unsyncedPts = localRoutePoints.filter((p) => !p.synced);
    for (const p of unsyncedPts) pts.push([p.latitude, p.longitude]);
    for (const { gf } of sortedStops) {
      if (gf) pts.push([gf.latitude, gf.longitude]);
    }
    if (activeTrack?.latest) {
      pts.push([activeTrack.latest.latitude, activeTrack.latest.longitude]);
    }
    return pts;
  }, [offlinePack, activeTrack, localRoutePoints, sortedStops]);

  const handleFitMiniMap = useCallback(() => {
    if (!mapLayerRef.current) return;
    const pts = computeMiniMapBounds();
    if (pts.length > 0) {
      mapLayerRef.current.map.fitBounds(L.latLngBounds(pts), {
        padding: [28, 28],
        maxZoom: 15,
      });
    } else {
      mapLayerRef.current.map.setView([lastKnownLat, lastKnownLon], 13);
    }
  }, [computeMiniMapBounds, lastKnownLat, lastKnownLon]);

  useEffect(() => {
    if (mobileView !== 'map') return;
    const timer = window.setTimeout(() => {
      mapLayerRef.current?.map.invalidateSize();
      handleFitMiniMap();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [mobileView, handleFitMiniMap]);

  useEffect(() => {
    if (!mapLayerRef.current || !mapLayersStateRef.current) return;
    if (
      liteMode &&
      mobileView !== 'map' &&
      !tvMode &&
      typeof window !== 'undefined' &&
      window.innerWidth < 1024
    ) {
      return;
    }
    const { map, routeLinePane, gpsMarkerPane, radiusCanvas, geofenceMarkerPane } =
      mapLayerRef.current;
    const state = mapLayersStateRef.current;

    const plannedCoords = offlinePack?.planned_road?.coordinates || [];
    if (plannedCoords.length >= 2) {
      state.plannedCasing.setLatLngs(liteMode ? [] : plannedCoords);
      state.plannedLine.setLatLngs(plannedCoords);
    } else {
      state.plannedCasing.setLatLngs([]);
      state.plannedLine.setLatLngs([]);
    }

    const rawServerPts = activeTrack?.points || [];
    const slicedServerPts = liteMode ? rawServerPts.slice(-250) : rawServerPts;
    const mergedPts: Array<{
      latitude: number;
      longitude: number;
      speed_mps: number | null;
      recorded_at: string;
      motion_state?: MotionState;
    }> = slicedServerPts.map((p) => ({
      latitude: p.latitude,
      longitude: p.longitude,
      speed_mps: p.speed_mps,
      recorded_at: p.recorded_at,
      motion_state: p.motion_state,
    }));
    const unsyncedPts = localRoutePoints.filter((p) => !p.synced);
    for (const up of unsyncedPts) {
      const dup = mergedPts.some(
        (mp) =>
          mp.recorded_at === up.recorded_at &&
          Math.abs(mp.latitude - up.latitude) < 1e-5 &&
          Math.abs(mp.longitude - up.longitude) < 1e-5
      );
      if (!dup) {
        mergedPts.push({
          latitude: up.latitude,
          longitude: up.longitude,
          speed_mps: up.speed_mps,
          recorded_at: up.recorded_at,
          motion_state: up.motion_state,
        });
      }
    }

    state.speedRouteGroup.clearLayers();
    const speedData = buildSpeedRouteData(mergedPts, null, {
      asOfTimestamp: trackingEnabled ? manilaTimestamp() : activeTrack?.last_seen_at ?? null,
    });
    const truckColor =
      activeTrack?.route_color ||
      getDefaultTruckColor(activeTrack?.truck_plate || effectiveDeviceId || 0);
    if (speedData.segments.length > 0) {
      const allCoords: [number, number][] = [];
      for (const seg of speedData.segments) {
        if (allCoords.length === 0) allCoords.push(...seg.coords);
        else allCoords.push(...seg.coords.slice(1));
      }
      for (const seg of speedData.segments) {
        if (seg.coords.length < 2) continue;
        const meta = SPEED_BAND_META[seg.band];
        L.polyline(seg.coords, {
          pane: routeLinePane,
          color: seg.color,
          weight: 12,
          opacity: 0.96,
          lineCap: 'round',
          lineJoin: 'round',
        })
          .bindTooltip(`${meta.label} outline (${meta.rangeLabel}) · avg ${seg.avgKmh} km/h`, {
            className: 'mg-map-tooltip',
          })
          .addTo(state.speedRouteGroup);
      }
      if (allCoords.length >= 2) {
        L.polyline(allCoords, {
          pane: routeLinePane,
          color: '#ffffff',
          weight: 6.8,
          opacity: 0.96,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(state.speedRouteGroup);
        L.polyline(allCoords, {
          pane: routeLinePane,
          color: truckColor,
          weight: 4.4,
          opacity: 1,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(state.speedRouteGroup);
      }

      const walkTrailCoords: [number, number][] = [];
      for (const mp of mergedPts) {
        const sp = mp.speed_mps ?? 0;
        if ((sp >= 0.3 && sp <= 3.1) || mp.motion_state === 'walking_away') {
          walkTrailCoords.push([mp.latitude, mp.longitude]);
        }
      }
      if (walkTrailCoords.length >= 2) {
        L.polyline(walkTrailCoords, {
          pane: routeLinePane,
          color: '#ffffff',
          weight: 5.5,
          opacity: 0.9,
          lineCap: 'round',
        }).addTo(state.speedRouteGroup);
        L.polyline(walkTrailCoords, {
          pane: routeLinePane,
          color: '#7c3aed',
          weight: 3.5,
          opacity: 0.95,
          dashArray: '2 7',
          lineCap: 'round',
        })
          .bindTooltip('Off-road / foot GPS trail', { className: 'mg-map-tooltip' })
          .addTo(state.speedRouteGroup);
      }
    }

    const activeWalkState = activeTrack?.motion_state ?? motionDiagnostics.motionState;
    const activeWalkDistM = activeTrack?.walk_distance_m ?? motionDiagnostics.walkDistanceM;
    const anchorLat = activeTrack?.anchor_latitude ?? motionDiagnostics.anchorLat;
    const anchorLon = activeTrack?.anchor_longitude ?? motionDiagnostics.anchorLon;
    const latestPt = activeTrack?.latest ?? mergedPts[mergedPts.length - 1] ?? null;

    if (
      activeWalkState === 'walking_away' &&
      activeWalkDistM >= 9 &&
      anchorLat != null &&
      anchorLon != null &&
      latestPt
    ) {
      L.circleMarker([anchorLat, anchorLon], {
        pane: gpsMarkerPane,
        radius: 7,
        color: '#12334b',
        weight: 2.5,
        fillColor: '#ffffff',
        fillOpacity: 1,
      })
        .bindTooltip('Parked Cab Anchor', { className: 'mg-map-tooltip' })
        .addTo(state.speedRouteGroup);

      L.polyline(
        [
          [anchorLat, anchorLon],
          [latestPt.latitude, latestPt.longitude],
        ],
        {
          pane: routeLinePane,
          color: '#ffffff',
          weight: 5,
          opacity: 0.9,
        }
      ).addTo(state.speedRouteGroup);

      L.polyline(
        [
          [anchorLat, anchorLon],
          [latestPt.latitude, latestPt.longitude],
        ],
        {
          pane: routeLinePane,
          color: '#6d28d9',
          weight: 3,
          opacity: 0.95,
          dashArray: '5 5',
        }
      )
        .bindTooltip(`Walked ${activeWalkDistM} m from parked cab`, { className: 'mg-map-tooltip' })
        .addTo(state.speedRouteGroup);
    }

    speedData.stops.forEach((stopClue, idx) => {
      const startTime = stopClue.startedAt ? stopClue.startedAt.slice(11, 16) : '';
      const endTime = stopClue.endedAt ? stopClue.endedAt.slice(11, 16) : '';
      const rangeStr = startTime && endTime ? ` · ${startTime}–${endTime}` : '';
      L.circleMarker([stopClue.latitude, stopClue.longitude], {
        pane: gpsMarkerPane,
        radius: stopClue.isOngoing ? 22 : 17,
        color: '#dc2626',
        weight: 2.5,
        dashArray: '4 4',
        fillColor: '#dc2626',
        fillOpacity: 0.22,
      }).addTo(state.speedRouteGroup);
      L.marker([stopClue.latitude, stopClue.longitude], {
        pane: gpsMarkerPane,
        icon: createRouteStopIcon(stopClue.durationLabel, {
          isOngoing: stopClue.isOngoing,
          stopNumber: idx + 1,
        }),
        zIndexOffset: 300,
      })
        .bindTooltip(`Stop ${idx + 1} · Stopped ${stopClue.durationLabel}${rangeStr}`, {
          direction: 'top',
          className: 'mg-map-tooltip',
        })
        .addTo(state.speedRouteGroup);
    });

    state.stopsGroup.clearLayers();
    const firstPendingId = sortedStops.find((s) => s.stop.status !== 'completed')?.stop.id;
    for (const { stop, gf } of sortedStops) {
      if (!gf) continue;
      const isDone = stop.status === 'completed';
      const isNext = stop.id === firstPendingId;
      const strokeColor = isDone ? '#14b8a6' : '#0284c7';

      if (isNext) {
        L.circle([gf.latitude, gf.longitude], {
          renderer: radiusCanvas,
          radius: gf.radius_m,
          color: '#ffffff',
          weight: 5,
          opacity: 0.92,
          fill: false,
        }).addTo(state.stopsGroup);
      }
      L.circle([gf.latitude, gf.longitude], {
        renderer: radiusCanvas,
        radius: gf.radius_m,
        color: strokeColor,
        weight: isNext ? 2.8 : 2,
        opacity: isNext ? 1 : 0.85,
        fillColor: isDone ? '#14b8a6' : '#38bdf8',
        fillOpacity: isNext ? 0.24 : 0.14,
      }).addTo(state.stopsGroup);

      L.circleMarker([gf.latitude, gf.longitude], {
        pane: geofenceMarkerPane,
        radius: isNext ? 8 : 6,
        color: '#ffffff',
        weight: 2.2,
        fillColor: strokeColor,
        fillOpacity: 1,
      })
        .bindTooltip(`${escapeHtml(stop.customer_name)} (${gf.radius_m}m)`, {
          className: 'mg-map-tooltip',
        })
        .addTo(state.stopsGroup);
    }

    if (activeTrack?.latest) {
      const ll: [number, number] = [
        activeTrack.latest.latitude,
        activeTrack.latest.longitude,
      ];
      const plateLabel = activeTrack.truck_plate || 'Truck';
      const statusColor = trackingEnabled ? '#0d9488' : '#dc2626';
      const rawHeading =
        trackingEnabled && (activeTrack.speed_mps || 0) >= 1.5
          ? activeTrack.heading_deg ?? activeTrack.latest.heading_deg ?? null
          : null;
      const markerHeading =
        rawHeading != null && Number.isFinite(rawHeading)
          ? Math.round(rawHeading / 15) * 15
          : null;
      const iconKey = `${plateLabel}|${statusColor}|${markerHeading ?? 'none'}`;

      if (!state.truckMarker) {
        state.truckMarker = L.marker(ll, {
          pane: gpsMarkerPane,
          icon: createTruckMarkerIcon(plateLabel, statusColor, markerHeading),
          zIndexOffset: 600,
        }).addTo(map);
        state.truckIconKey = iconKey;
      } else {
        smoothMoveMarker(state.truckMarker, ll, liteMode ? 0 : 900);
        if (state.truckIconKey !== iconKey) {
          state.truckMarker.setIcon(createTruckMarkerIcon(plateLabel, statusColor, markerHeading));
          state.truckIconKey = iconKey;
        }
      }
    } else if (state.truckMarker) {
      map.removeLayer(state.truckMarker);
      state.truckMarker = null;
      state.truckIconKey = '';
    }

    if (!hasFittedMapRef.current) {
      const pts = computeMiniMapBounds();
      if (pts.length > 0) {
        hasFittedMapRef.current = true;
        map.fitBounds(L.latLngBounds(pts), { padding: [28, 28], maxZoom: 15 });
      }
    }
  }, [
    activeTrack,
    offlinePack,
    localRoutePoints,
    sortedStops,
    trackingEnabled,
    precisionMode,
    liteMode,
    mobileView,
    tvMode,
    computeMiniMapBounds,
    effectiveDeviceId,
    motionDiagnostics,
  ]);

  return (
    <>
      <div className="px-4 py-3 border-b border-[#eef3f6] flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-bold text-[#0f172a] flex items-center gap-1.5">
          <MapPin className="w-4 h-4 text-[#0f766e]" /> Route Corridor &amp; Live Trail
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {isDriver && (
            <button
              type="button"
              onClick={togglePrecisionMode}
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                precisionMode === 'high_precision'
                  ? 'bg-[#f5f3ff] border-[#7c3aed] text-[#6d28d9]'
                  : 'border-[#dce5ea] hover:bg-[#f4f7f9] text-[#475569]'
              }`}
              title="Toggle high-precision walking & off-road GPS breadcrumbs"
            >
              {precisionMode === 'high_precision' ? 'Walk / Off-Road GPS: ON' : 'Standard GPS'}
            </button>
          )}
          <span className="font-mono tabular-nums text-[#5b6e7d]">
            {Math.max(activeTrack?.points.length ?? 0, localRoutePoints.length)} fixes
            {unsyncedPointsCount > 0 ? ` (${unsyncedPointsCount} local)` : ''}
          </span>
          <button
            type="button"
            onClick={handleFitMiniMap}
            className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] text-[11px] font-semibold text-[#12334b] cursor-pointer"
          >
            Center
          </button>
        </div>
      </div>

      <div className={`relative isolate z-0 flex-1 ${tvMode ? 'min-h-[540px]' : 'min-h-[420px]'}`}>
        <div
          ref={mapHostRef}
          className={`w-full h-full ${tvMode ? 'min-h-[540px]' : 'min-h-[420px]'}`}
        />

        <MapLayerControlPanel
          activeLayer={baseLayer}
          onSelectLayer={(layerId) => {
            setBaseLayer(layerId);
            mapLayerRef.current?.setBaseLayer(layerId);
          }}
          showSatelliteLabels={showSatelliteLabels}
          onToggleSatelliteLabels={(checked) => {
            setShowSatelliteLabels(checked);
            mapLayerRef.current?.setSatelliteLabels(checked);
          }}
          open={layersPanelOpen}
          onToggleOpen={() => {
            mapLayerRef.current?.map.closePopup();
            setLayersPanelOpen((prev) => {
              const next = !prev;
              if (next) setLegendOpen(false);
              return next;
            });
          }}
        />

        <MapLegendPanel
          mode="mobile"
          open={legendOpen}
          onToggle={() => {
            mapLayerRef.current?.map.closePopup();
            setLegendOpen((prev) => {
              const next = !prev;
              if (next) setLayersPanelOpen(false);
              return next;
            });
          }}
        />
      </div>

      {plannedSteps.length > 0 && (
        <div className="border-t border-[#eef3f6]">
          <button
            type="button"
            onClick={() => setStepsExpanded((v) => !v)}
            className="w-full px-4 py-3 text-xs font-bold text-[#075fc5] flex items-center justify-between hover:bg-[#f8fafb] cursor-pointer"
          >
            <span>Turn-by-Turn Route Guidance ({plannedSteps.length} steps)</span>
            {stepsExpanded ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>
          {stepsExpanded && (
            <div className="px-4 pb-3 divide-y divide-[#eef3f6] max-h-56 overflow-y-auto">
              {plannedSteps.map((st, idx) => (
                <div
                  key={`${idx}-${st.latitude}`}
                  className="py-2 flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <span className="font-mono text-[#64748b] mr-2">{idx + 1}.</span>
                    <span className="font-semibold text-[#0f172a]">{st.instruction}</span>
                    <div className="text-[11px] text-[#5b6e7d] ml-5">{st.road_name}</div>
                  </div>
                  <span className="font-mono tabular-nums text-[#475569] shrink-0">
                    {st.distance_m >= 1000
                      ? `${(st.distance_m / 1000).toFixed(1)} km`
                      : `${st.distance_m} m`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
};
