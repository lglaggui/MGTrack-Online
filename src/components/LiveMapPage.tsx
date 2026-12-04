import L from 'leaflet';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Flame,
  MapPin,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  Navigation,
  Play,
  Plus,
  Route as RouteIcon,
  Search,
  Send,
  Share2,
  Square,
  StepForward,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { apiFetch, connectTrackingWs } from '../client/api';
import { useDisplayMode } from '../client/displayMode';
import { useLiteMode } from '../client/liteMode';
import {
  buildSpeedRouteData,
  classifyCurrentState,
  getDefaultTruckColor,
  SPEED_BAND_META,
  type SpeedRouteData,
} from '../shared/routeSpeedSegments';
import type {
  CustomerSuggestion,
  DispatchMessage,
  ExceptionAlert,
  FleetTruck,
  Geofence,
  GeofenceEvent,
  GeofenceTrafficAnalysisResponse,
  GeofenceTrafficStat,
  RoadRouteResult,
  ShareLink,
  TrackSummary,
  TruckRun,
  User,
} from '../shared/types';
import { FloatingToast, useFloatingToast } from './FloatingToast';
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
import { UnitTelemetryStrip } from './UnitTelemetryStrip';

const ROUTE_COLORS = ['#0f766e', '#1d4ed8', '#7c3aed', '#be185d', '#c2410c'];

function manilaToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function manilaNowTimestamp(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .format(new Date())
    .slice(0, 19);
}

function daysSince(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const ms = Date.parse(dateStr.slice(0, 10));
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((Date.now() - ms) / 86_400_000));
}

function formatSignalFreshness(ts: string | null | undefined): {
  label: string;
  toneClass: string;
} {
  if (!ts) return { label: 'No GPS fix', toneClass: 'text-[#94a3b8]' };
  const parsed = Date.parse(ts.replace(' ', 'T') + '+08:00');
  if (!Number.isFinite(parsed)) return { label: ts.slice(11, 16), toneClass: 'text-[#64748b]' };
  const ageSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
  if (ageSec < 90) return { label: 'Live now', toneClass: 'text-[#0f766e]' };
  if (ageSec < 3600) {
    return { label: `${Math.floor(ageSec / 60)}m ago`, toneClass: 'text-[#0369a1]' };
  }
  const hrs = Math.floor(ageSec / 3600);
  return {
    label: hrs < 24 ? `${hrs}h ago` : `${Math.floor(hrs / 24)}d ago`,
    toneClass: 'text-[#b45309]',
  };
}

export interface MapFocusRequest {
  kind: 'truck' | 'geofence';
  id?: number;
  plate?: string;
  nonce: number;
}

interface LiveMapPageProps {
  user: User;
  focusRequest?: MapFocusRequest | null;
}

