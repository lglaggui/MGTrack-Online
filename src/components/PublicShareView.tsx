import L from 'leaflet';
import React, { useEffect, useRef, useState } from 'react';
import { Clock, MapPin, Navigation, Radio, Truck } from 'lucide-react';
import { connectTrackingWs } from '../client/api';
import {
  buildSpeedRouteData,
  classifyCurrentState,
  getDefaultTruckColor,
  SPEED_BAND_META,
} from '../shared/routeSpeedSegments';
import type { Geofence, LocationPoint, ShareLink, TruckRunEvent } from '../shared/types';
import {
  createGeofencePointIcon,
  createMgTrackMap,
  createRouteStopIcon,
  createTruckMarkerIcon,
  getSavedMapBaseLayer,
  smoothMoveMarker,
  type MapBaseLayerId,
} from './leafletHelper';
import { MapLayerControlPanel } from './MapLayerControlPanel';
import { MapLegendPanel } from './MapLegendPanel';

interface SharePayload {
  ok: boolean;
  share: ShareLink;
  device: {
    id: number;
    truck_plate: string | null;
    unit_label: string | null;
    route_color?: string | null;
    driver_name: string;
    last_seen_at: string | null;
    speed_mps: number | null;
    active_geofence_label: string | null;
  };
  latest: LocationPoint | null;
  points: LocationPoint[];
  target_geofence: Geofence | null;
  distance_to_target_m: number | null;
  eta_minutes: number | null;
  nearest_landmark: string | null;
  run_events: TruckRunEvent[];
}

