import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { getLiteModeEnabled } from '../client/liteMode';

export type MapBaseLayerId = 'satellite' | 'street' | 'terrain';

export interface MapBaseLayerOption {
  id: MapBaseLayerId;
  label: string;
  description: string;
}

export const MAP_BASE_LAYER_OPTIONS: MapBaseLayerOption[] = [
  { id: 'satellite', label: 'Satellite', description: 'Aerial imagery + roads' },
  { id: 'street', label: 'Street', description: 'OpenStreetMap streets' },
  { id: 'terrain', label: 'Terrain', description: 'Topographic relief & contours' },
];

const LAYER_PREF_KEY = 'mgtrack_map_base_layer_v1';

export function getSavedMapBaseLayer(): MapBaseLayerId {
  try {
    const val = window.localStorage.getItem(LAYER_PREF_KEY);
    if (val === 'satellite' || val === 'street' || val === 'terrain') {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return getLiteModeEnabled() ? 'street' : 'satellite';
}

export function saveMapBaseLayer(layer: MapBaseLayerId): void {
  try {
    window.localStorage.setItem(LAYER_PREF_KEY, layer);
  } catch {
    // ignore storage errors
  }
}

export interface MgMapLayers {
  map: L.Map;
  geofenceRadiusPane: string;
  routeLinePane: string;
  geofenceMarkerPane: string;
  gpsMarkerPane: string;
  radiusCanvas: L.Canvas;
  markerCanvas: L.Canvas;
  setBaseLayer: (layerId: MapBaseLayerId) => void;
  setSatelliteLabels: (enabled: boolean) => void;
}

export interface CreateMgMapOptions {
  defaultLayer?: MapBaseLayerId;
  showSatelliteLabels?: boolean;
  showBuiltInLayerControl?: boolean;
  zoomPosition?: L.ControlPosition;
}

const markerAnimRafs = new WeakMap<L.Marker, number>();

/**
 * Smoothly interpolates a Leaflet marker to a new coordinate via requestAnimationFrame
 * without CSS transition lag during map zoom or pan.
 */
export function smoothMoveMarker(
  marker: L.Marker,
  targetLatLng: [number, number],
  durationMs = 450
): void {
  const activeRaf = markerAnimRafs.get(marker);
  if (activeRaf !== undefined) {
    window.cancelAnimationFrame(activeRaf);
    markerAnimRafs.delete(marker);
  }

  const from = marker.getLatLng();
  const [toLat, toLon] = targetLatLng;
  if (!Number.isFinite(toLat) || !Number.isFinite(toLon)) return;

  const dLat = toLat - from.lat;
  const dLon = toLon - from.lng;
  const approxDistM = Math.hypot(dLat * 110_574, dLon * 111_320 * Math.cos((toLat * Math.PI) / 180));

  const reducedMotion =
    getLiteModeEnabled() ||
    (typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  if (reducedMotion || durationMs <= 0 || approxDistM < 0.5 || approxDistM > 2500) {
    marker.setLatLng(targetLatLng);
    return;
  }

  const startMs = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - startMs) / durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    marker.setLatLng([from.lat + dLat * eased, from.lng + dLon * eased]);
    if (t < 1) {
      const raf = window.requestAnimationFrame(step);
      markerAnimRafs.set(marker, raf);
    } else {
      markerAnimRafs.delete(marker);
    }
  };
  const raf = window.requestAnimationFrame(step);
  markerAnimRafs.set(marker, raf);
}

export function createMgTrackMap(
  container: HTMLElement,
  center: [number, number] = [16.77, 121.66],
  zoom = 11,
  options: CreateMgMapOptions = {}
): MgMapLayers {
  const initialLayer: MapBaseLayerId =
    getLiteModeEnabled() && !options.defaultLayer
      ? 'street'
      : options.defaultLayer ?? getSavedMapBaseLayer();
  let labelsVisible = options.showSatelliteLabels ?? !getLiteModeEnabled();
  let activeLayerId: MapBaseLayerId = initialLayer;

  const map = L.map(container, {
    center,
    zoom,
    zoomControl: false,
    doubleClickZoom: false,
    fadeAnimation: !getLiteModeEnabled(),
    zoomAnimation: !getLiteModeEnabled(),
  });

  L.control.zoom({ position: options.zoomPosition ?? 'topleft' }).addTo(map);

  map.createPane('imageryPane').style.zIndex = '200';
  map.createPane('labelsPane').style.zIndex = '350';
  const radiusPane = map.createPane('geofenceRadiusPane');
  radiusPane.style.zIndex = '580';
  radiusPane.style.pointerEvents = 'none';
  map.createPane('routeLinePane').style.zIndex = '610';
  map.createPane('geofenceMarkerPane').style.zIndex = '650';
  map.createPane('gpsMarkerPane').style.zIndex = '680';

  const radiusCanvas = L.canvas({ pane: 'geofenceRadiusPane', padding: 0.5 });
  const markerCanvas = L.canvas({ pane: 'geofenceMarkerPane', padding: 0.5 });

  const satellite = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    {
      pane: 'imageryPane',
      maxZoom: 19,
      attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
    }
  );

  const streets = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    pane: 'imageryPane',
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  });

  const terrain = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    {
      pane: 'imageryPane',
      maxZoom: 19,
      attribution: 'Terrain &copy; Esri, HERE, Garmin, USGS',
    }
  );

  const placeLabels = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    {
      pane: 'labelsPane',
      maxZoom: 19,
      opacity: 1,
    }
  );

  const roadLabels = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
    {
      pane: 'labelsPane',
      maxZoom: 19,
      opacity: 1,
    }
  );

  const baseLayers: Record<MapBaseLayerId, L.TileLayer> = {
    satellite,
    street: streets,
    terrain,
  };

  const syncLabels = () => {
    const shouldShowLabels = activeLayerId === 'satellite' && labelsVisible;
    if (shouldShowLabels) {
      if (!map.hasLayer(placeLabels)) placeLabels.addTo(map);
      if (!map.hasLayer(roadLabels)) roadLabels.addTo(map);
    } else {
      if (map.hasLayer(placeLabels)) map.removeLayer(placeLabels);
      if (map.hasLayer(roadLabels)) map.removeLayer(roadLabels);
    }
  };

  const setBaseLayer = (layerId: MapBaseLayerId) => {
    activeLayerId = layerId;
    saveMapBaseLayer(layerId);
    for (const [id, layer] of Object.entries(baseLayers) as Array<[MapBaseLayerId, L.TileLayer]>) {
      if (id === layerId) {
        if (!map.hasLayer(layer)) layer.addTo(map);
      } else if (map.hasLayer(layer)) {
        map.removeLayer(layer);
      }
    }
    syncLabels();
  };

  const setSatelliteLabels = (enabled: boolean) => {
    labelsVisible = enabled;
    syncLabels();
  };

  setBaseLayer(initialLayer);

  if (options.showBuiltInLayerControl) {
    L.control
      .layers(
        { Satellite: satellite, Street: streets, Terrain: terrain },
        {},
        { collapsed: true, position: 'topright' }
      )
      .addTo(map);

    map.on('baselayerchange', (e) => {
      if (e.layer === satellite) activeLayerId = 'satellite';
      else if (e.layer === streets) activeLayerId = 'street';
      else if (e.layer === terrain) activeLayerId = 'terrain';
      saveMapBaseLayer(activeLayerId);
      syncLabels();
    });
  }

  return {
    map,
    geofenceRadiusPane: 'geofenceRadiusPane',
    routeLinePane: 'routeLinePane',
    geofenceMarkerPane: 'geofenceMarkerPane',
    gpsMarkerPane: 'gpsMarkerPane',
    radiusCanvas,
    markerCanvas,
    setBaseLayer,
    setSatelliteLabels,
  };
}