export const LiveMapPage: React.FC<LiveMapPageProps> = ({ user, focusRequest }) => {
  const [date, setDate] = useState(manilaToday);
  const [tracks, setTracks] = useState<TrackSummary[]>([]);
  const [geofences, setGeofences] = useState<Geofence[]>([]);
  const [events, setEvents] = useState<GeofenceEvent[]>([]);
  const [alerts, setAlerts] = useState<ExceptionAlert[]>([]);
  const [pendingSuggestions, setPendingSuggestions] = useState<CustomerSuggestion[]>([]);
  const [trucks, setTrucks] = useState<FleetTruck[]>([]);
  const [runs, setRuns] = useState<TruckRun[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<number | null>(null);
  const [hiddenDeviceIds, setHiddenDeviceIds] = useState<Set<number>>(new Set());
  const [roadRoutes, setRoadRoutes] = useState<Record<number, RoadRouteResult>>({});
  const [plannedRoutes, setPlannedRoutes] = useState<Record<number, RoadRouteResult>>({});
  const [messages, setMessages] = useState<DispatchMessage[]>([]);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [wsLive, setWsLive] = useState(false);
  const [simulatorRunning, setSimulatorRunning] = useState(false);

  // Interactive controls & Map Layers
  const [zoneFilter, setZoneFilter] = useState<'all' | 'customer' | 'overdue' | 'plant'>('all');
  const [baseLayer, setBaseLayer] = useState<MapBaseLayerId>(() => getSavedMapBaseLayer());
  const [showSatelliteLabels, setShowSatelliteLabels] = useState(true);
  const [layersPanelOpen, setLayersPanelOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [legendOpen, setLegendOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false
  );
  const [showRadii, setShowRadii] = useState(true);
  const [showTrafficHeatmap, setShowTrafficHeatmap] = useState(false);
  const [showPlannedCorridor, setShowPlannedCorridor] = useState(true);
  const [showSpeedClues, setShowSpeedClues] = useState(true);
  const [showOffRoadTrail, setShowOffRoadTrail] = useState(true);
  const [truckFilterQuery, setTruckFilterQuery] = useState('');
  const [trackRoleFilter, setTrackRoleFilter] = useState<'all' | 'live' | 'delivery' | 'staff'>('all');
  const [sideTab, setSideTab] = useState<'trucks' | 'alerts' | 'events' | 'comms'>('trucks');

  // 30-day Geofence Traffic Analysis modal state
  const [trafficAnalysisOpen, setTrafficAnalysisOpen] = useState(false);
  const [trafficData, setTrafficData] = useState<GeofenceTrafficAnalysisResponse | null>(null);
  const [trafficLoading, setTrafficLoading] = useState(false);
  const [trafficError, setTrafficError] = useState<string | null>(null);
  const [trafficSearch, setTrafficSearch] = useState('');
  const [trafficTierFilter, setTrafficTierFilter] = useState<'all' | 'high' | 'medium' | 'low' | 'none'>('all');
  const [trafficZoneTypeFilter, setTrafficZoneTypeFilter] = useState<'all' | 'customer' | 'plant'>('all');

  // Click-to-Act Panel state (either selected geofence or clicked map point)
  const [activeGf, setActiveGf] = useState<Geofence | null>(null);
  const [clickedPoint, setClickedPoint] = useState<{ lat: number; lon: number } | null>(null);
  const [dispatchPlate, setDispatchPlate] = useState('');
  const [dispatchQty, setDispatchQty] = useState('20');
  const [dispatchNote, setDispatchNote] = useState('');
  const [editRadius, setEditRadius] = useState('150');
  const [editContact, setEditContact] = useState('');
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newMunicipality, setNewMunicipality] = useState('Alicia');
  const { toast: actionToast, notify, dismiss } = useFloatingToast(3800);

  // Share Modal state
  const [shareOpen, setShareOpen] = useState(false);
  const [shareTargetGfId, setShareTargetGfId] = useState<string>('');
  const [shareLabel, setShareLabel] = useState('');
  const [shareLinks, setShareLinks] = useState<ShareLink[]>([]);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Edit Suggestion & Confirm Dialog state
  const [editingSug, setEditingSug] = useState<CustomerSuggestion | null>(null);
  const [esName, setEsName] = useState('');
  const [esNotes, setEsNotes] = useState('');
  const [esLat, setEsLat] = useState('');
  const [esLon, setEsLon] = useState('');
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [liveClockTick, setLiveClockTick] = useState(0);

  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const mapLayerRef = useRef<ReturnType<typeof createMgTrackMap> | null>(null);
  const heatmapGroupRef = useRef<L.LayerGroup | null>(null);
  const geofenceGroupRef = useRef<L.LayerGroup | null>(null);
  const dynamicGroupRef = useRef<L.LayerGroup | null>(null);
  const clickedMarkerRef = useRef<L.CircleMarker | null>(null);
  const truckLayersRef = useRef<
    Map<
      number,
      {
        plannedCasing: L.Polyline;
        plannedLine: L.Polyline;
        rawLine: L.Polyline;
        roadCasing: L.Polyline;
        roadLine: L.Polyline;
        speedGroup: L.LayerGroup;
        marker: L.Marker | null;
        iconKey: string;
      }
    >
  >(new Map());
  const lastRouteFetchRef = useRef<
    Record<number, { count: number; fetchedAtMs: number; date: string }>
  >({});
  const handledFocusNonceRef = useRef<number | null>(null);
  const hasWsConnectedRef = useRef<boolean>(false);
  const needsWsResyncRef = useRef<boolean>(false);
  const overlayStateRef = useRef({
    activeGf: false,
    clickedPoint: false,
    layersPanelOpen: false,
    legendOpen: false,
  });
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'unsupported'
  );

  const [liteMode] = useLiteMode();
  const { displayProfile, setProfile, wallboardFullscreen, setWallboard } = useDisplayMode();
  const canManage = user.role === 'site_admin' || user.role === 'staff_encoder';
  const isAdmin = user.role === 'site_admin';

  useEffect(() => {
    const t = window.setTimeout(() => {
      mapLayerRef.current?.map.invalidateSize();
    }, 80);
    return () => window.clearTimeout(t);
  }, [displayProfile, wallboardFullscreen]);

  overlayStateRef.current = {
    activeGf: activeGf !== null,
    clickedPoint: clickedPoint !== null,
    layersPanelOpen,
    legendOpen,
  };

  const fetchLive = async (targetDate = date) => {
    const [res, msgRes, runsRes] = await Promise.all([
      apiFetch<{
        ok: boolean;
        simulator_running: boolean;
        tracks: TrackSummary[];
        geofences: Geofence[];
        geofence_events: GeofenceEvent[];
        exception_alerts: ExceptionAlert[];
        pending_suggestions: CustomerSuggestion[];
      }>(`/api/live-locations?date=${encodeURIComponent(targetDate)}`),
      apiFetch<{ messages: DispatchMessage[] }>('/api/messages').catch(() => ({
        messages: [] as DispatchMessage[],
      })),
      apiFetch<{ runs: TruckRun[] }>(`/api/runs?date=${encodeURIComponent(targetDate)}`).catch(() => ({
        runs: [] as TruckRun[],
      })),
    ]);
    setLoadError(null);
    setTracks(res.tracks);
    setGeofences(res.geofences);
    setEvents(res.geofence_events);
    setAlerts(res.exception_alerts || []);
    setPendingSuggestions(res.pending_suggestions || []);
    setMessages(msgRes.messages || []);
    setRuns(runsRes.runs || []);
    setSimulatorRunning(res.simulator_running);
    setSelectedDeviceId((prev) => prev ?? res.tracks[0]?.device_id ?? null);
  };

  const fetchRoadRoutes = async (targetTracks: TrackSummary[], targetDate: string) => {
    if (targetTracks.length === 0) return;
    const nowMs = Date.now();
    const minIntervalMs = liteMode ? 30_000 : 6000;
    const dueTracks = targetTracks.filter((t) => {
      if (liteMode && selectedDeviceId !== null && t.device_id !== selectedDeviceId) {
        return false;
      }
      const prev = lastRouteFetchRef.current[t.device_id];
      if (!prev || prev.date !== targetDate) return true;
      const countDelta = Math.abs(t.points.length - prev.count);
      if (countDelta === 0) return false;
      return countDelta >= (liteMode ? 5 : 2) || nowMs - prev.fetchedAtMs >= minIntervalMs;
    });
    if (dueTracks.length === 0) return;

    for (const t of dueTracks) {
      lastRouteFetchRef.current[t.device_id] = {
        count: t.points.length,
        fetchedAtMs: nowMs,
        date: targetDate,
      };
    }

    const entries = await Promise.all(
      dueTracks.map(async (t) => {
        try {
          const r = await apiFetch<{
            ok: boolean;
            road: RoadRouteResult;
            planned_road?: RoadRouteResult;
          }>(`/api/routes/snap?date=${encodeURIComponent(targetDate)}&device_id=${t.device_id}`);
          return [t.device_id, r.road, r.planned_road] as const;
        } catch {
          return null;
        }
      })
    );
    setRoadRoutes((prev) => {
      const next = { ...prev };
      for (const item of entries) {
        if (item) next[item[0]] = item[1];
      }
      return next;
    });
    setPlannedRoutes((prev) => {
      const next = { ...prev };
      for (const item of entries) {
        if (item && item[2]) next[item[0]] = item[2];
      }
      return next;
    });
  };

  const fetchTrafficAnalysis = async () => {
    setTrafficLoading(true);
    setTrafficError(null);
    try {
      const res = await apiFetch<GeofenceTrafficAnalysisResponse>(
        '/api/analytics/geofence-traffic?days=30'
      );
      setTrafficData(res);
    } catch (err: unknown) {
      setTrafficError(err instanceof Error ? err.message : 'Unable to load 30-day traffic data.');
    } finally {
      setTrafficLoading(false);
    }
  };

  useEffect(() => {
    apiFetch<{ trucks: FleetTruck[] }>('/api/fleet')
      .then((res) => {
        setTrucks(res.trucks);
        if (res.trucks[0]) setDispatchPlate(res.trucks[0].plate_number);
      })
      .catch((err: unknown) => {
        setLoadError(err instanceof Error ? err.message : 'Unable to load fleet data.');
      });
    fetchTrafficAnalysis().catch(() => {});
  }, []);

  useEffect(() => {
    fetchLive(date).catch((err: unknown) => {
      setLoadError(err instanceof Error ? err.message : 'Unable to load live map data.');
    });
    const disconnect = connectTrackingWs(
      (msg) => {
        if (msg.type === 'location:update') {
          if (msg.point?.recorded_at && !msg.point.recorded_at.startsWith(date)) {
            return;
          }
          setTracks((prev) =>
            prev.map((t) => (t.device_id === msg.track.device_id ? msg.track : t))
          );
        } else if (msg.type === 'geofence:event') {
          setEvents((prev) => [msg.event, ...prev].slice(0, 40));
          const ev = msg.event;
          const evTitle = `${ev.event_type}: ${ev.geofence_name}`;
          const evBody = `${ev.truck_plate || ev.driver_name}${
            ev.dwell_seconds ? ` · ${Math.max(1, Math.round(ev.dwell_seconds / 60))} min dwell` : ''
          }`;
          notify(`${evTitle} · ${evBody}`);
          if (
            typeof window !== 'undefined' &&
            'Notification' in window &&
            window.Notification.permission === 'granted' &&
            (ev.zone_type === 'customer' || ev.event_type === 'UNMATCHED_STOP')
          ) {
            try {
              new window.Notification(evTitle, { body: evBody, tag: `gf-${ev.id}` });
            } catch {
              // Ignore restricted notification context
            }
          }
        } else if (msg.type === 'alert:created') {
          setAlerts((prev) => [msg.alert, ...prev].slice(0, 30));
          if (msg.alert.alert_type === 'low_battery') {
            const label = msg.alert.truck_plate || msg.alert.driver_name;
            notify(`Low Battery Alert: ${msg.alert.title}`);
            if (
              typeof window !== 'undefined' &&
              'Notification' in window &&
              window.Notification.permission === 'granted'
            ) {
              try {
                new window.Notification(`Low Battery · ${label}`, {
                  body: msg.alert.details || msg.alert.title,
                  tag: `batt-${msg.alert.device_id}`,
                });
              } catch {
                // Ignore restricted notification context
              }
            }
          }
        } else if (msg.type === 'message:created') {
          setMessages((prev) =>
            prev.some((m) => m.id === msg.message.id) ? prev : [msg.message, ...prev].slice(0, 120)
          );
        } else if (msg.type === 'device:status') {
          setTracks((prev) =>
            prev.map((t) =>
              t.device_id === msg.device.id
                ? {
                    ...t,
                    last_seen_at: msg.device.last_seen_at ?? t.last_seen_at,
                    speed_mps: msg.device.speed_mps ?? t.speed_mps,
                    is_sharing_live: msg.device.is_sharing_live,
                    tracking_paused_at: msg.device.tracking_paused_at,
                    battery_pct: msg.device.battery_pct ?? t.battery_pct,
                    battery_charging: msg.device.battery_charging ?? t.battery_charging,
                    signal_bars: msg.device.signal_bars ?? t.signal_bars,
                    signal_type: msg.device.signal_type ?? t.signal_type,
                    signal_rtt_ms: msg.device.signal_rtt_ms ?? t.signal_rtt_ms,
                    motion_state: msg.device.motion_state ?? t.motion_state,
                    walk_distance_m: msg.device.walk_distance_m ?? t.walk_distance_m,
                    anchor_latitude: msg.device.anchor_latitude ?? t.anchor_latitude,
                    anchor_longitude: msg.device.anchor_longitude ?? t.anchor_longitude,
                    jitter_suppressed_count:
                      msg.device.jitter_suppressed_count ?? t.jitter_suppressed_count,
                    last_filter_reason: msg.device.last_filter_reason ?? t.last_filter_reason,
                  }
                : t
            )
          );
        } else if (msg.type === 'run:update') {
          if (msg.run.run_date === date) {
            setRuns((prev) => {
              const idx = prev.findIndex((r) => r.id === msg.run.id);
              if (idx === -1) return [msg.run, ...prev];
              const next = [...prev];
              next[idx] = msg.run;
              return next;
            });
          }
        }
      },
      {
        onStatusChange: (connected) => {
          setWsLive(connected);
          if (connected) {
            if (needsWsResyncRef.current) {
              needsWsResyncRef.current = false;
              fetchLive(date).catch(() => {});
            }
            hasWsConnectedRef.current = true;
          } else if (hasWsConnectedRef.current) {
            needsWsResyncRef.current = true;
          }
        },
      }
    );
    return disconnect;
  }, [date]);

  const pointsKey = tracks.map((t) => `${t.device_id}:${t.points.length}`).join(',');
  useEffect(() => {
    if (tracks.length > 0) {
      fetchRoadRoutes(tracks, date).catch(() => {});
    }
  }, [pointsKey, date, liteMode, selectedDeviceId]);

  // Handle focus requests from Global Top Search or Directory & Fleet
  useEffect(() => {
    if (!focusRequest || !mapLayerRef.current) return;
    if (handledFocusNonceRef.current === focusRequest.nonce) return;
    const { map } = mapLayerRef.current;
    if (focusRequest.kind === 'truck') {
      if (tracks.length === 0) return;
      const tr =
        tracks.find((t) => t.device_id === focusRequest.id) ||
        tracks.find(
          (t) =>
            focusRequest.plate &&
            (t.truck_plate || '').toLowerCase() === focusRequest.plate.toLowerCase()
        );
      if (tr) {
        handledFocusNonceRef.current = focusRequest.nonce;
        setSelectedDeviceId(tr.device_id);
        if (tr.latest) {
          map.flyTo([tr.latest.latitude, tr.latest.longitude], 14, { duration: 0.7 });
        }
      }
    } else if (focusRequest.kind === 'geofence' && focusRequest.id) {
      if (geofences.length === 0) return;
      const gf = geofences.find((g) => g.id === focusRequest.id);
      if (gf) {
        handledFocusNonceRef.current = focusRequest.nonce;
        map.closePopup();
        setLegendOpen(false);
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
          setLayersPanelOpen(false);
        }
        setActiveGf(gf);
        setClickedPoint(null);
        setEditRadius(String(gf.radius_m));
        setEditContact(gf.contact_number || '');
        map.flyTo([gf.latitude, gf.longitude], 16, { duration: 0.7 });
      }
    }
  }, [focusRequest, geofences.length, tracks.length]);

  useEffect(() => {
    const iv = window.setInterval(() => setLiveClockTick((n) => n + 1), 15000);
    return () => window.clearInterval(iv);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmDialog) {
        if (!confirmBusy) setConfirmDialog(null);
      } else if (editingSug) {
        setEditingSug(null);
      } else if (trafficAnalysisOpen) {
        setTrafficAnalysisOpen(false);
      } else if (shareOpen) {
        setShareOpen(false);
      } else if (activeGf || clickedPoint) {
        setActiveGf(null);
        setClickedPoint(null);
      } else if (layersPanelOpen || legendOpen) {
        setLayersPanelOpen(false);
        setLegendOpen(false);
      }
      mapLayerRef.current?.map.closePopup();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDialog, confirmBusy, editingSug, trafficAnalysisOpen, shareOpen, activeGf, clickedPoint, layersPanelOpen, legendOpen]);

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!mapHostRef.current || mapLayerRef.current) return;
    const layers = createMgTrackMap(mapHostRef.current, [16.77, 121.66], 11, {
      defaultLayer: baseLayer,
      showSatelliteLabels,
      showBuiltInLayerControl: false,
      zoomPosition: 'bottomright',
    });
    mapLayerRef.current = layers;
    heatmapGroupRef.current = L.layerGroup().addTo(layers.map);
    geofenceGroupRef.current = L.layerGroup().addTo(layers.map);
    dynamicGroupRef.current = L.layerGroup().addTo(layers.map);

    layers.map.on('popupopen', () => {
      setLayersPanelOpen(false);
      setLegendOpen(false);
      setActiveGf(null);
      setClickedPoint(null);
    });

    layers.map.on('click', (evt: L.LeafletMouseEvent) => {
      const ov = overlayStateRef.current;
      const hadOverlay = ov.activeGf || ov.clickedPoint || ov.layersPanelOpen || ov.legendOpen;
      setLayersPanelOpen(false);
      setLegendOpen(false);
      setActiveGf(null);
      if (hadOverlay) {
        setClickedPoint(null);
        return;
      }
      if (!canManage) return;
      setClickedPoint({
        lat: Number(evt.latlng.lat.toFixed(6)),
        lon: Number(evt.latlng.lng.toFixed(6)),
      });
    });

    return () => {
      truckLayersRef.current.clear();
      clickedMarkerRef.current = null;
      layers.map.remove();
      mapLayerRef.current = null;
    };
  }, [canManage]);

  const speedRouteByDevice = useMemo(() => {
    const map = new Map<number, SpeedRouteData>();
    const isViewingToday = date === manilaToday();
    const liveNowTs = manilaNowTimestamp();
    for (const tr of tracks) {
      const road = roadRoutes[tr.device_id];
      const snapped = road && road.coordinates.length >= 2 ? road.coordinates : undefined;
      const asOfTimestamp = isViewingToday
        ? tr.is_sharing_live
          ? liveNowTs
          : tr.last_seen_at && tr.last_seen_at.startsWith(date)
          ? tr.last_seen_at
          : null
        : tr.last_seen_at && tr.last_seen_at.startsWith(date)
        ? tr.last_seen_at
        : null;
      map.set(tr.device_id, buildSpeedRouteData(tr.points, snapped, { asOfTimestamp }));
    }
    return map;
  }, [tracks, roadRoutes, date, liveClockTick]);

  const truckColorByPlate = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of trucks) {
      if (t.route_color) {
        map.set(t.plate_number.trim().toLowerCase(), t.route_color);
      }
    }
    return map;
  }, [trucks]);

  const convoyByPlate = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of runs) {
      if (r.status !== 'cancelled' && r.convoy_code) {
        map.set(r.truck_plate.trim().toLowerCase(), r.convoy_code);
      }
    }
    return map;
  }, [runs]);

  const resolveTrackColor = (tr: TrackSummary, idx: number): string => {
    if (tr.truck_plate) {
      const assigned = truckColorByPlate.get(tr.truck_plate.trim().toLowerCase());
      if (assigned) return assigned;
    }
    return tr.route_color || getDefaultTruckColor(tr.truck_plate || tr.device_id) || ROUTE_COLORS[idx % ROUTE_COLORS.length];
  };

  const filteredGeofences = useMemo(() => {
    return geofences.filter((g) => {
      if (zoneFilter === 'plant') return g.zone_type === 'plant';
      if (zoneFilter === 'customer') return g.zone_type === 'customer';
      if (zoneFilter === 'overdue') {
        const d = daysSince(g.last_delivered_at);
        return g.zone_type === 'customer' && (d === null || d >= 7);
      }
      return true;
    });
  }, [geofences, zoneFilter]);

  const trafficByGfId = useMemo(() => {
    const map = new Map<number, GeofenceTrafficStat>();
    if (trafficData?.traffic_stats) {
      for (const s of trafficData.traffic_stats) {
        map.set(s.geofence_id, s);
      }
    }
    return map;
  }, [trafficData]);

  // Render 30-Day Traffic Heatmap Rings on Canvas when enabled
  useEffect(() => {
    if (!mapLayerRef.current || !heatmapGroupRef.current) return;
    const { radiusCanvas } = mapLayerRef.current;
    const heatGrp = heatmapGroupRef.current;
    heatGrp.clearLayers();

    if (!showTrafficHeatmap) return;

    for (const gf of filteredGeofences) {
      const stat = trafficByGfId.get(gf.id);
      if (!stat || stat.total_visits_30d <= 0) continue;

      const tierColor =
        stat.traffic_tier === 'high'
          ? '#dc2626'
          : stat.traffic_tier === 'medium'
          ? '#d97706'
          : '#0284c7';
      const haloColor =
        stat.traffic_tier === 'high'
          ? '#ef4444'
          : stat.traffic_tier === 'medium'
          ? '#f59e0b'
          : '#06b6d4';

      // Outer diffused thermal halo
      L.circle([gf.latitude, gf.longitude], {
        renderer: radiusCanvas,
        radius: Math.max(gf.radius_m * 2.2, 180 + stat.heat_intensity * 420),
        stroke: false,
        fillColor: haloColor,
        fillOpacity: Number((0.12 + stat.heat_intensity * 0.22).toFixed(2)),
        interactive: false,
      }).addTo(heatGrp);

      // Mid thermal ring
      L.circle([gf.latitude, gf.longitude], {
        renderer: radiusCanvas,
        radius: Math.max(gf.radius_m * 1.45, 110 + stat.heat_intensity * 240),
        stroke: false,
        fillColor: tierColor,
        fillOpacity: Number((0.18 + stat.heat_intensity * 0.24).toFixed(2)),
        interactive: false,
      }).addTo(heatGrp);

      // Hotspot core
      L.circle([gf.latitude, gf.longitude], {
        renderer: radiusCanvas,
        radius: Math.max(gf.radius_m * 0.85, 75 + stat.heat_intensity * 120),
        color: tierColor,
        weight: 1.5,
        opacity: 0.72,
        fillColor: tierColor,
        fillOpacity: Number((0.28 + stat.heat_intensity * 0.28).toFixed(2)),
        interactive: false,
      }).addTo(heatGrp);
    }
  }, [filteredGeofences, trafficByGfId, showTrafficHeatmap]);

  // Render Geofences on Canvas
  useEffect(() => {
    if (!mapLayerRef.current || !geofenceGroupRef.current) return;
    const { radiusCanvas, markerCanvas } = mapLayerRef.current;
    const grp = geofenceGroupRef.current;
    grp.clearLayers();

    for (const gf of filteredGeofences) {
      const isSelected = activeGf?.id === gf.id;
      const isPlant = gf.zone_type === 'plant';
      const staleDays = daysSince(gf.last_delivered_at);
      const isOverdue = !isPlant && staleDays !== null && staleDays >= 7;
      const heatStat = showTrafficHeatmap ? trafficByGfId.get(gf.id) : undefined;

      const color = isSelected
        ? '#0284c7'
        : isPlant
        ? '#f59e0b'
        : isOverdue
        ? '#ef4444'
        : '#14b8a6';

      if (showRadii || isSelected || isPlant) {
        if (isSelected || isPlant) {
          L.circle([gf.latitude, gf.longitude], {
            renderer: radiusCanvas,
            radius: gf.radius_m,
            color: '#ffffff',
            weight: isSelected ? 5 : 4.5,
            opacity: 0.92,
            fill: false,
          }).addTo(grp);
        }
        L.circle([gf.latitude, gf.longitude], {
          renderer: radiusCanvas,
          radius: gf.radius_m,
          color,
          weight: isSelected ? 2.8 : isPlant ? 2.8 : isOverdue ? 2.4 : 2.1,
          opacity: isSelected ? 1 : isPlant ? 0.95 : 0.88,
          fillColor: isSelected ? '#38bdf8' : color,
          fillOpacity: isSelected ? 0.24 : isPlant ? 0.2 : isOverdue ? 0.16 : 0.14,
        }).addTo(grp);
      }

      const marker = L.circleMarker([gf.latitude, gf.longitude], {
        renderer: markerCanvas,
        radius: isSelected ? 9.5 : isPlant ? 8.5 : 5.5,
        color: '#ffffff',
        weight: isSelected ? 2.8 : 2,
        fillColor: color,
        fillOpacity: 1,
      });

      const lastLabel = isPlant
        ? 'Plant Hub'
        : staleDays === null
        ? 'No recent delivery logged'
        : staleDays === 0
        ? 'Delivered today'
        : `Last served ${staleDays}d ago`;

      const heatSuffix =
        heatStat && heatStat.total_visits_30d > 0
          ? ` · 30d: ${heatStat.total_visits_30d} visits (${heatStat.avg_dwell_minutes}m avg · ${heatStat.unique_trucks_count} trucks)`
          : '';

      marker.bindTooltip(
        `${escapeHtml(gf.name)} (${gf.radius_m}m) · ${escapeHtml(lastLabel)}${escapeHtml(heatSuffix)}`,
        { direction: 'top', className: 'mg-map-tooltip' }
      );
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        mapLayerRef.current?.map.closePopup();
        setLegendOpen(false);
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
          setLayersPanelOpen(false);
        }
        setClickedPoint(null);
        setActiveGf(gf);
        setEditRadius(String(gf.radius_m));
        setEditContact(gf.contact_number || '');
      });
      marker.addTo(grp);
    }

    // Pending driver suggestions
    for (const sug of pendingSuggestions) {
      L.circleMarker([sug.latitude, sug.longitude], {
        renderer: markerCanvas,
        radius: 7,
        color: '#ffffff',
        weight: 2,
        fillColor: '#f59e0b',
        fillOpacity: 1,
      })
        .bindTooltip(`Pending Pin: ${escapeHtml(sug.possible_name || 'New Customer')}`, {
          direction: 'top',
          className: 'mg-map-tooltip',
        })
        .addTo(grp);
    }
  }, [filteredGeofences, pendingSuggestions, showRadii, activeGf, showTrafficHeatmap, trafficByGfId]);

  // Persistent Live Trucks, Cased True Road Routes & Planned Corridors (Zero DOM recreation jitter)
  useEffect(() => {
    if (!mapLayerRef.current || !dynamicGroupRef.current) return;
    const { routeLinePane, gpsMarkerPane } = mapLayerRef.current;
    const grp = dynamicGroupRef.current;

    if (clickedPoint) {
      if (!clickedMarkerRef.current) {
        clickedMarkerRef.current = L.circleMarker([clickedPoint.lat, clickedPoint.lon], {
          pane: gpsMarkerPane,
          radius: 8,
          color: '#ffffff',
          weight: 2.5,
          fillColor: '#0284c7',
          fillOpacity: 1,
        }).addTo(grp);
      } else {
        clickedMarkerRef.current.setLatLng([clickedPoint.lat, clickedPoint.lon]);
      }
    } else if (clickedMarkerRef.current) {
      grp.removeLayer(clickedMarkerRef.current);
      clickedMarkerRef.current = null;
    }

    const seenIds = new Set<number>();

    tracks.forEach((tr, idx) => {
      seenIds.add(tr.device_id);
      const isVisible = !hiddenDeviceIds.has(tr.device_id);
      const color = resolveTrackColor(tr, idx);
      const isSelected = tr.device_id === selectedDeviceId;
      const road = roadRoutes[tr.device_id];
      const planned = plannedRoutes[tr.device_id];

      let entry = truckLayersRef.current.get(tr.device_id);
      if (!entry) {
        const plannedCasing = L.polyline([], {
          pane: routeLinePane,
          color: '#0f172a',
          weight: 7,
          opacity: 0.45,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(grp);
        const plannedLine = L.polyline([], {
          pane: routeLinePane,
          color: '#38bdf8',
          weight: 3.5,
          opacity: 0.95,
          dashArray: '10 7',
          lineCap: 'round',
        }).addTo(grp);
        const rawLine = L.polyline([], {
          pane: routeLinePane,
          color,
          weight: 2.5,
          opacity: 0.4,
          dashArray: '4 6',
        }).addTo(grp);
        const roadCasing = L.polyline([], {
          pane: routeLinePane,
          color: '#ffffff',
          weight: 6.5,
          opacity: 0.95,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(grp);
        const roadLine = L.polyline([], {
          pane: routeLinePane,
          color,
          weight: 4.5,
          opacity: 1,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(grp);
        const speedGroup = L.layerGroup().addTo(grp);

        entry = {
          plannedCasing,
          plannedLine,
          rawLine,
          roadCasing,
          roadLine,
          speedGroup,
          marker: null,
          iconKey: '',
        };
        truckLayersRef.current.set(tr.device_id, entry);
      }

      if (!isVisible) {
        entry.plannedCasing.setLatLngs([]);
        entry.plannedLine.setLatLngs([]);
        entry.rawLine.setLatLngs([]);
        entry.roadCasing.setLatLngs([]);
        entry.roadLine.setLatLngs([]);
        entry.speedGroup.clearLayers();
        if (entry.marker) {
          grp.removeLayer(entry.marker);
          entry.marker = null;
          entry.iconKey = '';
        }
        return;
      }

      // Planned corridor (crisp high-contrast dark casing + sky dashed stroke)
      if (
        showPlannedCorridor &&
        isSelected &&
        planned &&
        planned.coordinates.length >= 2
      ) {
        entry.plannedCasing.setLatLngs(planned.coordinates);
        entry.plannedLine.setLatLngs(planned.coordinates);
        if (!entry.plannedLine.getTooltip()) {
          entry.plannedLine.bindTooltip(
            `Planned Corridor (${(planned.distance_m / 1000).toFixed(1)} km)`,
            { className: 'mg-map-tooltip' }
          );
        } else {
          entry.plannedLine.setTooltipContent(
            `Planned Corridor (${(planned.distance_m / 1000).toFixed(1)} km)`
          );
        }
      } else {
        entry.plannedCasing.setLatLngs([]);
        entry.plannedLine.setLatLngs([]);
      }

      // Actual driven track:
      // Inner core line uses the truck's admin-assigned color; outer route outline uses speed colors (Fast/Normal/Slow)
      const hasSnappedRoad = Boolean(road && road.coordinates.length >= 2);
      const rawCoords =
        tr.points.length > 1
          ? tr.points.map((p) => [p.latitude, p.longitude] as [number, number])
          : [];
      const activeCoords = hasSnappedRoad && road ? road.coordinates : rawCoords;
      const speedData = speedRouteByDevice.get(tr.device_id);
      const label = tr.truck_plate || tr.user_name;
      const convoyCode = tr.truck_plate
        ? convoyByPlate.get(tr.truck_plate.trim().toLowerCase())
        : undefined;

      entry.speedGroup.clearLayers();
      if (
        showSpeedClues &&
        activeCoords.length >= 2 &&
        speedData &&
        speedData.segments.length > 0
      ) {
        entry.rawLine.setLatLngs([]);

        // 1) Outer speed outline segments underneath the inner truck-colored route line
        for (const seg of speedData.segments) {
          if (seg.coords.length < 2) continue;
          const meta = SPEED_BAND_META[seg.band];
          L.polyline(seg.coords, {
            pane: routeLinePane,
            color: seg.color,
            weight: isSelected ? 12 : 9.5,
            opacity: isSelected ? 0.96 : 0.78,
            lineCap: 'round',
            lineJoin: 'round',
          })
            .bindTooltip(
              `${escapeHtml(label)} · ${meta.label} outline (${meta.rangeLabel}) · avg ${seg.avgKmh} km/h`,
              {
                className: 'mg-map-tooltip',
              }
            )
            .addTo(entry.speedGroup);
        }

        // 2) Thin crisp white separator so truck color and speed outline remain distinct (skipped in Lite Mode)
        if (liteMode) {
          entry.roadCasing.setLatLngs([]);
        } else {
          entry.roadCasing.setStyle({
            color: '#ffffff',
            weight: isSelected ? 6.8 : 5.4,
            opacity: isSelected ? 0.96 : 0.85,
          });
          entry.roadCasing.setLatLngs(activeCoords);
        }

        // 3) Inner truck-colored route line on top
        entry.roadLine.setStyle({
          color,
          weight: isSelected ? 4.4 : 3.2,
          opacity: isSelected ? 1 : 0.9,
          dashArray: hasSnappedRoad ? undefined : '6 4',
        });
        entry.roadLine.setLatLngs(activeCoords);
        const paceLabel =
          speedData.paceSummary.avgMovingKmh > 0
            ? `Avg ${speedData.paceSummary.avgMovingKmh} km/h`
            : 'Active route';
        const routeTooltip = `${escapeHtml(label)}${
          convoyCode ? ` · ${escapeHtml(convoyCode)}` : ''
        } · ${paceLabel}`;
        if (!entry.roadLine.getTooltip()) {
          entry.roadLine.bindTooltip(routeTooltip, { className: 'mg-map-tooltip' });
        } else {
          entry.roadLine.setTooltipContent(routeTooltip);
        }

        if (isSelected) {
          entry.roadCasing.bringToFront();
          entry.roadLine.bringToFront();
        } else {
          entry.roadCasing.bringToFront();
          entry.roadLine.bringToFront();
        }

        speedData.stops.forEach((stopClue, sIdx) => {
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
          }).addTo(entry.speedGroup);
          L.marker([stopClue.latitude, stopClue.longitude], {
            pane: gpsMarkerPane,
            icon: createRouteStopIcon(stopClue.durationLabel, {
              isOngoing: stopClue.isOngoing,
              stopNumber: sIdx + 1,
            }),
            zIndexOffset: isSelected ? 400 : 250,
          })
            .bindTooltip(
              `${escapeHtml(label)} · Stop ${sIdx + 1} (${stopClue.durationLabel})${rangeStr}`,
              {
                direction: 'top',
                className: 'mg-map-tooltip',
              }
            )
            .addTo(entry.speedGroup);
        });
      } else if (hasSnappedRoad && road) {
        entry.rawLine.setLatLngs([]);
        entry.roadCasing.setStyle({
          color: '#ffffff',
          weight: isSelected ? 8.5 : 6,
          opacity: isSelected ? 0.95 : 0.72,
        });
        entry.roadLine.setStyle({
          color,
          weight: isSelected ? 4.8 : 3.2,
          opacity: isSelected ? 1 : 0.85,
          dashArray: undefined,
        });
        entry.roadCasing.setLatLngs(road.coordinates);
        entry.roadLine.setLatLngs(road.coordinates);
        if (isSelected) {
          entry.roadCasing.bringToFront();
          entry.roadLine.bringToFront();
        }
      } else if (rawCoords.length > 1) {
        entry.rawLine.setLatLngs([]);
        entry.roadCasing.setStyle({
          color: '#ffffff',
          weight: isSelected ? 7.5 : 5.5,
          opacity: isSelected ? 0.9 : 0.65,
        });
        entry.roadLine.setStyle({
          color,
          weight: isSelected ? 4.2 : 2.8,
          opacity: isSelected ? 0.95 : 0.78,
          dashArray: '6 4',
        });
        entry.roadCasing.setLatLngs(rawCoords);
        entry.roadLine.setLatLngs(rawCoords);
      } else {
        entry.rawLine.setLatLngs([]);
        entry.roadCasing.setLatLngs([]);
        entry.roadLine.setLatLngs([]);
      }

      // Off-road / foot GPS spurs preserved outside public road snapping
      if (showOffRoadTrail && road?.off_road_spurs && road.off_road_spurs.length > 0) {
        for (const spur of road.off_road_spurs) {
          if (spur.length < 2) continue;
          L.polyline(spur, {
            pane: routeLinePane,
            color: '#ffffff',
            weight: 6,
            opacity: 0.92,
            lineCap: 'round',
          }).addTo(entry.speedGroup);
          L.polyline(spur, {
            pane: routeLinePane,
            color: '#7c3aed',
            weight: 4,
            opacity: 0.96,
            dashArray: '2 7',
            lineCap: 'round',
          })
            .bindTooltip(`${escapeHtml(label)} · Off-road / foot GPS trail`, {
              className: 'mg-map-tooltip',
            })
            .addTo(entry.speedGroup);
        }
        if (isSelected) {
          for (const spur of road.off_road_spurs) {
            for (const pt of spur.slice(1, -1)) {
              L.circleMarker(pt, {
                pane: gpsMarkerPane,
                radius: 3.5,
                color: '#ffffff',
                weight: 1.5,
                fillColor: '#7c3aed',
                fillOpacity: 1,
              }).addTo(entry.speedGroup);
            }
          }
        }
      }

      // ~10m Walking Excursion from Parked Cab Anchor (distinct from filtered GPS jitter)
      if (
        tr.motion_state === 'walking_away' &&
        (tr.walk_distance_m ?? 0) >= 9 &&
        tr.anchor_latitude != null &&
        tr.anchor_longitude != null &&
        tr.latest
      ) {
        const anchorPt: [number, number] = [tr.anchor_latitude, tr.anchor_longitude];
        const walkPt: [number, number] = [tr.latest.latitude, tr.latest.longitude];
        L.circleMarker(anchorPt, {
          pane: gpsMarkerPane,
          radius: 7,
          color: '#12334b',
          weight: 2.5,
          fillColor: '#ffffff',
          fillOpacity: 1,
        })
          .bindTooltip(`Parked Cab Anchor · ${escapeHtml(label)}`, {
            className: 'mg-map-tooltip',
          })
          .addTo(entry.speedGroup);

        L.polyline([anchorPt, walkPt], {
          pane: routeLinePane,
          color: '#ffffff',
          weight: 5,
          opacity: 0.92,
        }).addTo(entry.speedGroup);

        L.polyline([anchorPt, walkPt], {
          pane: routeLinePane,
          color: '#6d28d9',
          weight: 3,
          opacity: 0.96,
          dashArray: '5 5',
        })
          .bindTooltip(
            `${escapeHtml(label)} · Walked +${tr.walk_distance_m} m from cab (True deviation)`,
            { className: 'mg-map-tooltip' }
          )
          .addTo(entry.speedGroup);

        const walkIcon = L.divIcon({
          className: 'mg-map-pin-wrap',
          html: `<div class="mg-walk-pin">WALK +${tr.walk_distance_m}m</div>`,
          iconSize: [86, 22],
          iconAnchor: [43, -10],
        });
        L.marker(walkPt, {
          pane: gpsMarkerPane,
          icon: walkIcon,
          zIndexOffset: isSelected ? 480 : 280,
          interactive: false,
        }).addTo(entry.speedGroup);
      }

      // Live truck / opted-in staff marker with smooth LatLng interpolation (no DOM teardown)
      if (tr.latest) {
        const speedKmh = Math.round((tr.speed_mps || 0) * 3.6);
        const statusColor = !tr.is_sharing_live ? '#dc2626' : color;
        const firstName = tr.user_name ? tr.user_name.trim().split(/\s+/)[0] : '';
        const markerBaseLabel = tr.truck_plate
          ? firstName
            ? `${tr.truck_plate} · ${firstName}`
            : tr.truck_plate
          : `Staff · ${tr.user_name}`;
        const displayLabel = tr.is_sharing_live ? markerBaseLabel : `${markerBaseLabel} (OFF)`;
        const rawHeading =
          tr.is_sharing_live && (tr.speed_mps || 0) >= 1.5
            ? tr.heading_deg ?? tr.latest.heading_deg ?? null
            : null;
        const markerHeading =
          rawHeading != null && Number.isFinite(rawHeading)
            ? Math.round(rawHeading / 15) * 15
            : null;
        const iconKey = `${displayLabel}|${statusColor}|${isSelected ? 1 : 0}|${markerHeading ?? 'none'}`;
        const speedBand = classifyCurrentState(speedKmh);
        const bandLabel =
          speedBand === 'stopped'
            ? 'Stopped'
            : `${SPEED_BAND_META[speedBand].label} ${speedKmh} km/h`;
        const tooltipHtml = `${escapeHtml(label)}${
          convoyCode ? ` · ${escapeHtml(convoyCode)}` : ''
        } · ${escapeHtml(tr.user_name)} · ${
          tr.is_sharing_live ? bandLabel : 'Tracking Off'
        }`;

        if (!entry.marker) {
          const marker = L.marker([tr.latest.latitude, tr.latest.longitude], {
            pane: gpsMarkerPane,
            icon: createTruckMarkerIcon(displayLabel, statusColor, markerHeading),
            zIndexOffset: isSelected ? 500 : 0,
          });
          marker.bindTooltip(tooltipHtml, { direction: 'top', className: 'mg-map-tooltip' });
          marker.on('click', (e) => {
            L.DomEvent.stopPropagation(e);
            setSelectedDeviceId(tr.device_id);
          });
          marker.addTo(grp);
          entry.marker = marker;
          entry.iconKey = iconKey;
        } else {
          smoothMoveMarker(
            entry.marker,
            [tr.latest.latitude, tr.latest.longitude],
            liteMode ? 0 : 900
          );
          entry.marker.setZIndexOffset(isSelected ? 500 : 0);
          if (entry.iconKey !== iconKey) {
            entry.marker.setIcon(createTruckMarkerIcon(displayLabel, statusColor, markerHeading));
            entry.iconKey = iconKey;
          }
          entry.marker.setTooltipContent(tooltipHtml);
        }
      } else if (entry.marker) {
        grp.removeLayer(entry.marker);
        entry.marker = null;
        entry.iconKey = '';
      }
    });

    for (const [devId, entry] of truckLayersRef.current.entries()) {
      if (!seenIds.has(devId)) {
        grp.removeLayer(entry.plannedCasing);
        grp.removeLayer(entry.plannedLine);
        grp.removeLayer(entry.rawLine);
        grp.removeLayer(entry.roadCasing);
        grp.removeLayer(entry.roadLine);
        grp.removeLayer(entry.speedGroup);
        if (entry.marker) grp.removeLayer(entry.marker);
        truckLayersRef.current.delete(devId);
      }
    }
  }, [
    tracks,
    trucks,
    runs,
    hiddenDeviceIds,
    roadRoutes,
    plannedRoutes,
    showPlannedCorridor,
    showSpeedClues,
    showOffRoadTrail,
    speedRouteByDevice,
    selectedDeviceId,
    clickedPoint,
    liteMode,
  ]);

  const handleSelectBaseLayer = (layerId: MapBaseLayerId) => {
    setBaseLayer(layerId);
    mapLayerRef.current?.setBaseLayer(layerId);
  };

  const handleToggleSatelliteLabels = (checked: boolean) => {
    setShowSatelliteLabels(checked);
    mapLayerRef.current?.setSatelliteLabels(checked);
  };

  const handleFitVisibleFleet = () => {
    if (!mapLayerRef.current) return;
    const coords: [number, number][] = [];
    for (const tr of tracks) {
      if (hiddenDeviceIds.has(tr.device_id)) continue;
      if (tr.latest) coords.push([tr.latest.latitude, tr.latest.longitude]);
    }
    if (coords.length === 0) {
      for (const gf of filteredGeofences) {
        coords.push([gf.latitude, gf.longitude]);
      }
    }
    if (coords.length > 0) {
      mapLayerRef.current.map.fitBounds(L.latLngBounds(coords), {
        padding: [48, 48],
        maxZoom: 14,
      });
    }
  };

  const toggleTruckVisibility = (deviceId: number) => {
    setHiddenDeviceIds((prev) => {
      const next = new Set(prev);
      if (next.has(deviceId)) next.delete(deviceId);
      else next.add(deviceId);
      return next;
    });
  };

  const handleFocusTruck = (tr: TrackSummary) => {
    setSelectedDeviceId(tr.device_id);
    setHiddenDeviceIds((prev) => {
      if (!prev.has(tr.device_id)) return prev;
      const next = new Set(prev);
      next.delete(tr.device_id);
      return next;
    });
    if (tr.latest && mapLayerRef.current) {
      mapLayerRef.current.map.flyTo([tr.latest.latitude, tr.latest.longitude], 14, {
        duration: 0.7,
      });
    }
  };

  const handleAddStopToDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeGf) return;
    try {
      const matchedTruck = trucks.find((t) => t.plate_number === dispatchPlate);
      await apiFetch('/api/deliveries', {
        method: 'POST',
        body: JSON.stringify({
          delivery_date: date,
          customer_name: activeGf.customer_name || activeGf.name,
          municipality: activeGf.address || 'Isabela',
          truck_plate: dispatchPlate || null,
          planned_quantity: dispatchQty ? Number(dispatchQty) : 15,
          remarks: dispatchNote || `Added from Live Map`,
          geofence_id: activeGf.id,
          driver_name: matchedTruck ? undefined : undefined,
        }),
      });
      setDispatchNote('');
      notify(`Added ${activeGf.name} to ${dispatchPlate || 'Unassigned'} (${date})`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to schedule delivery.');
    }
  };

  const handleSaveGfQuickEdit = async () => {
    if (!activeGf) return;
    try {
      const res = await apiFetch<{ geofence: Geofence }>(`/api/geofences/${activeGf.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          radius_m: Number(editRadius),
          contact_number: editContact || null,
        }),
      });
      setGeofences((prev) => prev.map((g) => (g.id === activeGf.id ? res.geofence : g)));
      setActiveGf(res.geofence);
      notify(`Updated ${res.geofence.name} (${res.geofence.radius_m}m)`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleCreateCustomerFromClick = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clickedPoint || !newCustomerName.trim()) return;
    try {
      await apiFetch('/api/customers', {
        method: 'POST',
        body: JSON.stringify({
          customer_name: newCustomerName.trim(),
          municipality: newMunicipality.trim() || 'Alicia',
          latitude: clickedPoint.lat,
          longitude: clickedPoint.lon,
          radius_m: Number(editRadius || 150),
        }),
      });
      setNewCustomerName('');
      setClickedPoint(null);
      await fetchLive(date);
      notify(`Created customer & geofence at ${clickedPoint.lat.toFixed(4)}, ${clickedPoint.lon.toFixed(4)}`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to save customer pin.');
    }
  };

  const handleApproveSuggestion = async (sug: CustomerSuggestion) => {
    try {
      await apiFetch(`/api/customer-suggestions/${sug.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'approve', name: sug.possible_name, radius_m: 150 }),
      });
      await fetchLive(date);
      notify(`Approved pin "${sug.possible_name}" into Customer Directory & Map`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to approve.');
    }
  };

  const handleRejectSuggestion = async (sug: CustomerSuggestion) => {
    try {
      await apiFetch(`/api/customer-suggestions/${sug.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'reject' }),
      });
      await fetchLive(date);
      notify(`Dismissed suggestion "${sug.possible_name || 'Pin'}"`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to dismiss suggestion.');
    }
  };

  const handleSaveSuggestionEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSug) return;
    try {
      await apiFetch(`/api/customer-suggestions/${editingSug.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          possible_name: esName,
          notes: esNotes || null,
          latitude: Number(esLat),
          longitude: Number(esLon),
        }),
      });
      setEditingSug(null);
      await fetchLive(date);
      notify('Updated driver pin suggestion.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update pin suggestion.');
    }
  };

  const handleDeleteSuggestion = (sug: CustomerSuggestion) => {
    setConfirmDialog({
      title: 'Delete Driver Pin Suggestion',
      message: `Remove "${sug.possible_name || 'Driver Pin'}" permanently?`,
      onConfirm: async () => {
        await apiFetch(`/api/customer-suggestions/${sug.id}`, { method: 'DELETE' });
        await fetchLive(date);
        notify('Deleted driver pin suggestion.');
      },
    });
  };

  const handleDeleteActiveGf = (gf: Geofence) => {
    setConfirmDialog({
      title: 'Delete Geofence Zone',
      message: `Delete "${gf.name}" (#${gf.id}) from the Live Map and unlink any customer?`,
      onConfirm: async () => {
        await apiFetch(`/api/geofences/${gf.id}`, { method: 'DELETE' });
        setActiveGf(null);
        await fetchLive(date);
        notify(`Deleted geofence "${gf.name}".`);
      },
    });
  };

  const handleResolveAlert = async (al: ExceptionAlert) => {
    try {
      const res = await apiFetch<{ alert: ExceptionAlert }>(`/api/alerts/${al.id}/resolve`, {
        method: 'POST',
      });
      setAlerts((prev) => prev.map((a) => (a.id === al.id ? res.alert : a)));
      notify('Alert marked resolved.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to resolve alert.');
    }
  };

  const handleDeleteAlert = (al: ExceptionAlert) => {
    setConfirmDialog({
      title: 'Delete Exception Alert',
      message: `Remove alert "${al.title}" permanently?`,
      onConfirm: async () => {
        await apiFetch(`/api/alerts/${al.id}`, { method: 'DELETE' });
        setAlerts((prev) => prev.filter((a) => a.id !== al.id));
        notify('Deleted exception alert.');
      },
    });
  };

  const handleDeleteMessage = (m: DispatchMessage) => {
    setConfirmDialog({
      title: 'Delete Dispatch Message',
      message: `Remove this message from ${m.sender_name}?`,
      onConfirm: async () => {
        await apiFetch(`/api/messages/${m.id}`, { method: 'DELETE' });
        setMessages((prev) => prev.filter((x) => x.id !== m.id));
        notify('Deleted message.');
      },
    });
  };

  const handleSimAction = async (action: 'toggle' | 'step') => {
    try {
      const res = await apiFetch<{ running: boolean }>('/api/simulator', {
        method: 'POST',
        body: JSON.stringify({ action, device_id: selectedDeviceId || 1 }),
      });
      setSimulatorRunning(res.running);
      if (action === 'step') {
        await fetchLive(date);
      } else {
        notify(res.running ? 'Route simulator started.' : 'Route simulator stopped.');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to control route simulator.');
    }
  };

  const openShareModal = async () => {
    setShareOpen(true);
    try {
      const res = await apiFetch<{ shareLinks: ShareLink[] }>('/api/share-links');
      setShareLinks(res.shareLinks.filter((s) => s.is_active));
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to load share links.');
    }
  };

  const createShareLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDeviceId) {
      notify('Select a truck first before creating an ETA share link.');
      return;
    }
    try {
      await apiFetch('/api/share-links', {
        method: 'POST',
        body: JSON.stringify({
          device_id: selectedDeviceId,
          target_geofence_id: shareTargetGfId ? Number(shareTargetGfId) : null,
          label: shareLabel || undefined,
        }),
      });
      setShareLabel('');
      const res = await apiFetch<{ shareLinks: ShareLink[] }>('/api/share-links');
      setShareLinks(res.shareLinks.filter((s) => s.is_active));
      notify('Shareable ETA link created.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to create shareable ETA link.');
    }
  };

  const openTrafficAnalysisModal = () => {
    setTrafficAnalysisOpen(true);
    fetchTrafficAnalysis().catch(() => {});
  };

  const handleLocateTrafficZone = (stat: GeofenceTrafficStat) => {
    setTrafficAnalysisOpen(false);
    setShowTrafficHeatmap(true);
    const matchingGf = geofences.find((g) => g.id === stat.geofence_id) || null;
    if (matchingGf) {
      setClickedPoint(null);
      setActiveGf(matchingGf);
      setEditRadius(String(matchingGf.radius_m));
      setEditContact(matchingGf.contact_number || '');
    }
    mapLayerRef.current?.map.flyTo([stat.latitude, stat.longitude], 16, { duration: 0.7 });
  };

  const filteredTrafficStats = useMemo(() => {
    const stats = trafficData?.traffic_stats || [];
    const q = trafficSearch.trim().toLowerCase();
    return stats.filter((row) => {
      if (trafficTierFilter !== 'all' && row.traffic_tier !== trafficTierFilter) return false;
      if (trafficZoneTypeFilter !== 'all' && row.zone_type !== trafficZoneTypeFilter) return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        (row.customer_name || '').toLowerCase().includes(q) ||
        (row.municipality || '').toLowerCase().includes(q) ||
        row.unique_trucks.some((plate) => plate.toLowerCase().includes(q))
      );
    });
  }, [trafficData, trafficSearch, trafficTierFilter, trafficZoneTypeFilter]);

  const handleExportTrafficCsv = () => {
    const rows = filteredTrafficStats;
    const header = [
      'Rank',
      'Geofence',
      'Customer',
      'Municipality',
      'Zone Type',
      'Traffic Tier',
      '30-Day Visits',
      'Unique Trucks',
      'Truck Plates',
      'Total Dwell (min)',
      'Avg Dwell (min)',
      'Peak Hour',
      'Last Visited',
    ];
    const esc = (val: string | number | null | undefined) => {
      const s = val == null ? '' : String(val);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      header.join(','),
      ...rows.map((r) =>
        [
          r.traffic_rank,
          r.name,
          r.customer_name || '',
          r.municipality || '',
          r.zone_type,
          r.traffic_tier,
          r.total_visits_30d,
          r.unique_trucks_count,
          r.unique_trucks.join('; '),
          r.total_dwell_minutes,
          r.avg_dwell_minutes,
          r.peak_hour_label || '',
          r.last_visited_at || '',
        ]
          .map(esc)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `geofence-traffic-30d-${trafficData?.as_of_date || date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openAlertCount = alerts.filter((a) => !a.resolved_at).length;

  const filteredTracks = useMemo(() => {
    const q = truckFilterQuery.trim().toLowerCase();
    return tracks.filter((t) => {
      if (trackRoleFilter === 'live' && !t.is_sharing_live) return false;
      if (trackRoleFilter === 'delivery' && t.role !== 'driver_agent') return false;
      if (
        trackRoleFilter === 'staff' &&
        t.role !== 'staff_encoder' &&
        t.role !== 'site_admin'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        (t.truck_plate || '').toLowerCase().includes(q) ||
        t.user_name.toLowerCase().includes(q) ||
        (t.active_geofence_label || '').toLowerCase().includes(q)
      );
    });
  }, [tracks, truckFilterQuery, trackRoleFilter]);

  return (
    <div className="space-y-3">
      {/* Simplified Single-Elevation Map Control Bar */}
      <div className="bg-white border border-[#dce5ea] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[#0f172a]">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${wsLive ? 'bg-emerald-600' : 'bg-amber-500'}`}
            />
            <span className="min-w-[80px]">{wsLive ? 'Live Stream' : 'Reconnecting'}</span>
            <span className="text-[#cbd5e1]">·</span>
            <span className="font-mono tabular-nums text-[#475569]">
              {tracks.filter((t) => t.is_sharing_live).length}/{tracks.length} live
            </span>
            <span className="text-[#cbd5e1]">·</span>
            <span className="font-mono tabular-nums text-[#475569]">
              {filteredGeofences.length} zones
            </span>
          </div>

          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-mono text-[#0f172a]"
          />

          <div className="flex items-center gap-1 bg-[#f1f5f8] p-0.5 rounded-lg">
            {(
              [
                ['all', 'All Zones'],
                ['customer', 'Customers'],
                ['overdue', 'Overdue 7d+'],
                ['plant', 'Plant'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setZoneFilter(k)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                  zoneFilter === k
                    ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                    : 'text-[#5b6e7d] hover:text-[#0f172a]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {notifPermission === 'default' && (
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined' && 'Notification' in window) {
                  window.Notification.requestPermission()
                    .then((perm) => setNotifPermission(perm))
                    .catch(() => {});
                }
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#12334b] cursor-pointer whitespace-nowrap"
              title="Allow desktop/browser alerts when trucks enter or exit customer geofences"
            >
              <Bell className="w-3.5 h-3.5 text-[#0f766e]" /> Enable Alerts
            </button>
          )}
          <button
            type="button"
            onClick={openTrafficAnalysisModal}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer whitespace-nowrap ${
              showTrafficHeatmap
                ? 'border-[#dc2626] bg-[#fff5f5] text-[#b91c1c]'
                : 'border-[#dce5ea] hover:bg-[#f4f7f9] text-[#12334b]'
            }`}
            title="Inspect most frequently visited geofences over the last 30 days and toggle heatmap overlay"
          >
            <Flame className="w-3.5 h-3.5 text-[#dc2626]" /> Popular Stops (30d)
          </button>
          <button
            type="button"
            onClick={handleFitVisibleFleet}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#12334b] cursor-pointer whitespace-nowrap"
            title="Zoom map to fit all visible trucks"
          >
            <Maximize2 className="w-3.5 h-3.5 text-[#0f766e]" /> Fit All Trucks
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !wallboardFullscreen;
              if (next && displayProfile !== 'tv') {
                setProfile('tv');
              } else if (!next && displayProfile === 'tv') {
                setProfile('auto');
              }
              setWallboard(next);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer whitespace-nowrap ${
              wallboardFullscreen
                ? 'border-[#0f766e] bg-[#0f766e] text-white'
                : 'border-[#dce5ea] hover:bg-[#f4f7f9] text-[#12334b]'
            }`}
            title="Switch to full-width TV / Wallboard monitor view"
          >
            {wallboardFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5 text-[#0f766e]" />}
            {wallboardFullscreen ? 'Exit TV View' : 'TV View'}
          </button>
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => handleSimAction('toggle')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  simulatorRunning
                    ? 'bg-[#dc2626] text-white'
                    : 'bg-[#12334b] text-white hover:bg-[#1e425e]'
                }`}
              >
                {simulatorRunning ? (
                  <>
                    <Square className="w-3.5 h-3.5" /> Stop Demo
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" /> Demo Trucks
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => handleSimAction('step')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#0f172a] cursor-pointer whitespace-nowrap"
                title="Move demo trucks forward 1 step"
              >
                <StepForward className="w-3.5 h-3.5" /> Step
              </button>
            </>
          )}
          <button
            type="button"
            onClick={openShareModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Share2 className="w-3.5 h-3.5" /> Share Link
          </button>
        </div>
      </div>

      {loadError && (
        <div className="bg-[#fff0ef] border border-[#efc5c1] text-[#9e413d] px-4 py-2 rounded-xl text-xs font-semibold flex items-center justify-between">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => fetchLive(date).catch((e) => setLoadError(String(e)))}
            className="underline cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Main Split Map + Fleet/Alerts/Comms Sidebar */}
      <div
        className={`grid gap-3 ${
          displayProfile === 'phone'
            ? 'grid-cols-1'
            : wallboardFullscreen
            ? 'grid-cols-1 xl:grid-cols-[320px_1fr]'
            : 'grid-cols-1 lg:grid-cols-[350px_1fr]'
        }`}
      >
        <aside
          className={`bg-white border border-[#dce5ea] rounded-xl flex flex-col overflow-hidden ${
            wallboardFullscreen
              ? 'h-[320px] xl:h-[calc(100vh-125px)]'
              : 'h-[340px] sm:h-[420px] lg:h-[calc(100vh-175px)] lg:min-h-[540px]'
          }`}
        >
          <div className="grid grid-cols-4 border-b border-[#dce5ea] text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setSideTab('trucks')}
              className={`py-2.5 text-center cursor-pointer border-b-2 ${
                sideTab === 'trucks'
                  ? 'border-[#0f766e] text-[#0f766e]'
                  : 'border-transparent text-[#5b6e7d]'
              }`}
            >
              Trucks ({tracks.length})
            </button>
            <button
              type="button"
              onClick={() => setSideTab('alerts')}
              className={`py-2.5 text-center cursor-pointer border-b-2 ${
                sideTab === 'alerts'
                  ? 'border-[#dc2626] text-[#dc2626]'
                  : 'border-transparent text-[#5b6e7d]'
              }`}
            >
              Alerts ({openAlertCount + pendingSuggestions.length})
            </button>
            <button
              type="button"
              onClick={() => setSideTab('events')}
              className={`py-2.5 text-center cursor-pointer border-b-2 ${
                sideTab === 'events'
                  ? 'border-[#0f766e] text-[#0f766e]'
                  : 'border-transparent text-[#5b6e7d]'
              }`}
            >
              Stops ({events.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setSideTab('comms');
                if (selectedDeviceId) {
                  apiFetch('/api/messages/read', {
                    method: 'POST',
                    body: JSON.stringify({ device_id: selectedDeviceId }),
                  }).catch(() => {});
                }
              }}
              className={`py-2.5 text-center cursor-pointer border-b-2 inline-flex items-center justify-center gap-1 ${
                sideTab === 'comms'
                  ? 'border-[#075fc5] text-[#075fc5]'
                  : 'border-transparent text-[#5b6e7d]'
              }`}
            >
              <MessageSquare className="w-3 h-3" />
              Chat ({messages.filter((m) => m.sender_role === 'driver_agent' && !m.read_at).length})
            </button>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#eef3f6]">
            {sideTab === 'trucks' && (
              <>
                <div className="p-2.5 bg-[#f8fafb] space-y-2">
                  {tracks.length > 3 && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={truckFilterQuery}
                        onChange={(e) => setTruckFilterQuery(e.target.value)}
                        placeholder="Filter plate, driver, zone…"
                        className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white text-xs"
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-1 text-[10px] font-semibold">
                    {(
                      [
                        ['all', 'All'],
                        ['live', 'Live Only'],
                        ['delivery', 'Delivery Trucks'],
                        ['staff', 'Staff Opt-In'],
                      ] as const
                    ).map(([rk, lbl]) => (
                      <button
                        key={rk}
                        type="button"
                        onClick={() => setTrackRoleFilter(rk)}
                        className={`px-2 py-0.5 rounded border cursor-pointer whitespace-nowrap ${
                          trackRoleFilter === rk
                            ? 'bg-[#12334b] border-[#12334b] text-white'
                            : 'bg-white border-[#dce5ea] text-[#5b6e7d] hover:text-[#0f172a]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono tabular-nums font-semibold text-[#475569]">
                      Visible on map: {tracks.filter((t) => !hiddenDeviceIds.has(t.device_id)).length}/
                      {tracks.length}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setHiddenDeviceIds(new Set())}
                        className="px-2 py-0.5 rounded border border-[#dce5ea] bg-white hover:bg-[#f4f7f9] font-semibold text-[#0f766e] cursor-pointer whitespace-nowrap"
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => setHiddenDeviceIds(new Set(tracks.map((t) => t.device_id)))}
                        className="px-2 py-0.5 rounded border border-[#dce5ea] bg-white hover:bg-[#f4f7f9] font-semibold text-[#5b6e7d] cursor-pointer whitespace-nowrap"
                      >
                        None
                      </button>
                    </div>
                  </div>
                </div>
                {filteredTracks.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#5b6e7d]">
                    No tracked units match the current filter.
                  </div>
                ) : (
                  filteredTracks.map((tr, idx) => {
                  const selected = tr.device_id === selectedDeviceId;
                  const visibleOnMap = !hiddenDeviceIds.has(tr.device_id);
                  const road = roadRoutes[tr.device_id];
                  const speedKmh = Math.round((tr.speed_mps || 0) * 3.6);
                  const roadKm = road ? (road.distance_m / 1000).toFixed(1) : '—';
                  const color = resolveTrackColor(tr, idx);
                  const speedBand = classifyCurrentState(speedKmh);
                  const bandMeta = SPEED_BAND_META[speedBand];
                  const speedData = speedRouteByDevice.get(tr.device_id);
                  const stopCount = speedData?.paceSummary.stopCount || 0;
                  const convoyCode = tr.truck_plate
                    ? convoyByPlate.get(tr.truck_plate.trim().toLowerCase())
                    : undefined;
                  const hasOpenLowBattAlert = alerts.some(
                    (al) =>
                      al.device_id === tr.device_id &&
                      al.alert_type === 'low_battery' &&
                      !al.resolved_at
                  );
                  const isLowBattery =
                    (tr.battery_pct != null && tr.battery_pct < 15 && !tr.battery_charging) ||
                    hasOpenLowBattAlert;

                  return (
                    <div
                      key={tr.device_id}
                      onClick={() => handleFocusTruck(tr)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleFocusTruck(tr);
                        }
                      }}
                      className={`w-full p-3 text-left transition cursor-pointer flex items-start gap-2.5 ${
                        isLowBattery
                          ? 'bg-[#fff5f5] hover:bg-[#fee2e2]/60'
                          : selected
                          ? 'bg-[#f0f7f6]'
                          : 'hover:bg-[#f8fafb]'
                      } ${visibleOnMap ? '' : 'opacity-60'}`}
                    >
                      <input
                        type="checkbox"
                        checked={visibleOnMap}
                        onChange={() => toggleTruckVisibility(tr.device_id)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`Show ${tr.truck_plate || tr.device_label} on map`}
                        title={visibleOnMap ? 'Hide truck from live map' : 'Show truck on live map'}
                        className="mt-1 h-4 w-4 rounded border-[#cbd5e1] accent-[#0f766e] cursor-pointer shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-3 h-3 rounded-sm border border-slate-300 shrink-0"
                              style={{ background: color }}
                              title={`Route color: ${color}`}
                            />
                            <span className="font-bold text-sm text-[#0f172a] font-mono truncate">
                              {tr.truck_plate || tr.device_label}
                            </span>
                            {isLowBattery && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#fee2e2] border border-[#fca5a5] text-[#b91c1c] font-mono text-[10px] font-bold tabular-nums shrink-0"
                                title="Unit phone battery is below 15%"
                              >
                                <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                {tr.battery_pct != null ? `${tr.battery_pct}%` : 'LOW BATT'}
                              </span>
                            )}
                          </div>
                          <span
                            className="text-xs font-mono font-bold tabular-nums shrink-0"
                            style={{
                              color: !tr.is_sharing_live ? '#dc2626' : bandMeta.textColor,
                            }}
                          >
                            {!tr.is_sharing_live
                              ? 'TRACKING OFF'
                              : speedBand === 'stopped'
                              ? 'Stopped'
                              : `${bandMeta.label} ${speedKmh} km/h`}
                          </span>
                        </div>
                        <div className="text-xs text-[#475569] mt-1 flex flex-wrap items-center gap-x-2">
                          <span>
                            {tr.role === 'staff_encoder' || tr.role === 'site_admin'
                              ? `Staff Opt-In · ${tr.user_name}`
                              : tr.user_name}{' '}
                            · {tr.active_geofence_label || 'En route'}
                          </span>
                          {convoyCode && (
                            <span className="font-mono text-[11px] font-bold text-[#075fc5]">
                              · {convoyCode}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#64748b] mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="inline-flex items-center gap-1">
                            <RouteIcon className="w-3 h-3 text-[#0f766e]" />
                            {roadKm} km{' '}
                            {road?.method === 'osrm_match'
                              ? '(HMM road)'
                              : road?.snapped
                              ? '(road)'
                              : ''}
                          </span>
                          <span>·</span>
                          <span>{tr.points.length} fixes</span>
                          {(() => {
                            const fresh = formatSignalFreshness(tr.last_seen_at);
                            return (
                              <>
                                <span>·</span>
                                <span className={`font-semibold ${fresh.toneClass}`}>{fresh.label}</span>
                              </>
                            );
                          })()}
                          {stopCount > 0 && (
                            <>
                              <span>·</span>
                              <span className="text-[#dc2626] font-semibold">
                                {stopCount} {stopCount === 1 ? 'stop' : 'stops'}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <UnitTelemetryStrip
                            compact
                            batteryPct={tr.battery_pct}
                            batteryCharging={tr.battery_charging}
                            signalBars={tr.signal_bars}
                            signalType={tr.signal_type}
                            signalRttMs={tr.signal_rtt_ms}
                            isOnline={tr.is_sharing_live}
                          />
                          {tr.motion_state === 'walking_away' && (tr.walk_distance_m ?? 0) >= 9 ? (
                            <span className="font-mono text-[11px] font-bold text-[#6d28d9] tabular-nums">
                              · Walked +{tr.walk_distance_m} m
                            </span>
                          ) : (tr.jitter_suppressed_count ?? 0) > 0 && speedBand === 'stopped' ? (
                            <span className="font-mono text-[11px] text-[#64748b] tabular-nums">
                              · {tr.jitter_suppressed_count} jitter filtered
                            </span>
                          ) : null}
                        </div>
                        {selected && speedData && speedData.stops.length > 0 && (
                          <div className="mt-2 pt-2 border-t border-[#e2ecef] flex flex-wrap gap-1.5">
                            {speedData.stops.map((st, sIdx) => (
                              <button
                                key={`${tr.device_id}-stop-${sIdx}`}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  mapLayerRef.current?.map.flyTo([st.latitude, st.longitude], 16, {
                                    duration: 0.6,
                                  });
                                }}
                                className="px-2 py-0.5 rounded bg-[#fff0ef] hover:bg-[#fee2e2] border border-[#fca5a5] text-[10px] font-mono font-semibold text-[#b91c1c] cursor-pointer"
                                title="Zoom map to this stop"
                              >
                                Stop {sIdx + 1} · {st.startedAt ? st.startedAt.slice(11, 16) : '—'} ·{' '}
                                {st.durationLabel}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                  })
                )}
              </>
            )}

            {sideTab === 'alerts' && (
              <>
                {pendingSuggestions.map((sug) => (
                  <div key={`sug-${sug.id}`} className="p-3 space-y-1.5 bg-[#fffbeb]">
                    <div className="text-xs font-bold text-[#92400e] flex items-center justify-between">
                      <span>Pending Driver Pin</span>
                      <span className="font-mono text-[11px]">{sug.recorded_at.slice(11, 16)}</span>
                    </div>
                    <div className="text-xs font-semibold text-[#0f172a]">{sug.possible_name}</div>
                    {sug.notes && <div className="text-[11px] text-[#5b6e7d]">{sug.notes}</div>}
                    <div className="text-[11px] text-[#5b6e7d]">
                      By {sug.submitted_by} · {sug.latitude.toFixed(4)}, {sug.longitude.toFixed(4)}
                    </div>
                    {canManage && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => handleApproveSuggestion(sug)}
                          className="px-2.5 py-1 rounded-lg bg-[#0f766e] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Approve &amp; Map
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSug(sug);
                            setEsName(sug.possible_name || '');
                            setEsNotes(sug.notes || '');
                            setEsLat(String(sug.latitude));
                            setEsLon(String(sug.longitude));
                          }}
                          className="px-2 py-1 rounded-lg border border-[#dce5ea] bg-white text-[#475569] text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRejectSuggestion(sug)}
                          className="px-2 py-1 rounded-lg border border-[#dce5ea] bg-white text-[#5b6e7d] text-[11px] font-semibold cursor-pointer"
                        >
                          Dismiss
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSuggestion(sug)}
                          aria-label="Delete pin suggestion"
                          className="px-2 py-1 rounded-lg border border-[#efc5c1] bg-white text-[#dc2626] text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1"
                          title="Delete pin suggestion"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {alerts.length === 0 && pendingSuggestions.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#5b6e7d]">
                    No compliance exceptions or delinquency flags on {date}.
                  </div>
                ) : (
                  alerts.map((al) => (
                    <div key={al.id} className="p-3 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span
                          className={`font-bold flex items-center gap-1 ${
                            al.resolved_at
                              ? 'text-[#64748b]'
                              : al.severity === 'critical'
                              ? 'text-[#dc2626]'
                              : 'text-[#d97706]'
                          }`}
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {al.truck_plate || al.driver_name}
                        </span>
                        <span className="font-mono text-[10px] uppercase text-[#64748b]">
                          {al.alert_type.replace('_', ' ')} · {al.recorded_at.slice(11, 16)}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-[#0f172a]">{al.title}</div>
                      {al.details && <div className="text-[11px] text-[#5b6e7d]">{al.details}</div>}
                      <div className="flex items-center gap-3 pt-1">
                        {al.latitude && al.longitude && mapLayerRef.current && (
                          <button
                            type="button"
                            onClick={() =>
                              mapLayerRef.current?.map.flyTo(
                                [al.latitude as number, al.longitude as number],
                                15
                              )
                            }
                            className="text-[11px] font-semibold text-[#075fc5] cursor-pointer"
                          >
                            Focus Map
                          </button>
                        )}
                        {!al.resolved_at && canManage && (
                          <button
                            type="button"
                            onClick={() => handleResolveAlert(al)}
                            className="text-[11px] font-semibold text-[#0f766e] cursor-pointer"
                          >
                            Mark Resolved
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => handleDeleteAlert(al)}
                            className="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold text-[#dc2626] cursor-pointer"
                            title="Delete alert"
                          >
                            <Trash2 className="w-3 h-3" /> Delete
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </>
            )}

            {sideTab === 'events' &&
              events.map((ev) => (
                <div key={ev.id} className="p-3 text-xs">
                  <div className="flex items-center justify-between font-semibold">
                    <span
                      className={
                        ev.event_type === 'ENTERED'
                          ? 'text-[#0f766e]'
                          : ev.event_type === 'UNMATCHED_STOP'
                          ? 'text-[#dc2626]'
                          : 'text-[#075fc5]'
                      }
                    >
                      {ev.event_type} · {ev.truck_plate || ev.driver_name}
                    </span>
                    <span className="font-mono text-[11px] text-[#64748b]">
                      {ev.recorded_at.slice(11, 16)}
                    </span>
                  </div>
                  <div className="text-[#0f172a] font-medium mt-0.5">{ev.geofence_name}</div>
                  <div className="text-[11px] text-[#5b6e7d] font-mono">
                    {ev.dwell_seconds
                      ? `${Math.max(1, Math.round(ev.dwell_seconds / 60))} min dwell`
                      : `${ev.distance_m ?? 0} m from center`}
                  </div>
                </div>
              ))}

            {sideTab === 'comms' && (
              <div className="p-3 space-y-2.5">
                {canManage && selectedDeviceId && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!replyText.trim()) return;
                      setSendingReply(true);
                      try {
                        const res = await apiFetch<{ message: DispatchMessage }>('/api/messages', {
                          method: 'POST',
                          body: JSON.stringify({
                            device_id: selectedDeviceId,
                            category: 'dispatch_reply',
                            body: replyText.trim(),
                          }),
                        });
                        setMessages((prev) =>
                          prev.some((m) => m.id === res.message.id)
                            ? prev
                            : [res.message, ...prev]
                        );
                        setReplyText('');
                      } catch (err: unknown) {
                        notify(err instanceof Error ? err.message : 'Unable to send reply.');
                      } finally {
                        setSendingReply(false);
                      }
                    }}
                    className="space-y-1.5 pb-2 border-b border-[#eef3f6]"
                  >
                    <div className="text-[11px] font-semibold text-[#5b6e7d]">
                      Reply to{' '}
                      <span className="font-mono text-[#0f172a]">
                        {tracks.find((t) => t.device_id === selectedDeviceId)?.truck_plate ||
                          'Selected Unit'}
                      </span>
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        placeholder="Instruction to driver…"
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
                      />
                      <button
                        type="submit"
                        disabled={sendingReply || !replyText.trim()}
                        className="px-2.5 py-1.5 rounded-lg bg-[#075fc5] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </form>
                )}

                {messages.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[#5b6e7d]">
                    No field messages yet today.
                  </div>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`p-2.5 rounded-xl border text-xs space-y-1 ${
                        m.sender_role === 'driver_agent'
                          ? 'bg-[#fffbeb] border-[#fde68a]'
                          : 'bg-[#f8fafb] border-[#dce5ea]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="font-bold text-[#12334b]">
                          {m.truck_plate || m.driver_name}
                        </span>
                        <span className="text-[#64748b]">{m.created_at.slice(11, 16)}</span>
                      </div>
                      <div className="font-semibold text-[#0f172a]">{m.body}</div>
                      <div className="flex items-center justify-between text-[11px] text-[#5b6e7d]">
                        <span>
                          {m.sender_name} · {m.category.replace('_', ' ')}
                        </span>
                        <div className="flex items-center gap-2">
                          {m.latitude && m.longitude && mapLayerRef.current && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedDeviceId(m.device_id);
                                mapLayerRef.current?.map.flyTo(
                                  [m.latitude as number, m.longitude as number],
                                  15
                                );
                              }}
                              className="font-semibold text-[#075fc5] cursor-pointer"
                            >
                              Focus
                            </button>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => handleDeleteMessage(m)}
                              aria-label="Delete message"
                              className="font-semibold text-[#dc2626] cursor-pointer inline-flex items-center gap-0.5"
                              title="Delete message"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Map Canvas + Map Layers Panel + Legend + Click-to-Act Panel */}
        <div
          className={`relative isolate z-0 bg-white border border-[#dce5ea] rounded-xl overflow-hidden ${
            wallboardFullscreen
              ? 'h-[72vh] lg:h-[calc(100vh-125px)] min-h-[420px]'
              : 'h-[54vh] min-h-[340px] sm:h-[480px] lg:h-[calc(100vh-175px)] lg:min-h-[540px]'
          }`}
        >
          {wallboardFullscreen && (
            <button
              type="button"
              onClick={() => {
                setWallboard(false);
                if (displayProfile === 'tv') setProfile('auto');
              }}
              className="absolute top-3 left-1/2 -translate-x-1/2 z-[500] px-3.5 py-1.5 rounded-lg bg-[#12334b]/90 text-white text-xs font-semibold shadow-lg hover:bg-[#12334b] cursor-pointer inline-flex items-center gap-1.5"
            >
              <Minimize2 className="w-3.5 h-3.5" /> Exit TV Fullscreen
            </button>
          )}
          <div ref={mapHostRef} className="w-full h-full" />

          {/* Map Layer & Overlay Control Panel (Satellite / Street / Terrain) */}
          <MapLayerControlPanel
            activeLayer={baseLayer}
            onSelectLayer={handleSelectBaseLayer}
            showSatelliteLabels={showSatelliteLabels}
            onToggleSatelliteLabels={handleToggleSatelliteLabels}
            open={layersPanelOpen}
            onToggleOpen={() => {
              mapLayerRef.current?.map.closePopup();
              setLayersPanelOpen((prev) => {
                const next = !prev;
                if (next && typeof window !== 'undefined' && window.innerWidth < 1024) {
                  setLegendOpen(false);
                  setActiveGf(null);
                  setClickedPoint(null);
                }
                return next;
              });
            }}
            overlays={[
              {
                id: 'radii',
                label: 'Geofence Radii',
                checked: showRadii,
                onChange: () => setShowRadii((v) => !v),
              },
              {
                id: 'traffic-heatmap',
                label: '30-Day Traffic Heatmap',
                checked: showTrafficHeatmap,
                onChange: () => {
                  setShowTrafficHeatmap((v) => !v);
                  if (!trafficData && !trafficLoading) {
                    fetchTrafficAnalysis().catch(() => {});
                  }
                },
              },
              {
                id: 'corridor',
                label: 'Planned Route Corridor',
                checked: showPlannedCorridor,
                onChange: () => setShowPlannedCorridor((v) => !v),
              },
              {
                id: 'speed',
                label: 'Speed Outline & Stops',
                checked: showSpeedClues,
                onChange: () => setShowSpeedClues((v) => !v),
              },
              {
                id: 'offroad',
                label: 'Off-Road / Foot GPS Trail',
                checked: showOffRoadTrail,
                onChange: () => setShowOffRoadTrail((v) => !v),
              },
            ]}
          />

          {/* Clear Collapsible Map Legend */}
          <MapLegendPanel
            mode="full"
            open={legendOpen}
            onToggle={() => {
              mapLayerRef.current?.map.closePopup();
              setLegendOpen((prev) => {
                const next = !prev;
                if (next) {
                  setActiveGf(null);
                  setClickedPoint(null);
                  if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                    setLayersPanelOpen(false);
                  }
                }
                return next;
              });
            }}
            showSpeedClues={showSpeedClues}
            showPlannedCorridor={showPlannedCorridor}
            showOffRoadTrail={showOffRoadTrail}
            showRadii={showRadii}
            showTrafficHeatmap={showTrafficHeatmap}
          />

          {/* Click-to-Act Drawer for Existing Geofence */}
          {activeGf && (
            <div className="absolute top-3 left-3 z-[900] w-80 max-w-[calc(100%-24px)] max-h-[calc(100%-24px)] overflow-y-auto bg-white border border-[#dce5ea] rounded-xl shadow-lg p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono text-[#0f766e] uppercase">
                    {activeGf.zone_type} · #{activeGf.id}
                  </div>
                  <h3 className="text-sm font-bold text-[#0f172a] leading-snug">
                    {activeGf.name}
                  </h3>
                  <p className="text-xs text-[#5b6e7d]">
                    {activeGf.address || 'Isabela'} ·{' '}
                    {activeGf.last_delivered_at
                      ? `Last served ${daysSince(activeGf.last_delivered_at)}d ago`
                      : 'No recent log'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveGf(null)}
                  aria-label="Close zone panel"
                  className="p-1 text-[#5b6e7d] hover:text-[#0f172a] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {canManage && activeGf.zone_type !== 'plant' && (
                <form
                  onSubmit={handleAddStopToDispatch}
                  className="pt-2 border-t border-[#eef3f6] space-y-2"
                >
                  <div className="text-xs font-semibold text-[#0f172a] flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-[#0f766e]" />
                    Add to Today&apos;s Dispatch ({date})
                  </div>
                  <div className="grid grid-cols-[1fr_76px] gap-2">
                    <select
                      value={dispatchPlate}
                      onChange={(e) => setDispatchPlate(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-mono"
                    >
                      {trucks.map((t) => (
                        <option key={t.id} value={t.plate_number}>
                          {t.plate_number}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={dispatchQty}
                      onChange={(e) => setDispatchQty(e.target.value)}
                      placeholder="Qty"
                      className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full py-2 rounded-lg bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-semibold cursor-pointer"
                  >
                    + Schedule Stop on Truck
                  </button>
                </form>
              )}

              {canManage && (
                <div className="pt-2 border-t border-[#eef3f6] space-y-2">
                  <div className="text-xs font-semibold text-[#475569]">Zone Settings</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-[#5b6e7d]">Radius (m)</label>
                      <input
                        type="number"
                        min={10}
                        max={5000}
                        value={editRadius}
                        onChange={(e) => setEditRadius(e.target.value)}
                        className="w-full px-2 py-1 rounded-lg border border-[#dce5ea] text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#5b6e7d]">Contact #</label>
                      <input
                        type="text"
                        value={editContact}
                        onChange={(e) => setEditContact(e.target.value)}
                        placeholder="+63…"
                        className="w-full px-2 py-1 rounded-lg border border-[#dce5ea] text-xs"
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSaveGfQuickEdit}
                      className="flex-1 py-1.5 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#0f172a] cursor-pointer"
                    >
                      Save Zone Changes
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteActiveGf(activeGf)}
                      className="px-2.5 py-1.5 rounded-lg border border-[#efc5c1] text-xs font-semibold text-[#dc2626] hover:bg-[#fff0ef] cursor-pointer inline-flex items-center gap-1"
                      title="Delete zone"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                  </div>
                </div>
              )}

              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${activeGf.latitude},${activeGf.longitude}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1.5 w-full py-1.5 rounded-lg border border-[#dce5ea] text-xs font-semibold text-[#075fc5] hover:bg-[#f4f7f9]"
              >
                <Navigation className="w-3.5 h-3.5" /> Open in Google Maps
              </a>
            </div>
          )}

          {/* Click-to-Create Customer + Geofence at Clicked Coordinate */}
          {clickedPoint && canManage && (
            <form
              onSubmit={handleCreateCustomerFromClick}
              className="absolute top-3 left-3 z-[900] w-80 max-w-[calc(100%-24px)] max-h-[calc(100%-24px)] overflow-y-auto bg-white border border-[#dce5ea] rounded-xl shadow-lg p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-[#0f172a] flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-[#075fc5]" /> Pin New Customer &amp; Zone
                </div>
                <button
                  type="button"
                  onClick={() => setClickedPoint(null)}
                  aria-label="Close new pin panel"
                  className="text-[#5b6e7d] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="text-[11px] font-mono text-[#5b6e7d]">
                {clickedPoint.lat.toFixed(6)}, {clickedPoint.lon.toFixed(6)}
              </div>
              <input
                type="text"
                required
                placeholder="Customer / Store name"
                value={newCustomerName}
                onChange={(e) => setNewCustomerName(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Municipality"
                  value={newMunicipality}
                  onChange={(e) => setNewMunicipality(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
                <input
                  type="number"
                  min={20}
                  max={2000}
                  value={editRadius}
                  onChange={(e) => setEditRadius(e.target.value)}
                  placeholder="Radius m"
                  className="px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2 rounded-lg bg-[#075fc5] text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Save Customer &amp; Geofence
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Share Live Location Modal */}
      {shareOpen && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white border border-[#dce5ea] rounded-2xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">Share Customer Live ETA Link</h3>
              <button
                type="button"
                onClick={() => setShareOpen(false)}
                aria-label="Close Share ETA modal"
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={createShareLink} className="space-y-3">
              <input
                type="text"
                placeholder="Label (e.g. Truck 6 · FA MART Delivery)"
                value={shareLabel}
                onChange={(e) => setShareLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
              <select
                value={shareTargetGfId}
                onChange={(e) => setShareTargetGfId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              >
                <option value="">Target customer geofence (optional ETA)</option>
                {geofences.slice(0, 120).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="w-full py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
              >
                Generate Shareable Link
              </button>
            </form>
            <div className="space-y-2 max-h-48 overflow-y-auto pt-2 border-t border-[#eef3f6]">
              {shareLinks.map((lnk) => {
                const url = `${window.location.origin}/?share=${lnk.token}`;
                return (
                  <div
                    key={lnk.token}
                    className="p-2.5 rounded-lg border border-[#dce5ea] flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#0f172a] truncate">{lnk.label}</div>
                      <div className="font-mono text-[11px] text-[#5b6e7d] truncate">{url}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(url);
                        setCopiedToken(lnk.token);
                        window.setTimeout(() => setCopiedToken(null), 2000);
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      {copiedToken === lnk.token ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#0f766e]" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> Copy
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
              {shareLinks.length === 0 && (
                <div className="text-xs text-[#5b6e7d] flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" /> No active share links yet.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Edit Driver Pin Suggestion */}
      {editingSug && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveSuggestionEdit}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-sm w-full p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">Edit Driver Pin Suggestion</h3>
              <button
                type="button"
                onClick={() => setEditingSug(null)}
                aria-label="Close Edit Driver Pin Suggestion modal"
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Customer / Store Name
              </label>
              <input
                type="text"
                required
                value={esName}
                onChange={(e) => setEsName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Notes</label>
              <input
                type="text"
                value={esNotes}
                onChange={(e) => setEsNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Lat</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={esLat}
                  onChange={(e) => setEsLat(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Lon</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={esLon}
                  onChange={(e) => setEsLon(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingSug(null)}
                className="px-3 py-2 rounded-lg border border-[#dce5ea] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
              >
                Save Suggestion
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmation Dialog */}
      {confirmDialog && (
        <div className="fixed inset-0 z-[1100] bg-slate-900/55 flex items-center justify-center p-4">
          <div className="bg-white border border-[#dce5ea] rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl">
            <h3 className="font-bold text-sm text-[#0f172a]">{confirmDialog.title}</h3>
            <p className="text-xs text-[#475569]">{confirmDialog.message}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmDialog(null)}
                className="px-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmDialog.onConfirm();
                    setConfirmDialog(null);
                  } catch (err: unknown) {
                    notify(err instanceof Error ? err.message : 'Delete failed.');
                    setConfirmDialog(null);
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[#dc2626] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {confirmBusy ? 'Deleting…' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: 30-Day Geofence Traffic Analysis */}
      {trafficAnalysisOpen && (
        <div className="fixed inset-0 z-[1050] bg-slate-900/55 flex items-center justify-center p-4">
          <div className="bg-white border border-[#dce5ea] rounded-2xl max-w-5xl w-full max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-[#eef3f6] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div>
                <div className="flex items-center gap-2">
                  <Flame className="w-4 h-4 text-[#dc2626]" />
                  <h3 className="font-bold text-base text-[#0f172a]">
                    Geofence Traffic Analysis (Last 30 Days)
                  </h3>
                </div>
                <p className="text-xs text-[#5b6e7d] mt-0.5">
                  Most frequently visited zones ·{' '}
                  {trafficData ? `As of ${trafficData.as_of_date}` : 'Loading 30-day window'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowTrafficHeatmap((v) => !v)}
                  className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer whitespace-nowrap ${
                    showTrafficHeatmap
                      ? 'border-[#dc2626] bg-[#fff5f5] text-[#b91c1c]'
                      : 'border-[#dce5ea] bg-white hover:bg-[#f4f7f9] text-[#12334b]'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" />
                  {showTrafficHeatmap ? 'Heatmap Overlay: On' : 'Heatmap Overlay: Off'}
                </button>
                <button
                  type="button"
                  onClick={handleExportTrafficCsv}
                  disabled={!trafficData || filteredTrafficStats.length === 0}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#12334b] cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-[#0f766e]" /> Export CSV
                </button>
                <button
                  type="button"
                  onClick={() => setTrafficAnalysisOpen(false)}
                  aria-label="Close Geofence Traffic Analysis modal"
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] text-[#5b6e7d] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* 4-Column KPI Summary Row */}
            <div className="px-5 py-3.5 bg-[#f8fafb] border-b border-[#eef3f6] grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
              <div className="bg-white border border-[#dce5ea] rounded-xl px-3.5 py-2.5">
                <div className="text-[11px] font-medium text-[#5b6e7d]">Monitored Zones</div>
                <div className="text-lg font-bold font-mono tabular-nums text-[#0f172a] mt-0.5">
                  {trafficData ? trafficData.total_geofences : '—'}
                </div>
              </div>
              <div className="bg-white border border-[#dce5ea] rounded-xl px-3.5 py-2.5">
                <div className="text-[11px] font-medium text-[#5b6e7d]">Active Visited Zones</div>
                <div className="text-lg font-bold font-mono tabular-nums text-[#0f766e] mt-0.5">
                  {trafficData ? trafficData.active_geofences_with_visits : '—'}
                </div>
              </div>
              <div className="bg-white border border-[#dce5ea] rounded-xl px-3.5 py-2.5">
                <div className="text-[11px] font-medium text-[#5b6e7d]">Total 30-Day Visits</div>
                <div className="text-lg font-bold font-mono tabular-nums text-[#0f172a] mt-0.5">
                  {trafficData ? trafficData.total_visits : '—'}
                  {trafficData && (
                    <span className="text-xs font-normal text-[#5b6e7d] ml-1.5">
                      · {trafficData.total_dwell_hours}h dwell
                    </span>
                  )}
                </div>
              </div>
              <div className="bg-white border border-[#dce5ea] rounded-xl px-3.5 py-2.5">
                <div className="text-[11px] font-medium text-[#5b6e7d]">Most Visited Zone</div>
                <div className="text-sm font-bold text-[#0f172a] mt-0.5 truncate">
                  {trafficData?.most_visited_geofence
                    ? trafficData.most_visited_geofence.name
                    : 'No visits recorded'}
                </div>
                {trafficData?.most_visited_geofence && (
                  <div className="text-[11px] font-mono tabular-nums text-[#dc2626]">
                    {trafficData.most_visited_geofence.total_visits} visits
                  </div>
                )}
              </div>
            </div>

            {/* Search & Filters */}
            <div className="px-5 py-3 border-b border-[#eef3f6] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={trafficSearch}
                  onChange={(e) => setTrafficSearch(e.target.value)}
                  placeholder="Search zone, customer, municipality, or plate…"
                  className="w-full min-h-[40px] pl-8 pr-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs text-[#0f172a] focus:outline-none focus:border-[#0f766e]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 bg-[#f1f5f8] p-1 rounded-lg">
                  {(
                    [
                      ['all', 'All Tiers'],
                      ['high', 'High'],
                      ['medium', 'Medium'],
                      ['low', 'Low'],
                      ['none', 'No Visits'],
                    ] as const
                  ).map(([tierKey, label]) => (
                    <button
                      key={tierKey}
                      type="button"
                      onClick={() => setTrafficTierFilter(tierKey)}
                      className={`min-h-[32px] px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                        trafficTierFilter === tierKey
                          ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                          : 'text-[#5b6e7d] hover:text-[#0f172a]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 bg-[#f1f5f8] p-1 rounded-lg">
                  {(
                    [
                      ['all', 'All Types'],
                      ['customer', 'Customers'],
                      ['plant', 'Plant'],
                    ] as const
                  ).map(([typeKey, label]) => (
                    <button
                      key={typeKey}
                      type="button"
                      onClick={() => setTrafficZoneTypeFilter(typeKey)}
                      className={`min-h-[32px] px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                        trafficZoneTypeFilter === typeKey
                          ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                          : 'text-[#5b6e7d] hover:text-[#0f172a]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Summarized Table */}
            <div className="flex-1 overflow-auto">
              {trafficLoading && !trafficData ? (
                <div className="p-8 space-y-2">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-11 bg-[#f1f5f8] rounded-lg animate-pulse" />
                  ))}
                </div>
              ) : trafficError ? (
                <div className="p-8 text-center space-y-2">
                  <div className="text-sm font-semibold text-[#dc2626]">{trafficError}</div>
                  <button
                    type="button"
                    onClick={() => fetchTrafficAnalysis()}
                    className="px-4 py-2 rounded-lg bg-[#12334b] text-white text-xs font-semibold cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : filteredTrafficStats.length === 0 ? (
                <div className="p-10 text-center text-xs text-[#5b6e7d]">
                  No geofence traffic records match your current search or tier filters.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[#f8fafb] border-b border-[#dce5ea] text-[11px] font-semibold text-[#5b6e7d]">
                    <tr>
                      <th className="py-2.5 px-4 w-14">Rank</th>
                      <th className="py-2.5 px-3">Geofence Zone</th>
                      <th className="py-2.5 px-3 w-24">Type</th>
                      <th className="py-2.5 px-3 w-44">30-Day Visits</th>
                      <th className="py-2.5 px-3">Unique Trucks</th>
                      <th className="py-2.5 px-3 text-right">Dwell Time</th>
                      <th className="py-2.5 px-3 w-28">Peak Hour</th>
                      <th className="py-2.5 px-4 text-right w-32">Map</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef3f6]">
                    {filteredTrafficStats.map((row) => {
                      const barColor =
                        row.traffic_tier === 'high'
                          ? 'bg-[#dc2626]'
                          : row.traffic_tier === 'medium'
                          ? 'bg-[#d97706]'
                          : row.traffic_tier === 'low'
                          ? 'bg-[#0284c7]'
                          : 'bg-[#cbd5e1]';
                      const tierLabel =
                        row.traffic_tier === 'high'
                          ? 'High'
                          : row.traffic_tier === 'medium'
                          ? 'Medium'
                          : row.traffic_tier === 'low'
                          ? 'Low'
                          : 'None';
                      const tierTextClass =
                        row.traffic_tier === 'high'
                          ? 'text-[#dc2626]'
                          : row.traffic_tier === 'medium'
                          ? 'text-[#d97706]'
                          : row.traffic_tier === 'low'
                          ? 'text-[#0284c7]'
                          : 'text-[#64748b]';

                      return (
                        <tr key={row.geofence_id} className="hover:bg-[#f8fafb] transition-colors">
                          <td className="py-2.5 px-4 font-mono tabular-nums font-bold text-[#475569]">
                            #{row.traffic_rank}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-[#0f172a]">{row.name}</div>
                            <div className="text-[11px] text-[#5b6e7d]">
                              {[row.customer_name, row.municipality].filter(Boolean).join(' · ') ||
                                'Isabela'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[#475569] capitalize">{row.zone_type}</td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="font-mono tabular-nums font-bold text-[#0f172a]">
                                {row.total_visits_30d}
                              </span>
                              <span className={`text-[11px] font-semibold ${tierTextClass}`}>
                                {tierLabel}
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-[#eef3f6] rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${barColor}`}
                                style={{
                                  width: `${
                                    row.total_visits_30d > 0
                                      ? Math.max(8, Math.round(row.heat_intensity * 100))
                                      : 0
                                  }%`,
                                }}
                              />
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-mono tabular-nums font-semibold text-[#0f172a]">
                              {row.unique_trucks_count} trucks
                            </div>
                            {row.unique_trucks.length > 0 && (
                              <div className="text-[11px] font-mono text-[#5b6e7d] truncate max-w-[180px]">
                                {row.unique_trucks.join(', ')}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            <div className="font-semibold text-[#0f172a]">
                              {row.total_dwell_minutes}m
                            </div>
                            <div className="text-[11px] text-[#5b6e7d]">
                              {row.avg_dwell_minutes}m avg
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#334155]">
                            {row.peak_hour_label || '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleLocateTrafficZone(row)}
                              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white hover:bg-[#f4f7f9] text-xs font-semibold text-[#12334b] cursor-pointer whitespace-nowrap"
                            >
                              <MapPin className="w-3.5 h-3.5 text-[#0f766e]" />
                              Locate
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      <FloatingToast toast={actionToast} onDismiss={dismiss} />
    </div>
  );
};