export const PublicShareView: React.FC<{ token: string; onBackHome: () => void }> = ({
  token,
  onBackHome,
}) => {
  const [data, setData] = useState<SharePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wsLive, setWsLive] = useState(false);
  const [baseLayer, setBaseLayer] = useState<MapBaseLayerId>(() => getSavedMapBaseLayer());
  const [showSatelliteLabels, setShowSatelliteLabels] = useState(true);
  const [layersPanelOpen, setLayersPanelOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);

  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const mapLayerRef = useRef<ReturnType<typeof createMgTrackMap> | null>(null);
  const shareLayersRef = useRef<{
    targetGroup: L.LayerGroup;
    routeCasing: L.Polyline;
    speedGroup: L.LayerGroup;
    truckMarker: L.Marker | null;
    truckIconKey: string;
  } | null>(null);
  const hasFittedRef = useRef<boolean>(false);

  const loadShare = async () => {
    try {
      const res = await fetch(`/api/public/share/${encodeURIComponent(token)}`);
      const json = (await res.json()) as SharePayload & { error?: string };
      if (!res.ok || !json.ok) {
        setError(json.error || 'Share link is invalid or expired.');
        return;
      }
      setData(json);
    } catch {
      setError('Unable to load live tracking link.');
    }
  };

  useEffect(() => {
    loadShare();
    const disconnect = connectTrackingWs(
      (msg) => {
        if (msg.type === 'location:update' || msg.type === 'geofence:event') {
          loadShare();
        }
      },
      { shareToken: token, onStatusChange: setWsLive }
    );
    return disconnect;
  }, [token]);

  useEffect(() => {
    if (!mapHostRef.current || mapLayerRef.current) return;
    const layers = createMgTrackMap(mapHostRef.current, [16.75, 121.62], 12, {
      defaultLayer: baseLayer,
      showSatelliteLabels,
      showBuiltInLayerControl: false,
      zoomPosition: 'topleft',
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
    const targetGroup = L.layerGroup().addTo(layers.map);
    const routeCasing = L.polyline([], {
      pane: layers.routeLinePane,
      color: '#ffffff',
      weight: 8.5,
      opacity: 0.94,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(layers.map);
    const speedGroup = L.layerGroup().addTo(layers.map);

    shareLayersRef.current = {
      targetGroup,
      routeCasing,
      speedGroup,
      truckMarker: null,
      truckIconKey: '',
    };
    return () => {
      shareLayersRef.current = null;
      hasFittedRef.current = false;
      layers.map.remove();
      mapLayerRef.current = null;
    };
  }, [data !== null]);

  const computeShareBounds = (): [number, number][] => {
    if (!data) return [];
    const bounds: [number, number][] = [];
    if (data.target_geofence) {
      bounds.push([data.target_geofence.latitude, data.target_geofence.longitude]);
    }
    if (data.points.length > 0) {
      for (const p of data.points) bounds.push([p.latitude, p.longitude]);
    }
    if (data.latest) {
      bounds.push([data.latest.latitude, data.latest.longitude]);
    }
    return bounds;
  };

  useEffect(() => {
    if (!data || !mapLayerRef.current || !shareLayersRef.current) return;
    const {
      map,
      routeLinePane,
      geofenceRadiusPane,
      geofenceMarkerPane,
      gpsMarkerPane,
    } = mapLayerRef.current;
    const state = shareLayersRef.current;

    state.targetGroup.clearLayers();
    if (data.target_geofence) {
      const gf = data.target_geofence;
      const ll: [number, number] = [gf.latitude, gf.longitude];
      L.circle(ll, {
        pane: geofenceRadiusPane,
        radius: gf.radius_m,
        color: '#ffffff',
        weight: 5,
        opacity: 0.92,
        fill: false,
      }).addTo(state.targetGroup);
      L.circle(ll, {
        pane: geofenceRadiusPane,
        radius: gf.radius_m,
        color: '#0284c7',
        weight: 2.8,
        opacity: 1,
        fillColor: '#38bdf8',
        fillOpacity: 0.24,
        dashArray: '8 5',
      }).addTo(state.targetGroup);
      L.marker(ll, {
        pane: geofenceMarkerPane,
        icon: createGeofencePointIcon(true, gf.zone_type),
      })
        .bindTooltip(`Destination: ${gf.name} (${gf.radius_m}m)`, {
          permanent: true,
          direction: 'top',
          className: 'mg-map-tooltip',
        })
        .addTo(state.targetGroup);
    }

    state.speedGroup.clearLayers();
    const truckColor =
      data.device.route_color ||
      getDefaultTruckColor(data.device.truck_plate || data.device.id);
    if (data.points.length > 1) {
      const sortedPts = [...data.points].sort((a, b) =>
        a.recorded_at < b.recorded_at ? -1 : a.recorded_at > b.recorded_at ? 1 : a.id - b.id
      );
      const latlngs = sortedPts.map((p) => [p.latitude, p.longitude] as [number, number]);
      const speedData = buildSpeedRouteData(sortedPts, null, {
        asOfTimestamp: data.latest?.recorded_at || data.device.last_seen_at || null,
      });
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
          .addTo(state.speedGroup);
      }
      state.routeCasing.setStyle({
        color: '#ffffff',
        weight: 6.8,
        opacity: 0.96,
      });
      state.routeCasing.setLatLngs(latlngs);
      state.routeCasing.bringToFront();

      L.polyline(latlngs, {
        pane: routeLinePane,
        color: truckColor,
        weight: 4.4,
        opacity: 1,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(state.speedGroup);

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
        }).addTo(state.speedGroup);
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
          .addTo(state.speedGroup);
      });
    } else {
      state.routeCasing.setLatLngs([]);
    }

    if (data.latest) {
      const ll: [number, number] = [data.latest.latitude, data.latest.longitude];
      const plateLabel = data.device.truck_plate || 'Truck';
      const iconKey = `${plateLabel}|${truckColor}`;
      if (!state.truckMarker) {
        state.truckMarker = L.marker(ll, {
          pane: gpsMarkerPane,
          icon: createTruckMarkerIcon(plateLabel, truckColor),
          zIndexOffset: 600,
        }).addTo(map);
        state.truckIconKey = iconKey;
      } else {
        smoothMoveMarker(state.truckMarker, ll, 450);
        if (state.truckIconKey !== iconKey) {
          state.truckMarker.setIcon(createTruckMarkerIcon(plateLabel, truckColor));
          state.truckIconKey = iconKey;
        }
      }
    } else if (state.truckMarker) {
      map.removeLayer(state.truckMarker);
      state.truckMarker = null;
      state.truckIconKey = '';
    }

    if (!hasFittedRef.current) {
      const bounds = computeShareBounds();
      if (bounds.length > 0) {
        hasFittedRef.current = true;
        map.fitBounds(L.latLngBounds(bounds), { padding: [50, 50], maxZoom: 15 });
      }
    }
  }, [data]);

  if (error) {
    return (
      <div className="min-h-screen bg-[#f3f6f9] flex items-center justify-center p-6">
        <div className="bg-white border border-[#dfe8eb] rounded-2xl p-6 max-w-md w-full text-center">
          <h2 className="text-lg font-bold text-[#12334b] mb-2">Live Share Unavailable</h2>
          <p className="text-sm text-[#607781] mb-4">{error}</p>
          <button
            type="button"
            onClick={onBackHome}
            className="px-4 py-2 rounded-xl bg-[#126d67] text-white text-sm font-semibold cursor-pointer"
          >
            Go to MGTrack Login
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#f3f6f9] flex items-center justify-center text-sm text-[#607781]">
        Loading live location stream…
      </div>
    );
  }

  const speedKmh = Math.round((data.device.speed_mps || 0) * 3.6);
  const speedBand = classifyCurrentState(speedKmh);
  const bandMeta = SPEED_BAND_META[speedBand];

  return (
    <div className="min-h-screen bg-[#f3f6f9] flex flex-col">
      <header className="bg-[#12334b] text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <img
            src="/assets/mg-multigas-logo.jpg"
            alt="MGTrack"
            className="w-9 h-9 rounded-lg object-cover"
          />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm">MGTrack Live Share</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/20 text-emerald-200">
                <Radio className="w-3 h-3" /> {wsLive ? 'Live Stream' : 'Syncing'}
              </span>
            </div>
            <p className="text-xs text-slate-300">{data.share.label}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onBackHome}
          className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold cursor-pointer"
        >
          Workspace Sign In
        </button>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4 p-4">
        <aside className="space-y-4">
          <div className="bg-white border border-[#dfe8eb] rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[#607781]">
                Assigned Vehicle
              </span>
              <span
                className="font-mono text-xs font-bold tabular-nums"
                style={{ color: bandMeta.textColor }}
              >
                {speedBand === 'stopped' ? 'Stopped' : `${bandMeta.label} ${speedKmh} km/h`}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#12334b] text-white flex items-center justify-center">
                <Truck className="w-5 h-5" />
              </div>
              <div>
                <div className="font-bold text-[#12334b]">{data.device.truck_plate}</div>
                <div className="text-xs text-[#607781]">Driver: {data.device.driver_name}</div>
              </div>
            </div>

            {data.target_geofence && (
              <div className="p-3 rounded-xl bg-[#f3f6f9] border border-[#dfe8eb] space-y-1">
                <div className="text-[11px] font-bold uppercase text-[#607781]">
                  Target Geofence
                </div>
                <div className="font-semibold text-sm text-[#12334b] flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-[#075fc5]" />
                  {data.target_geofence.name}
                </div>
                {data.distance_to_target_m !== null && (
                  <div className="text-xs text-[#334e5c] flex items-center gap-3 pt-1">
                    <span className="flex items-center gap-1">
                      <Navigation className="w-3.5 h-3.5 text-[#126d67]" />
                      {(data.distance_to_target_m / 1000).toFixed(2)} km away
                    </span>
                    {data.eta_minutes !== null && (
                      <span className="flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-[#075fc5]" />
                        ~{data.eta_minutes} min ETA
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="text-xs text-[#607781]">
              <div>
                Current zone:{' '}
                <strong className="text-[#183244]">
                  {data.device.active_geofence_label ||
                    (data.nearest_landmark ? `Near ${data.nearest_landmark}` : 'En route')}
                </strong>
              </div>
              <div>Last GPS update: {data.device.last_seen_at || '—'}</div>
            </div>
          </div>

          <div className="bg-white border border-[#dfe8eb] rounded-2xl p-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#607781] mb-3">
              Run Milestones
            </h3>
            <div className="space-y-2.5 max-h-72 overflow-y-auto">
              {data.run_events.length === 0 ? (
                <p className="text-xs text-[#607781]">No milestones logged yet.</p>
              ) : (
                data.run_events.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-2.5 rounded-xl bg-[#f7fafb] border border-[#e6edef] text-xs"
                  >
                    <div className="flex justify-between font-semibold text-[#12334b]">
                      <span>{ev.place_name}</span>
                      <span className="text-[#607781]">{ev.event_time.slice(11, 16)}</span>
                    </div>
                    {ev.details && <p className="text-[#607781] mt-0.5">{ev.details}</p>}
                  </div>
                ))
              )}
            </div>
          </div>
        </aside>

        <div className="relative isolate z-0 bg-white border border-[#dfe8eb] rounded-2xl overflow-hidden min-h-[460px]">
          <div ref={mapHostRef} className="w-full h-full min-h-[460px]" />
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
          <button
            type="button"
            onClick={() => {
              const bounds = computeShareBounds();
              if (bounds.length > 0 && mapLayerRef.current) {
                mapLayerRef.current.map.fitBounds(L.latLngBounds(bounds), {
                  padding: [50, 50],
                  maxZoom: 15,
                });
              }
            }}
            className="absolute bottom-3 right-3 z-[840] min-h-[36px] bg-white/95 hover:bg-white border border-[#dce5ea] text-[#12334b] px-3 py-1.5 rounded-lg text-xs font-semibold shadow-md cursor-pointer"
          >
            Center View
          </button>
          <MapLegendPanel
            mode="share"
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
      </div>
    </div>
  );
};