export function createGeofencePointIcon(
  active: boolean,
  zoneType: 'plant' | 'customer' | 'warehouse' | 'restricted' = 'customer'
): L.DivIcon {
  const html = active
    ? '<span class="mg-map-pin--selected"><i></i></span>'
    : `<span class="mg-map-point-dot ${zoneType === 'plant' ? 'mg-map-point-dot--plant' : ''}"><i></i></span>`;

  return L.divIcon({
    className: 'mg-map-pin-wrap',
    html,
    iconSize: active ? [26, 26] : zoneType === 'plant' ? [20, 20] : [14, 14],
    iconAnchor: active ? [13, 24] : zoneType === 'plant' ? [10, 10] : [7, 7],
    tooltipAnchor: active ? [0, -24] : [0, -10],
  });
}

export function escapeHtml(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function createTruckMarkerIcon(
  label: string,
  color: string,
  headingDeg?: number | null
): L.DivIcon {
  const safeLabel = escapeHtml(label);
  const validHeading =
    headingDeg != null && Number.isFinite(headingDeg)
      ? Math.round(((headingDeg % 360) + 360) % 360)
      : null;
  const headingSvg =
    validHeading !== null
      ? `<svg width="11" height="11" viewBox="0 0 12 12" style="transform:rotate(${validHeading}deg);flex-shrink:0;" aria-hidden="true"><path d="M6 1L10.5 10.5L6 8.2L1.5 10.5Z" fill="#ffffff"/></svg>`
      : '';
  return L.divIcon({
    className: 'mg-map-pin-wrap',
    html: `<span class="mg-gps-truck-marker" style="background:${color}"><span class="mg-gps-pulse"></span>${headingSvg}<span>${safeLabel}</span></span>`,
    iconSize: [132, 26],
    iconAnchor: [14, 13],
    tooltipAnchor: [0, -16],
  });
}

export function createRouteStopIcon(
  durationLabel: string,
  options?: { isOngoing?: boolean; stopNumber?: number }
): L.DivIcon {
  const safeLabel = escapeHtml(durationLabel);
  const prefix = options?.isOngoing
    ? 'STOPPED'
    : options?.stopNumber
    ? `STOP ${options.stopNumber}`
    : 'STOP';
  const text = safeLabel && safeLabel !== 'Stop' ? `${prefix} · ${safeLabel}` : prefix;
  const width = Math.max(72, Math.round(text.length * 6.8 + 24));
  return L.divIcon({
    className: 'mg-map-pin-wrap',
    html: `<span class="mg-route-stop-pin${options?.isOngoing ? ' mg-route-stop-pin--ongoing' : ''}"><span class="mg-stop-glyph"></span><span>${text}</span></span>`,
    iconSize: [width, 24],
    iconAnchor: [Math.round(width / 2), 12],
    tooltipAnchor: [0, -15],
  });
}
