import L from 'leaflet';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Copy,
  ExternalLink,
  Layers,
  MapPin,
  Maximize2,
  Pause,
  Play,
  Radio,
  Share2,
  SkipForward,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../client/api';
import type {
  Geofence,
  GeofenceEvent,
  RoadRouteResult,
  ShareLink,
  TrackSummary,
  User,
  WsMessage,
} from '../shared/types';
import {
  createGeofencePointIcon,
  createMgTrackMap,
  createTruckMarkerIcon,
  escapeHtml,
} from './leafletHelper';

const ROUTE_COLORS = [
  '#2563eb',
  '#0f766e',
  '#7c3aed',
  '#c2410c',
  '#0891b2',
  '#be123c',
  '#4d7c0f',
  '#6d28d9',
];

interface RealtimeMapPageProps {
  user: User;
  wsConnected: boolean;
  lastWsMessage: WsMessage | null;
  onOpenShareToken: (token: string) => void;
}

export const RealtimeMapPage: React.FC<RealtimeMapPageProps> = ({
  user,
  wsConnected,
  lastWsMessage,
  onOpenShareToken,
}) => {
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
  }).format(new Date());

  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [tracks, setTracks] = useState<TrackSummary[]>([]);
  const [geofences, setGeofences] = useState<Geofence[]>([]);
  const [events, setEvents] = useState<GeofenceEvent[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [selectedGeofenceId, setSelectedGeofenceId] = useState<number | null>(null);
  const [showAllRadii, setShowAllRadii] = useState(true);
  const [snapToRoads, setSnapToRoads] = useState(true);
  const [showBreadcrumbs, setShowBreadcrumbs] = useState(true);
  const [roadRoutes, setRoadRoutes] = useState<Record<number, RoadRouteResult>>({});
  const [geofenceFilter, setGeofenceFilter] = useState('');
  const [simRunning, setSimRunning] = useState(false);
  const [shareLinks, setShareLinks] = useState<ShareLink[]>([]);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareDeviceId, setShareDeviceId] = useState<number>(1);
  const [shareTargetGfId, setShareTargetGfId] = useState<string>('');
  const [shareLabel, setShareLabel] = useState('');
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState('Loading live locations…');

  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<ReturnType<typeof createMgTrackMap> | null>(null);
  const geofenceGroupRef = useRef<L.LayerGroup | null>(null);
  const selectedOverlayRef = useRef<L.LayerGroup | null>(null);
  const tracksGroupRef = useRef<L.LayerGroup | null>(null);
  const firstFitRef = useRef(false);
  const roadFetchKeyRef = useRef<Record<number, string>>({});

  const loadSnapshot = async (date = selectedDate) => {
    try {
      const res = await apiFetch<{
        ok: boolean;
        tracks: TrackSummary[];
        geofences: Geofence[];
        geofence_events: GeofenceEvent[];
        simulator_running: boolean;
      }>(`/api/live-locations?date=${encodeURIComponent(date)}`);
      setTracks(res.tracks);
      setGeofences(res.geofences);
      setEvents(res.geofence_events);
      setSimRunning(res.simulator_running);
      setSelectedIds((prev) => {
        if (prev.size > 0) return prev;
        return new Set(res.tracks.map((t) => t.device_id));
      });
      if (res.tracks.length > 0 && !shareDeviceId) {
        setShareDeviceId(res.tracks[0].device_id);
      }
      setStatusMsg(
        `Showing ${res.tracks.length} active unit(s) · ${res.geofences.length} geofences on map`
      );
    } catch (err: unknown) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to load locations.');
    }
  };

  const loadShares = async () => {
    try {
      const res = await apiFetch<{ ok: boolean; shareLinks: ShareLink[] }>('/api/share-links');
      setShareLinks(res.shareLinks.filter((s) => s.is_active));
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    loadSnapshot(selectedDate);
    loadShares();
    const poll = window.setInterval(() => loadSnapshot(selectedDate), 15000);
    return () => window.clearInterval(poll);
  }, [selectedDate]);

  useEffect(() => {
    if (!lastWsMessage) return;
    if (lastWsMessage.type === 'location:update') {
      const incoming = lastWsMessage.track;
      setTracks((prev) => {
        const idx = prev.findIndex((t) => t.device_id === incoming.device_id);
        if (idx === -1) return [...prev, incoming];
        const next = [...prev];
        next[idx] = incoming;
        return next;
      });
      setStatusMsg(
        `Live update: ${incoming.truck_plate || incoming.device_label} (${lastWsMessage.point.recorded_at.slice(11, 19)})`
      );
    } else if (lastWsMessage.type === 'geofence:event') {
      setEvents((prev) => [lastWsMessage.event, ...prev].slice(0, 40));
    }
  }, [lastWsMessage]);

  useEffect(() => {
    if (!mapHostRef.current || mapRef.current) return;
    const layers = createMgTrackMap(mapHostRef.current, [16.77, 121.66], 11);
    mapRef.current = layers;
    geofenceGroupRef.current = L.layerGroup().addTo(layers.map);
    selectedOverlayRef.current = L.layerGroup().addTo(layers.map);
    tracksGroupRef.current = L.layerGroup().addTo(layers.map);
    setTimeout(() => layers.map.invalidateSize(), 150);
    return () => {
      layers.map.remove();
      mapRef.current = null;
    };
  }, []);

  const filteredGeofences = useMemo(() => {
    const q = geofenceFilter.trim().toLowerCase();
    if (!q) return geofences;
    return geofences.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        (g.address || '').toLowerCase().includes(q)
    );
  }, [geofences, geofenceFilter]);

  // Render all 742+ Geofence Points & Radii crisply on Canvas (without rebuilding on selection change)
  useEffect(() => {
    if (!mapRef.current || !geofenceGroupRef.current) return;
    const {
      map,
      geofenceRadiusPane,
      geofenceMarkerPane,
      radiusCanvas,
      markerCanvas,
    } = mapRef.current;
    const grp = geofenceGroupRef.current;

    grp.clearLayers();

    filteredGeofences.forEach((gf) => {
      if (
        !Number.isFinite(gf.latitude) ||
        !Number.isFinite(gf.longitude) ||
        Math.abs(gf.latitude) > 90 ||
        Math.abs(gf.longitude) > 180
      ) {
        return;
      }

      const isPlant = gf.zone_type === 'plant';
      const ll: [number, number] = [gf.latitude, gf.longitude];

      if (showAllRadii) {
        L.circle(ll, {
          pane: geofenceRadiusPane,
          renderer: radiusCanvas,
          radius: Math.max(10, gf.radius_m || 150),
          color: isPlant ? '#f59e0b' : '#38bdf8',
          weight: isPlant ? 2.5 : 1.5,
          opacity: isPlant ? 0.9 : 0.7,
          fillColor: isPlant ? '#fbbf24' : '#0ea5e9',
          fillOpacity: isPlant ? 0.22 : 0.14,
          interactive: false,
        }).addTo(grp);
      }

      const pointMarker = L.circleMarker(ll, {
        pane: geofenceMarkerPane,
        renderer: markerCanvas,
        radius: isPlant ? 8 : 5.5,
        color: '#ffffff',
        weight: 2,
        opacity: 1,
        fillColor: isPlant ? '#f59e0b' : '#06b6d4',
        fillOpacity: 0.95,
      });

      pointMarker.bindTooltip(gf.name, {
        direction: 'top',
        opacity: 0.95,
        className: 'mg-map-tooltip',
      });
      pointMarker.bindPopup(
        `<div style="min-width:190px">
          <strong style="color:#12334b">${escapeHtml(gf.name)}</strong><br/>
          <span style="font-size:12px;color:#49616c">${escapeHtml(gf.address || 'Isabela')}</span><br/>
          <small style="color:#075fc5;font-weight:600">Radius: ${gf.radius_m} m (${(
          gf.radius_m / 1000
        ).toFixed(2)} km)</small>
        </div>`
      );
      pointMarker.on('click', () => {
        setSelectedGeofenceId(gf.id);
      });
      pointMarker.addTo(grp);
    });

    map.invalidateSize();
  }, [filteredGeofences, showAllRadii]);

  // Fast highlight overlay for currently selected geofence
  useEffect(() => {
    if (!mapRef.current || !selectedOverlayRef.current) return;
    const { geofenceRadiusPane, geofenceMarkerPane } = mapRef.current;
    const selGrp = selectedOverlayRef.current;
    selGrp.clearLayers();
    if (!selectedGeofenceId) return;
    const gf = geofences.find((g) => g.id === selectedGeofenceId);
    if (!gf) return;
    const ll: [number, number] = [gf.latitude, gf.longitude];

    L.circle(ll, {
      pane: geofenceRadiusPane,
      radius: Math.max(10, gf.radius_m || 150),
      color: '#075fc5',
      weight: 3.5,
      opacity: 1,
      fillColor: '#3b82f6',
      fillOpacity: 0.28,
      dashArray: '6 4',
      interactive: false,
    }).addTo(selGrp);

    L.marker(ll, {
      pane: geofenceMarkerPane,
      icon: createGeofencePointIcon(true, gf.zone_type),
      zIndexOffset: 1600,
    })
      .bindTooltip(gf.name, { direction: 'top', className: 'mg-map-tooltip' })
      .addTo(selGrp);
  }, [selectedGeofenceId, geofences]);

  // Fetch road-snapped daily routes when track points change
  useEffect(() => {
    if (!snapToRoads) return;
    tracks.forEach((track) => {
      if (!selectedIds.has(track.device_id) || track.points.length < 2) return;
      const cacheKey = `${selectedDate}:${track.points.length}:${track.latest?.id ?? 0}`;
      if (roadFetchKeyRef.current[track.device_id] === cacheKey) return;
      roadFetchKeyRef.current[track.device_id] = cacheKey;

      apiFetch<{ ok: boolean; device_id: number; road: RoadRouteResult }>(
        `/api/routes/snap?device_id=${track.device_id}&date=${encodeURIComponent(selectedDate)}`
      )
        .then((res) => {
          setRoadRoutes((prev) => ({ ...prev, [track.device_id]: res.road }));
        })
        .catch(() => {});
    });
  }, [tracks, selectedIds, selectedDate, snapToRoads]);

  // Render Live Truck Tracks, True Road Polylines & GPS Breadcrumb Dots
  useEffect(() => {
    if (!mapRef.current || !tracksGroupRef.current) return;
    const { map, gpsMarkerPane } = mapRef.current;
    const grp = tracksGroupRef.current;
    grp.clearLayers();

    const bounds: [number, number][] = [];

    tracks.forEach((track, idx) => {
      if (!selectedIds.has(track.device_id)) return;
      const color = ROUTE_COLORS[idx % ROUTE_COLORS.length];
      const snapped = snapToRoads ? roadRoutes[track.device_id] : null;
      const rawLatLngs = track.points.map(
        (p) => [p.latitude, p.longitude] as [number, number]
      );

      if (snapped && snapped.coordinates.length > 1) {
        L.polyline(snapped.coordinates, {
          color,
          weight: 5,
          opacity: 0.92,
        }).addTo(grp);
        snapped.coordinates.forEach((ll) => bounds.push(ll));
      } else if (rawLatLngs.length > 1) {
        L.polyline(rawLatLngs, { color, weight: 4, opacity: 0.9 }).addTo(grp);
        rawLatLngs.forEach((ll) => bounds.push(ll));
      }

      if (showBreadcrumbs && track.points.length > 0) {
        track.points.forEach((pt, pIdx) => {
          const isStop = (pt.speed_mps ?? 0) < 0.8;
          const speedKmh = Math.round((pt.speed_mps ?? 0) * 3.6);
          const dot = L.circleMarker([pt.latitude, pt.longitude], {
            pane: gpsMarkerPane,
            radius: pIdx === 0 ? 6 : isStop ? 5 : 3.5,
            color: '#ffffff',
            weight: 1.5,
            fillColor: pIdx === 0 ? '#16a34a' : isStop ? '#f59e0b' : color,
            fillOpacity: 0.95,
          });
          dot.bindTooltip(
            `<strong>${escapeHtml(track.truck_plate || track.user_name)}</strong> · ${escapeHtml(
              pt.recorded_at.slice(11, 19)
            )} (${speedKmh} km/h${isStop ? ' · Stop' : ''})`,
            { direction: 'top', className: 'mg-map-tooltip' }
          );
          dot.addTo(grp);
        });
      }

      if (track.latest) {
        const ll: [number, number] = [track.latest.latitude, track.latest.longitude];
        bounds.push(ll);
        const speedKmh = Math.round((track.speed_mps || 0) * 3.6);
        const label = track.truck_plate || track.user_name;
        const routeKm = snapped ? ` · ${(snapped.distance_m / 1000).toFixed(1)} km` : '';
        const marker = L.marker(ll, {
          pane: gpsMarkerPane,
          icon: createTruckMarkerIcon(label, color),
          zIndexOffset: 2000,
        });
        marker.bindPopup(
          `<div style="min-width:210px">
            <strong style="color:#12334b">${escapeHtml(label)}</strong><br/>
            <span style="font-size:12px;color:#49616c">${escapeHtml(track.user_name)} · ${escapeHtml(track.device_label)}</span><br/>
            <div style="margin-top:6px;font-size:12px">
              Speed: <b>${speedKmh} km/h</b>${routeKm}<br/>
              Accuracy: <b>${track.accuracy_m ?? '—'} m</b><br/>
              Zone: <b>${escapeHtml(track.active_geofence_label || 'En route')}</b><br/>
              Last fix: ${escapeHtml(track.latest.recorded_at)}
            </div>
          </div>`
        );
        marker.addTo(grp);
      }
    });

    if (!firstFitRef.current && bounds.length > 0) {
      firstFitRef.current = true;
      map.fitBounds(L.latLngBounds(bounds), { padding: [50, 50], maxZoom: 13 });
    }
  }, [tracks, selectedIds, roadRoutes, snapToRoads, showBreadcrumbs]);

  const toggleSimulator = async (action: 'start' | 'stop' | 'step') => {
    try {
      const res = await apiFetch<{ ok: boolean; running: boolean }>('/api/simulator', {
        method: 'POST',
        body: JSON.stringify({ action, device_id: shareDeviceId || 1 }),
      });
      setSimRunning(res.running);
      if (action === 'step') await loadSnapshot(selectedDate);
    } catch {
      // Ignore
    }
  };

  const createShareLink = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ ok: boolean; shareLink: ShareLink }>('/api/share-links', {
        method: 'POST',
        body: JSON.stringify({
          device_id: shareDeviceId,
          label: shareLabel || undefined,
          target_geofence_id: shareTargetGfId ? Number(shareTargetGfId) : undefined,
        }),
      });
      setShareLinks((prev) => [res.shareLink, ...prev]);
      setShareLabel('');
      setShareModalOpen(false);
    } catch {
      // Ignore
    }
  };

  const revokeShareLink = async (token: string) => {
    await apiFetch(`/api/share-links/${encodeURIComponent(token)}`, { method: 'DELETE' });
    setShareLinks((prev) => prev.filter((s) => s.token !== token));
  };

  const copyShareUrl = (token: string) => {
    const url = `${window.location.origin}/?share=${encodeURIComponent(token)}`;
    navigator.clipboard?.writeText(url);
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2000);
  };

  const focusTruck = (track: TrackSummary) => {
    if (!track.latest || !mapRef.current) return;
    mapRef.current.map.setView([track.latest.latitude, track.latest.longitude], 15, {
      animate: true,
    });
  };

  const fitAllGeofences = () => {
    if (!mapRef.current || filteredGeofences.length === 0) return;
    const pts = filteredGeofences.map((g) => [g.latitude, g.longitude] as [number, number]);
    mapRef.current.map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 13 });
  };

  const canControlSim = user.role === 'site_admin' || user.role === 'staff_encoder';

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#dfe8eb] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-widest text-[#126d67]">
              Live Monitoring &amp; Location Sharing
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                wsConnected
                  ? 'bg-[#eaf7ef] text-[#1f6f3d]'
                  : 'bg-amber-50 text-amber-700'
              }`}
            >
              <Radio className="w-3 h-3" />
              {wsConnected ? 'WebSocket Real-Time' : '15s Auto-Refresh'}
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-50 text-cyan-800 border border-cyan-200">
              <MapPin className="w-3 h-3" /> {filteredGeofences.length} Geofence Points
            </span>
          </div>
          <p className="text-xs text-[#607781] mt-1">
            Cyan dots mark saved customer stores; amber markers mark Plants/Depots. Click any
            geofence point to inspect its radius or track live truck convoys.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={fitAllGeofences}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#dfe8eb] hover:border-[#0c8b80] text-xs font-semibold text-[#12334b] cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5 text-[#126d67]" /> Fit All Geofences
          </button>

          {canControlSim && (
            <div className="flex items-center gap-1.5 bg-[#f3f6f9] border border-[#dfe8eb] rounded-xl p-1">
              <button
                type="button"
                onClick={() => toggleSimulator(simRunning ? 'stop' : 'start')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition ${
                  simRunning
                    ? 'bg-amber-600 text-white'
                    : 'bg-[#126d67] text-white hover:bg-[#0e5853]'
                }`}
              >
                {simRunning ? (
                  <>
                    <Pause className="w-3.5 h-3.5" /> Pause Live Demo
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" /> Simulate Truck 6 Route
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => toggleSimulator('step')}
                title="Advance simulated GPS 1 step"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#dfe8eb] text-xs font-semibold text-[#183244] hover:border-[#0c8b80] cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5" /> Step
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShareModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#12334b] hover:bg-[#1a4362] text-white text-xs font-semibold cursor-pointer transition"
          >
            <Share2 className="w-3.5 h-3.5" /> Share Live Location
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[290px_1fr_300px] gap-4">
        <aside className="bg-white border border-[#dfe8eb] rounded-2xl p-4 flex flex-col gap-4 max-h-[680px]">
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-bold text-[#12334b]">Active Units ({tracks.length})</h3>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set(tracks.map((t) => t.device_id)))}
                  className="text-[11px] font-semibold text-[#126d67] hover:underline cursor-pointer"
                >
                  All
                </button>
                <span className="text-[#cbd5e1]">·</span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-[11px] font-semibold text-[#607781] hover:underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>

            <label className="block text-[11px] font-semibold text-[#607781] mb-1">
              Route date
            </label>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                firstFitRef.current = false;
                setSelectedDate(e.target.value);
              }}
              className="w-full px-3 py-1.5 rounded-xl border border-[#d5deea] text-xs mb-3"
            />

            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {tracks.map((t, idx) => {
                const color = ROUTE_COLORS[idx % ROUTE_COLORS.length];
                const checked = selectedIds.has(t.device_id);
                const speedKmh = Math.round((t.speed_mps || 0) * 3.6);
                return (
                  <div
                    key={t.device_id}
                    className={`p-2.5 rounded-xl border transition ${
                      checked
                        ? 'border-[#b7dcd8] bg-[#f4fbfa]'
                        : 'border-[#e6edef] bg-white opacity-75'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(t.device_id)) next.delete(t.device_id);
                              else next.add(t.device_id);
                              return next;
                            });
                          }}
                          className="rounded accent-[#126d67]"
                        />
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ background: color }}
                        />
                        <span className="text-xs font-bold text-[#12334b]">
                          {t.truck_plate || t.device_label}
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => focusTruck(t)}
                        className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white border border-[#dfe8eb] text-[#126d67] hover:border-[#0c8b80] cursor-pointer"
                      >
                        Focus
                      </button>
                    </div>
                    <div className="mt-1.5 pl-6 text-[11px] text-[#607781] space-y-0.5">
                      <div>{t.user_name}</div>
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[#183244] truncate">
                          {t.active_geofence_label || 'On highway'}
                        </span>
                        <span className="shrink-0 ml-1">
                          {speedKmh} km/h
                          {roadRoutes[t.device_id]
                            ? ` · ${(roadRoutes[t.device_id].distance_m / 1000).toFixed(1)} km`
                            : ''}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="border-t border-[#e6edef] pt-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#12334b] flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#126d67]" /> Map Layers
              </span>
              <label className="flex items-center gap-1.5 text-[11px] font-medium text-[#49616c] cursor-pointer">
                <input
                  type="checkbox"
                  checked={showAllRadii}
                  onChange={(e) => setShowAllRadii(e.target.checked)}
                  className="accent-[#126d67]"
                />
                Show radii
              </label>
            </div>
            <div className="flex flex-wrap gap-3 text-[11px] font-medium text-[#49616c]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={snapToRoads}
                  onChange={(e) => setSnapToRoads(e.target.checked)}
                  className="accent-[#075fc5]"
                />
                Road-snap route
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showBreadcrumbs}
                  onChange={(e) => setShowBreadcrumbs(e.target.checked)}
                  className="accent-[#126d67]"
                />
                GPS breadcrumbs
              </label>
            </div>
            <input
              type="text"
              placeholder="Search geofence points…"
              value={geofenceFilter}
              onChange={(e) => setGeofenceFilter(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-[#d5deea] text-xs"
            />
            <div className="max-h-36 overflow-y-auto space-y-1">
              {filteredGeofences.slice(0, 30).map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setSelectedGeofenceId(g.id);
                    mapRef.current?.map.setView([g.latitude, g.longitude], 16, {
                      animate: true,
                    });
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between cursor-pointer ${
                    selectedGeofenceId === g.id
                      ? 'bg-blue-50 text-[#075fc5] font-bold'
                      : 'hover:bg-[#f3f6f9] text-[#12334b]'
                  }`}
                >
                  <span className="truncate font-medium">{g.name}</span>
                  <span className="text-[10px] text-[#607781] shrink-0 ml-2">
                    {g.radius_m}m
                  </span>
                </button>
              ))}
            </div>
          </div>
        </aside>

        <div className="bg-white border border-[#dfe8eb] rounded-2xl overflow-hidden flex flex-col h-[580px] isolate z-0">
          <div ref={mapHostRef} className="flex-1 w-full h-full" />
          <div className="px-4 py-2 bg-[#f7fafb] border-t border-[#e6edef] flex items-center justify-between text-xs text-[#607781]">
            <span>{statusMsg}</span>
            <span>Esri Satellite + OpenStreetMap · Pan &amp; zoom freely</span>
          </div>
        </div>

        <aside className="bg-white border border-[#dfe8eb] rounded-2xl p-4 flex flex-col gap-4 max-h-[680px]">
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-bold text-[#12334b] flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-[#126d67]" /> Geofence Triggers
              </h3>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#eef4f5] text-[#49616c]">
                {events.length}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {events.length === 0 ? (
                <p className="text-xs text-[#607781]">
                  Waiting for truck geofence transitions…
                </p>
              ) : (
                events.map((ev) => {
                  const badgeClass =
                    ev.event_type === 'ENTERED'
                      ? 'bg-[#eaf7ef] text-[#1f6f3d] border-[#cce7d2]'
                      : ev.event_type === 'EXITED'
                      ? 'bg-sky-50 text-sky-700 border-sky-200'
                      : ev.event_type === 'DWELL'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-rose-50 text-rose-700 border-rose-200';
                  return (
                    <div
                      key={ev.id}
                      onClick={() => {
                        if (ev.geofence_id) setSelectedGeofenceId(ev.geofence_id);
                        mapRef.current?.map.setView([ev.latitude, ev.longitude], 16, {
                          animate: true,
                        });
                      }}
                      className="p-2.5 rounded-xl border border-[#e6edef] hover:border-[#0c8b80] bg-[#fbfdfd] cursor-pointer transition"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${badgeClass}`}
                        >
                          {ev.event_type}
                        </span>
                        <span className="text-[10px] text-[#607781]">
                          {ev.recorded_at.slice(11, 19)}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-bold text-[#12334b] truncate">
                        {ev.geofence_name}
                      </div>
                      <div className="text-[11px] text-[#607781] flex justify-between mt-0.5">
                        <span>{ev.truck_plate || ev.driver_name}</span>
                        {ev.auto_logged_run_id && (
                          <span className="text-[#126d67] font-semibold">Run synced</span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="border-t border-[#e6edef] pt-3">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#607781]">
                Active Share Links ({shareLinks.length})
              </h3>
            </div>
            <div className="space-y-2 max-h-40 overflow-y-auto">
              {shareLinks.map((link) => (
                <div
                  key={link.token}
                  className="p-2.5 rounded-xl bg-[#f3f6f9] border border-[#dfe8eb] text-xs"
                >
                  <div className="font-semibold text-[#12334b] truncate">{link.label}</div>
                  <div className="text-[11px] text-[#607781] mb-2">
                    {link.truck_plate}{' '}
                    {link.target_geofence_name ? `→ ${link.target_geofence_name}` : ''}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenShareToken(link.token)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#126d67] text-white text-[11px] font-semibold cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" /> Open
                    </button>
                    <button
                      type="button"
                      onClick={() => copyShareUrl(link.token)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#dfe8eb] text-[11px] font-semibold text-[#183244] cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedToken === link.token ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() => revokeShareLink(link.token)}
                      title="Revoke share link"
                      className="ml-auto p-1 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>

      {shareModalOpen && (
        <div className="fixed inset-0 z-[1100] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-[#dfe8eb] rounded-2xl max-w-md w-full p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-[#126d67]" />
                <h3 className="text-base font-bold text-[#12334b]">
                  Create Live Location Share Link
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShareModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold cursor-pointer"
              >
                ×
              </button>
            </div>
            <p className="text-xs text-[#607781] mb-4">
              Share a temporary read-only tracking view for customers or coordinators with live ETA
              to a destination geofence.
            </p>
            <form onSubmit={createShareLink} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#49616c] mb-1">
                  Truck / Device
                </label>
                <select
                  value={shareDeviceId}
                  onChange={(e) => setShareDeviceId(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl border border-[#d5deea] text-sm"
                >
                  {tracks.map((t) => (
                    <option key={t.device_id} value={t.device_id}>
                      {t.truck_plate || t.device_label} — {t.user_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#49616c] mb-1">
                  Target Destination Geofence (optional, for ETA)
                </label>
                <select
                  value={shareTargetGfId}
                  onChange={(e) => setShareTargetGfId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#d5deea] text-sm"
                >
                  <option value="">No specific target (live position only)</option>
                  {geofences.slice(0, 120).map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.radius_m}m)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#49616c] mb-1">
                  Share Label
                </label>
                <input
                  type="text"
                  placeholder="e.g. Afternoon Refill · Santiago Delivery"
                  value={shareLabel}
                  onChange={(e) => setShareLabel(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#d5deea] text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShareModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#dfe8eb] text-xs font-semibold text-[#49616c] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#126d67] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5" /> Generate Share Link
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
