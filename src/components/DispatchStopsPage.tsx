import L from 'leaflet';
import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CopyPlus,
  Edit3,
  GitMerge,
  Link2,
  ListOrdered,
  PackageCheck,
  Plus,
  Route as RouteIcon,
  Sparkles,
  Trash2,
  Truck,
  X,
  ArrowRight,
  ArrowUpDown,
  Clock,
  Compass,
  Fuel,
  Gauge,
  Info,
} from 'lucide-react';
import { apiFetch, connectTrackingWs } from '../client/api';
import {
  buildSpeedRouteData,
  getDefaultTruckColor,
  SPEED_BAND_META,
} from '../shared/routeSpeedSegments';
import type {
  AiRouteOptimizationResult,
  Customer,
  DailyDelivery,
  DefaultRoute,
  FleetPersonnel,
  FleetTruck,
  LocationPoint,
  RoadRouteResult,
  TruckRun,
  User,
} from '../shared/types';
import { FloatingToast, useFloatingToast } from './FloatingToast';
import {
  createMgTrackMap,
  createRouteStopIcon,
  createTruckMarkerIcon,
  escapeHtml,
} from './leafletHelper';

function manilaToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export const DispatchStopsPage: React.FC<{ user: User }> = ({ user }) => {
  const [date, setDate] = useState(manilaToday);
  const [runs, setRuns] = useState<TruckRun[]>([]);
  const [deliveries, setDeliveries] = useState<DailyDelivery[]>([]);
  const [trucks, setTrucks] = useState<FleetTruck[]>([]);
  const [personnel, setPersonnel] = useState<FleetPersonnel[]>([]);
  const [routes, setRoutes] = useState<DefaultRoute[]>([]);
  const { toast, notify, dismiss } = useFloatingToast(4000);

  // Create Run modal/form
  const [showNewRun, setShowNewRun] = useState(false);
  const [newRunPlate, setNewRunPlate] = useState('');
  const [newRunDriver, setNewRunDriver] = useState('');
  const [newRunAgent, setNewRunAgent] = useState('');
  const [newRunRoute, setNewRunRoute] = useState('');
  const [newRunConvoy, setNewRunConvoy] = useState('');
  const [newRunLoadOut, setNewRunLoadOut] = useState('60');

  // Combine / Convoy Modal
  const [combineModalOpen, setCombineModalOpen] = useState(false);
  const [combineMode, setCombineMode] = useState<'convoy' | 'merge'>('convoy');
  const [combineSourceRunId, setCombineSourceRunId] = useState('');
  const [combineTargetRunId, setCombineTargetRunId] = useState('');
  const [combineConvoyCode, setCombineConvoyCode] = useState('');
  const [combineBusy, setCombineBusy] = useState(false);

  // Load default route selector
  const [routeLoadPlate, setRouteLoadPlate] = useState('');
  const [routeLoadId, setRouteLoadId] = useState('');

  // Quick Add Stop inside a truck run or unassigned
  const [stopCustomerQuery, setStopCustomerQuery] = useState('');
  const [customerMatches, setCustomerMatches] = useState<Customer[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [stopPlate, setStopPlate] = useState('');
  const [stopQty, setStopQty] = useState('20');

  // Reconciliation edit state keyed by run.id
  const [loadEdits, setLoadEdits] = useState<
    Record<number, { load_out: string; ret_full: string; ret_empty: string }>
  >({});

  // AI Route Optimizer Modal
  const [aiOptimizerResult, setAiOptimizerResult] = useState<AiRouteOptimizationResult | null>(null);
  const [aiOptimizerLoading, setAiOptimizerLoading] = useState(false);
  const [aiApplying, setAiApplying] = useState(false);

  // True Route Modal
  const [routeModal, setRouteModal] = useState<{
    run: TruckRun;
    road: RoadRouteResult;
    points: LocationPoint[];
  } | null>(null);
  const modalMapHostRef = useRef<HTMLDivElement | null>(null);

  // Edit Run Modal
  const [editingRun, setEditingRun] = useState<TruckRun | null>(null);
  const [erPlate, setErPlate] = useState('');
  const [erDriver, setErDriver] = useState('');
  const [erAgent, setErAgent] = useState('');
  const [erRoute, setErRoute] = useState('');
  const [erConvoy, setErConvoy] = useState('');
  const [erStatus, setErStatus] = useState<TruckRun['status']>('planned');
  const [erNotes, setErNotes] = useState('');

  // Edit Stop Modal
  const [editingStop, setEditingStop] = useState<DailyDelivery | null>(null);
  const [esCustomerName, setEsCustomerName] = useState('');
  const [esMuni, setEsMuni] = useState('');
  const [esPlate, setEsPlate] = useState('');
  const [esPlannedQty, setEsPlannedQty] = useState('0');
  const [esActualQty, setEsActualQty] = useState('');
  const [esEmptyQty, setEsEmptyQty] = useState('');
  const [esPayMethod, setEsPayMethod] = useState('');
  const [esStatus, setEsStatus] = useState<DailyDelivery['status']>('planned');
  const [esRemarks, setEsRemarks] = useState('');

  // Confirmation Dialog
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const canManage = user.role === 'site_admin' || user.role === 'staff_encoder';

  const loadAll = async (targetDate = date) => {
    const [rRes, dRes] = await Promise.all([
      apiFetch<{ runs: TruckRun[] }>(`/api/runs?date=${encodeURIComponent(targetDate)}`),
      apiFetch<{ deliveries: DailyDelivery[] }>(
        `/api/deliveries?date=${encodeURIComponent(targetDate)}`
      ),
    ]);
    setRuns(rRes.runs);
    setDeliveries(dRes.deliveries);
    const edits: Record<number, { load_out: string; ret_full: string; ret_empty: string }> = {};
    for (const r of rRes.runs) {
      edits[r.id] = {
        load_out: String(r.load_out_full ?? 0),
        ret_full: r.returned_full != null ? String(r.returned_full) : '',
        ret_empty: r.returned_empty != null ? String(r.returned_empty) : '',
      };
    }
    setLoadEdits(edits);
  };

  useEffect(() => {
    apiFetch<{ trucks: FleetTruck[]; personnel: FleetPersonnel[]; routes: DefaultRoute[] }>(
      '/api/fleet'
    )
      .then((res) => {
        setTrucks(res.trucks);
        setPersonnel(res.personnel);
        setRoutes(res.routes);
        if (res.trucks[0]) {
          const first = res.trucks[0];
          setNewRunPlate(first.plate_number);
          setRouteLoadPlate(first.plate_number);
          setStopPlate(first.plate_number);
          const defDrv = res.personnel.find((p) => p.id === first.default_driver_id);
          const defAgt = res.personnel.find((p) => p.id === first.default_agent_id);
          const defRt = res.routes.find((r) => r.id === first.default_route_id);
          if (defDrv) setNewRunDriver(defDrv.full_name);
          if (defAgt) setNewRunAgent(defAgt.full_name);
          if (defRt) setNewRunRoute(defRt.route_name);
        }
        if (res.routes[0]) {
          setNewRunRoute((prev) => prev || res.routes[0].route_name);
          setRouteLoadId(String(res.routes[0].id));
        }
      })
      .catch((err: unknown) => {
        notify(err instanceof Error ? err.message : 'Unable to load fleet directory.');
      });
  }, []);

  useEffect(() => {
    loadAll(date).catch((err: unknown) => {
      notify(err instanceof Error ? err.message : 'Unable to load runs & deliveries.');
    });
    const disconnect = connectTrackingWs((msg) => {
      if (msg.type === 'run:update' || msg.type === 'delivery:update') {
        loadAll(date).catch(() => {});
      }
    });
    return disconnect;
  }, [date]);

  useEffect(() => {
    if (stopCustomerQuery.trim().length < 2) {
      setCustomerMatches([]);
      return;
    }
    const t = window.setTimeout(() => {
      apiFetch<{ customers: Customer[] }>(
        `/api/customers?q=${encodeURIComponent(stopCustomerQuery.trim())}&pageSize=8`
      )
        .then((res) => setCustomerMatches(res.customers))
        .catch(() => {});
    }, 180);
    return () => window.clearTimeout(t);
  }, [stopCustomerQuery]);

  // Modal Leaflet render with truck-colored inner route + speed-colored outer outline & stop pins
  useEffect(() => {
    if (!routeModal || !modalMapHostRef.current) return;
    const layers = createMgTrackMap(modalMapHostRef.current, [16.77, 121.66], 12, {
      showBuiltInLayerControl: true,
      zoomPosition: 'bottomright',
    });
    const snappedCoords =
      routeModal.road.coordinates.length >= 2 ? routeModal.road.coordinates : undefined;
    const coords =
      snappedCoords || routeModal.points.map((p) => [p.latitude, p.longitude] as [number, number]);
    const speedData = buildSpeedRouteData(routeModal.points, snappedCoords);
    const matchedTruck = trucks.find(
      (t) => t.plate_number.trim().toLowerCase() === routeModal.run.truck_plate.trim().toLowerCase()
    );
    const truckColor = matchedTruck?.route_color || getDefaultTruckColor(routeModal.run.truck_plate);

    if (coords.length >= 2) {
      if (speedData.segments.length > 0) {
        for (const seg of speedData.segments) {
          if (seg.coords.length < 2) continue;
          const meta = SPEED_BAND_META[seg.band];
          L.polyline(seg.coords, {
            pane: layers.routeLinePane,
            color: seg.color,
            weight: 12,
            opacity: 0.96,
            lineCap: 'round',
            lineJoin: 'round',
          })
            .bindTooltip(`${meta.label} outline (${meta.rangeLabel}) · avg ${seg.avgKmh} km/h`, {
              className: 'mg-map-tooltip',
            })
            .addTo(layers.map);
        }
      }

      const casing = L.polyline(coords, {
        pane: layers.routeLinePane,
        color: '#ffffff',
        weight: 6.8,
        opacity: 0.96,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(layers.map);

      L.polyline(coords, {
        pane: layers.routeLinePane,
        color: truckColor,
        weight: 4.4,
        opacity: 1,
        lineCap: 'round',
        lineJoin: 'round',
      })
        .bindTooltip(`${escapeHtml(routeModal.run.truck_plate)} · Truck Route`, {
          className: 'mg-map-tooltip',
        })
        .addTo(layers.map);

      if (routeModal.road.off_road_spurs && routeModal.road.off_road_spurs.length > 0) {
        for (const spur of routeModal.road.off_road_spurs) {
          if (spur.length < 2) continue;
          L.polyline(spur, {
            pane: layers.routeLinePane,
            color: '#ffffff',
            weight: 6,
            opacity: 0.92,
            lineCap: 'round',
          }).addTo(layers.map);
          L.polyline(spur, {
            pane: layers.routeLinePane,
            color: '#7c3aed',
            weight: 4,
            opacity: 0.96,
            dashArray: '2 7',
            lineCap: 'round',
          })
            .bindTooltip('Off-road / foot GPS trail', { className: 'mg-map-tooltip' })
            .addTo(layers.map);
        }
      }

      speedData.stops.forEach((stopClue, idx) => {
        const startTime = stopClue.startedAt ? stopClue.startedAt.slice(11, 16) : '';
        const endTime = stopClue.endedAt ? stopClue.endedAt.slice(11, 16) : '';
        const rangeStr = startTime && endTime ? ` · ${startTime}–${endTime}` : '';
        L.circleMarker([stopClue.latitude, stopClue.longitude], {
          pane: layers.gpsMarkerPane,
          radius: stopClue.isOngoing ? 22 : 17,
          color: '#dc2626',
          weight: 2.5,
          dashArray: '4 4',
          fillColor: '#dc2626',
          fillOpacity: 0.22,
        }).addTo(layers.map);
        L.marker([stopClue.latitude, stopClue.longitude], {
          pane: layers.gpsMarkerPane,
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
          .addTo(layers.map);
      });

      L.marker(coords[coords.length - 1], {
        pane: layers.gpsMarkerPane,
        icon: createTruckMarkerIcon(routeModal.run.truck_plate, truckColor),
        zIndexOffset: 500,
      }).addTo(layers.map);
      layers.map.fitBounds(casing.getBounds(), { padding: [36, 36] });
    } else if (coords.length === 1) {
      L.marker(coords[0], {
        pane: layers.gpsMarkerPane,
        icon: createTruckMarkerIcon(routeModal.run.truck_plate, truckColor),
      }).addTo(layers.map);
      layers.map.setView(coords[0], 14);
    }

    return () => {
      layers.map.remove();
    };
  }, [routeModal, trucks]);

  const handleCopyYesterday = async () => {
    try {
      const res = await apiFetch<{ runsCreated: number; stopsCreated: number }>(
        '/api/runs/clone-yesterday',
        {
          method: 'POST',
          body: JSON.stringify({ date }),
        }
      );
      await loadAll(date);
      notify(`Copied ${res.runsCreated} run(s) and ${res.stopsCreated} stop(s) onto ${date}.`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'No previous run found to copy.');
    }
  };

  const handleLoadRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!routeLoadPlate || !routeLoadId) return;
    try {
      const res = await apiFetch<{ route: DefaultRoute; stopsCreated: number }>(
        '/api/runs/load-route',
        {
          method: 'POST',
          body: JSON.stringify({ date, truck_plate: routeLoadPlate, route_id: Number(routeLoadId) }),
        }
      );
      await loadAll(date);
      notify(`Loaded ${res.stopsCreated} stops from ${res.route.route_name} onto ${routeLoadPlate}.`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to load route.');
    }
  };

  const handleOpenAiOptimizer = async (truckPlate: string) => {
    setAiOptimizerLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; result: AiRouteOptimizationResult }>(
        '/api/runs/ai-route-optimizer',
        {
          method: 'POST',
          body: JSON.stringify({ date, truck_plate: truckPlate, apply: false }),
        }
      );
      setAiOptimizerResult(res.result);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to analyze stops for AI optimization.');
    } finally {
      setAiOptimizerLoading(false);
    }
  };

  const handleApplyAiOptimization = async () => {
    if (!aiOptimizerResult || aiApplying) return;
    setAiApplying(true);
    try {
      const res = await apiFetch<{ ok: boolean; result: AiRouteOptimizationResult }>(
        '/api/runs/ai-route-optimizer',
        {
          method: 'POST',
          body: JSON.stringify({
            date,
            truck_plate: aiOptimizerResult.truck_plate,
            apply: true,
          }),
        }
      );
      await loadAll(date);
      notify(
        `Applied AI fuel-efficient sequence to ${aiOptimizerResult.truck_plate} (~${res.result.fuel_saved_liters} L diesel saved).`
      );
      setAiOptimizerResult(null);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to apply sequence.');
    } finally {
      setAiApplying(false);
    }
  };

  const handleOptimizeStops = async (truckPlate: string) => {
    try {
      const res = await apiFetch<{ total_distance_km: number; snapped: boolean }>(
        '/api/runs/optimize-stops',
        {
          method: 'POST',
          body: JSON.stringify({ date, truck_plate: truckPlate }),
        }
      );
      await loadAll(date);
      notify(
        `Optimized stop sequence for ${truckPlate} (~${res.total_distance_km} km ${
          res.snapped ? 'driving' : 'straight-line'
        }).`
      );
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Optimization failed.');
    }
  };

  const handleCreateRun = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          run_date: date,
          truck_plate: newRunPlate,
          driver_name: newRunDriver || undefined,
          agent_name: newRunAgent || undefined,
          route_name: newRunRoute || undefined,
          convoy_code: newRunConvoy.trim() || undefined,
          load_out_full: Number(newRunLoadOut || 0),
        }),
      });
      setShowNewRun(false);
      setNewRunConvoy('');
      await loadAll(date);
      notify(`Created Truck Run for ${newRunPlate}`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to create run.');
    }
  };

  const openCombineModal = (preselectedSourceId?: number) => {
    const active = runs.filter((r) => r.status !== 'cancelled');
    const src =
      (preselectedSourceId ? active.find((r) => r.id === preselectedSourceId) : active[1]) ||
      active[0];
    const tgt = active.find((r) => r.id !== src?.id) || active[0];
    setCombineSourceRunId(src ? String(src.id) : '');
    setCombineTargetRunId(tgt ? String(tgt.id) : '');
    setCombineMode('convoy');
    setCombineConvoyCode('');
    setCombineModalOpen(true);
  };

  const handleCombineRuns = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!combineSourceRunId || !combineTargetRunId) return;
    setCombineBusy(true);
    try {
      const res = await apiFetch<{
        mode: 'convoy' | 'merge';
        convoy_code?: string;
        moved_stops: number;
        target_run: TruckRun;
        source_run: TruckRun;
      }>('/api/runs/combine', {
        method: 'POST',
        body: JSON.stringify({
          source_run_id: Number(combineSourceRunId),
          target_run_id: Number(combineTargetRunId),
          mode: combineMode,
          convoy_code: combineConvoyCode.trim() || undefined,
        }),
      });
      setCombineModalOpen(false);
      await loadAll(date);
      if (res.mode === 'convoy') {
        notify(
          `Paired ${res.source_run.truck_plate} & ${res.target_run.truck_plate} in ${res.convoy_code}.`
        );
      } else {
        notify(
          `Merged ${res.moved_stops} stop(s) from ${res.source_run.truck_plate} into ${res.target_run.truck_plate}.`
        );
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to combine truck runs.');
    } finally {
      setCombineBusy(false);
    }
  };

  const handleSaveLoadout = async (run: TruckRun) => {
    const ed = loadEdits[run.id];
    if (!ed) return;
    try {
      await apiFetch(`/api/runs/${run.id}/loadout`, {
        method: 'PATCH',
        body: JSON.stringify({
          load_out_full: Number(ed.load_out || 0),
          returned_full: ed.ret_full !== '' ? Number(ed.ret_full) : null,
          returned_empty: ed.ret_empty !== '' ? Number(ed.ret_empty) : null,
        }),
      });
      await loadAll(date);
      notify(`Saved cylinder load balance for ${run.truck_plate}`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to save load balance.');
    }
  };

  const handleAddStop = async (e: React.FormEvent) => {
    e.preventDefault();
    const cname = selectedCustomer?.customer_name || stopCustomerQuery.trim();
    if (!cname) return;
    try {
      await apiFetch('/api/deliveries', {
        method: 'POST',
        body: JSON.stringify({
          delivery_date: date,
          customer_id: selectedCustomer?.id || null,
          customer_name: cname,
          municipality: selectedCustomer?.municipality || 'Isabela',
          truck_plate: stopPlate || null,
          planned_quantity: Number(stopQty || 15),
          geofence_id: selectedCustomer?.geofence_id || null,
        }),
      });
      setStopCustomerQuery('');
      setSelectedCustomer(null);
      setCustomerMatches([]);
      await loadAll(date);
      notify(`Scheduled ${cname} on ${stopPlate || 'Unassigned'}`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to add stop.');
    }
  };

  const handleCompleteStop = async (del: DailyDelivery) => {
    try {
      await apiFetch(`/api/deliveries/${del.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: del.status === 'completed' ? 'planned' : 'completed',
          actual_quantity: del.actual_quantity ?? del.planned_quantity ?? 0,
        }),
      });
      await loadAll(date);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update stop status.');
    }
  };

  const openEditRun = (run: TruckRun) => {
    setEditingRun(run);
    setErPlate(run.truck_plate);
    setErDriver(run.driver_name || '');
    setErAgent(run.agent_name || '');
    setErRoute(run.route_name || '');
    setErConvoy(run.convoy_code || '');
    setErStatus(run.status);
    setErNotes(run.notes || '');
  };

  const handleSaveRunEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRun) return;
    try {
      await apiFetch(`/api/runs/${editingRun.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          truck_plate: erPlate,
          driver_name: erDriver || null,
          agent_name: erAgent || null,
          route_name: erRoute || null,
          convoy_code: erConvoy.trim() || null,
          status: erStatus,
          notes: erNotes || null,
        }),
      });
      setEditingRun(null);
      await loadAll(date);
      notify(`Updated truck run ${erPlate}.`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update run.');
    }
  };

  const handleDeleteRun = (run: TruckRun) => {
    setConfirmDialog({
      title: 'Delete Truck Run',
      message: `Delete run for ${run.truck_plate} on ${run.run_date}? Scheduled stops remain in Unassigned/Deliveries.`,
      onConfirm: async () => {
        await apiFetch(`/api/runs/${run.id}`, { method: 'DELETE' });
        await loadAll(date);
        notify(`Deleted run for ${run.truck_plate}.`);
      },
    });
  };

  const openEditStop = (del: DailyDelivery) => {
    setEditingStop(del);
    setEsCustomerName(del.customer_name);
    setEsMuni(del.municipality || '');
    setEsPlate(del.truck_plate || '');
    setEsPlannedQty(String(del.planned_quantity ?? 0));
    setEsActualQty(del.actual_quantity != null ? String(del.actual_quantity) : '');
    setEsEmptyQty(del.empty_collected != null ? String(del.empty_collected) : '');
    setEsPayMethod(del.payment_method || '');
    setEsStatus(del.status);
    setEsRemarks(del.remarks || '');
  };

  const handleSaveStopEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStop) return;
    try {
      await apiFetch(`/api/deliveries/${editingStop.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          customer_name: esCustomerName,
          municipality: esMuni || null,
          truck_plate: esPlate || null,
          planned_quantity: Number(esPlannedQty || 0),
          actual_quantity: esActualQty !== '' ? Number(esActualQty) : null,
          empty_collected: esEmptyQty !== '' ? Number(esEmptyQty) : null,
          payment_method: esPayMethod || null,
          status: esStatus,
          remarks: esRemarks || null,
        }),
      });
      setEditingStop(null);
      await loadAll(date);
      notify(`Updated stop "${esCustomerName}".`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update stop.');
    }
  };

  const handleDeleteStop = (del: DailyDelivery) => {
    setConfirmDialog({
      title: 'Delete Scheduled Stop',
      message: `Remove "${del.customer_name}" from ${del.delivery_date} deliveries?`,
      onConfirm: async () => {
        await apiFetch(`/api/deliveries/${del.id}`, { method: 'DELETE' });
        await loadAll(date);
        notify(`Deleted stop "${del.customer_name}".`);
      },
    });
  };

  const openTrueRoute = async (run: TruckRun) => {
    try {
      const res = await apiFetch<{ road: RoadRouteResult; points: LocationPoint[] }>(
        `/api/routes/snap?date=${encodeURIComponent(date)}&truck_plate=${encodeURIComponent(
          run.truck_plate
        )}`
      );
      setRouteModal({ run, road: res.road, points: res.points });
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to load route preview.');
    }
  };

  const unassignedDeliveries = deliveries.filter((d) => !d.truck_plate);

  return (
    <div className="space-y-4">
      {/* Top Dispatch Action Bar */}
      <div className="bg-white border border-[#dce5ea] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0f172a]">Dispatch &amp; Scheduled Stops</h2>
            <p className="text-xs text-[#5b6e7d]">
              Assign trucks, balance full/empty cylinders, and optimize driving order
            </p>
          </div>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-mono"
          />
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            {runs.filter((r) => r.status !== 'cancelled').length >= 2 && (
              <button
                type="button"
                onClick={() => openCombineModal()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#075fc5] bg-[#eff6ff] hover:bg-[#dbeafe] text-xs font-semibold text-[#075fc5] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Link2 className="w-3.5 h-3.5" /> Combine / Convoy
              </button>
            )}
            <button
              type="button"
              onClick={handleCopyYesterday}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#0f172a] cursor-pointer whitespace-nowrap shrink-0"
            >
              <CopyPlus className="w-3.5 h-3.5 text-[#0f766e]" /> Copy Yesterday&apos;s Run
            </button>
            <button
              type="button"
              onClick={() => setShowNewRun((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> New Truck Run
            </button>
          </div>
        )}
      </div>

      {/* Optional New Run Form */}
      {showNewRun && canManage && (
        <form
          onSubmit={handleCreateRun}
          className="bg-white border border-[#dce5ea] rounded-xl p-4 grid grid-cols-1 md:grid-cols-7 gap-3 items-end"
        >
          <div>
            <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Truck</label>
            <select
              value={newRunPlate}
              onChange={(e) => {
                const plate = e.target.value;
                setNewRunPlate(plate);
                const t = trucks.find((x) => x.plate_number === plate);
                if (t) {
                  const drv = personnel.find((p) => p.id === t.default_driver_id);
                  const agt = personnel.find((p) => p.id === t.default_agent_id);
                  const rt = routes.find((r) => r.id === t.default_route_id);
                  if (drv) setNewRunDriver(drv.full_name);
                  if (agt) setNewRunAgent(agt.full_name);
                  if (rt) setNewRunRoute(rt.route_name);
                }
              }}
              className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
            >
              {trucks.map((t) => (
                <option key={t.id} value={t.plate_number}>
                  {t.plate_number}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Driver</label>
            <select
              value={newRunDriver}
              onChange={(e) => setNewRunDriver(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
            >
              <option value="">Select driver</option>
              {personnel.map((p) => (
                <option key={p.id} value={p.full_name}>
                  {p.full_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Agent</label>
            <select
              value={newRunAgent}
              onChange={(e) => setNewRunAgent(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
            >
              <option value="">Optional agent</option>
              {personnel.map((p) => (
                <option key={p.id} value={p.full_name}>
                  {p.full_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Route</label>
            <select
              value={newRunRoute}
              onChange={(e) => setNewRunRoute(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
            >
              {routes.map((r) => (
                <option key={r.id} value={r.route_name}>
                  {r.route_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
              Convoy Code
            </label>
            <input
              type="text"
              value={newRunConvoy}
              onChange={(e) => setNewRunConvoy(e.target.value)}
              placeholder="e.g. CONVOY-1"
              className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono uppercase"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
              Load Out (Full Cyl)
            </label>
            <input
              type="number"
              min={0}
              value={newRunLoadOut}
              onChange={(e) => setNewRunLoadOut(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
            />
          </div>
          <button
            type="submit"
            className="h-9 px-4 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            Start Run
          </button>
        </form>
      )}

      {/* Quick Tools Row: Load Default Route + Quick Add Customer Stop */}
      {canManage && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <form
            onSubmit={handleLoadRoute}
            className="bg-white border border-[#dce5ea] rounded-xl p-3.5 flex flex-wrap items-center gap-2"
          >
            <span className="text-xs font-semibold text-[#0f172a] mr-1">Load Default Route:</span>
            <select
              value={routeLoadPlate}
              onChange={(e) => setRouteLoadPlate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-mono"
            >
              {trucks.map((t) => (
                <option key={t.id} value={t.plate_number}>
                  {t.plate_number}
                </option>
              ))}
            </select>
            <select
              value={routeLoadId}
              onChange={(e) => setRouteLoadId(e.target.value)}
              className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
            >
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.route_name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-[#12334b] text-white text-xs font-semibold cursor-pointer"
            >
              Load Stops
            </button>
          </form>

          <form
            onSubmit={handleAddStop}
            className="relative bg-white border border-[#dce5ea] rounded-xl p-3.5 flex flex-wrap items-center gap-2"
          >
            <div className="relative flex-1 min-w-[180px]">
              <input
                type="text"
                value={stopCustomerQuery}
                onChange={(e) => {
                  setStopCustomerQuery(e.target.value);
                  setSelectedCustomer(null);
                }}
                placeholder="Type customer from 1,891 directory…"
                className="w-full px-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
              />
              {customerMatches.length > 0 && !selectedCustomer && (
                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-[#dce5ea] rounded-xl shadow-lg z-30 max-h-52 overflow-y-auto divide-y divide-[#eef3f6]">
                  {customerMatches.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSelectedCustomer(c);
                        setStopCustomerQuery(c.customer_name);
                        setCustomerMatches([]);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-[#f4f7f9] text-xs cursor-pointer"
                    >
                      <div className="font-semibold text-[#0f172a]">{c.customer_name}</div>
                      <div className="text-[11px] text-[#5b6e7d]">
                        {c.municipality}
                        {c.geofence_id ? ' · Geofenced' : ''}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <select
              value={stopPlate}
              onChange={(e) => setStopPlate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-mono"
            >
              <option value="">Unassigned</option>
              {trucks.map((t) => (
                <option key={t.id} value={t.plate_number}>
                  {t.plate_number}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              value={stopQty}
              onChange={(e) => setStopQty(e.target.value)}
              className="w-16 px-2 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-mono"
              title="Planned full cylinders"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
            >
              + Add Stop
            </button>
          </form>
        </div>
      )}

      {/* Truck Run Cards */}
      {runs.length === 0 ? (
        <div className="bg-white border border-[#dce5ea] rounded-xl p-10 text-center space-y-2">
          <Truck className="w-8 h-8 text-[#94a3b8] mx-auto" />
          <div className="text-sm font-bold text-[#0f172a]">No truck runs scheduled for {date}</div>
          <p className="text-xs text-[#5b6e7d]">
            Click <strong>Copy Yesterday&apos;s Run</strong> or <strong>New Truck Run</strong> to
            build today&apos;s dispatch in seconds.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {runs.map((run) => {
            const stops = deliveries.filter(
              (d) => (d.truck_plate || '').toLowerCase() === run.truck_plate.toLowerCase()
            );
            const fullDelivered = stops.reduce((s, d) => s + (d.actual_quantity || 0), 0);
            const emptiesPickedUp = stops.reduce((s, d) => s + (d.empty_collected || 0), 0);
            const ed = loadEdits[run.id] || {
              load_out: String(run.load_out_full ?? 0),
              ret_full: '',
              ret_empty: '',
            };
            const retFullNum = ed.ret_full !== '' ? Number(ed.ret_full) : null;
            const variance =
              retFullNum !== null
                ? fullDelivered + retFullNum - Number(ed.load_out || 0)
                : null;

            const matchedTruck = trucks.find(
              (t) => t.plate_number.trim().toLowerCase() === run.truck_plate.trim().toLowerCase()
            );
            const truckColor = matchedTruck?.route_color || getDefaultTruckColor(run.truck_plate);
            const activeRunCount = runs.filter((r) => r.status !== 'cancelled').length;

            return (
              <div
                key={run.id}
                className="bg-white border border-[#dce5ea] rounded-xl overflow-hidden flex flex-col"
              >
                {/* Header */}
                <div className="px-4 py-3 border-b border-[#eef3f6] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="w-3 h-3 rounded-sm border border-slate-300 shrink-0"
                        style={{ background: truckColor }}
                        title={`Route color: ${truckColor}`}
                      />
                      <span className="font-mono font-bold text-sm text-[#12334b]">
                        {run.truck_plate}
                      </span>
                      <span className="text-[#cbd5e1]">·</span>
                      <span className="text-xs font-semibold text-[#0f766e]">
                        {run.route_name || 'Standard Route'}
                      </span>
                      {run.convoy_code && (
                        <>
                          <span className="text-[#cbd5e1]">·</span>
                          <span className="text-xs font-mono font-bold text-[#075fc5]">
                            {run.convoy_code}
                          </span>
                        </>
                      )}
                      <span className="text-[#cbd5e1]">·</span>
                      <span
                        className={`text-xs font-semibold uppercase ${
                          run.status === 'completed'
                            ? 'text-[#0f766e]'
                            : run.status === 'in_progress'
                            ? 'text-[#075fc5]'
                            : 'text-[#64748b]'
                        }`}
                      >
                        {run.status.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="text-xs text-[#5b6e7d] mt-0.5">
                      Driver: <strong className="text-[#0f172a]">{run.driver_name || '—'}</strong>
                      {run.agent_name ? ` · Agent: ${run.agent_name}` : ''}
                      {run.departure_time ? ` · Out ${run.departure_time.slice(11, 16)}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {canManage && stops.length > 1 && (
                      <button
                        type="button"
                        disabled={aiOptimizerLoading}
                        onClick={() => handleOpenAiOptimizer(run.truck_plate)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0f766e] bg-[#f0fdfa] hover:bg-[#ccfbf1] text-xs font-semibold text-[#0f766e] cursor-pointer whitespace-nowrap shadow-xs disabled:opacity-50"
                        title="AI Route Optimizer: suggests fuel-efficient sequence based on traffic data, distance, and payload weight"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-[#0f766e]" />
                        <span>AI Route Optimizer</span>
                      </button>
                    )}
                    {canManage && run.status !== 'cancelled' && activeRunCount >= 2 && (
                      <button
                        type="button"
                        onClick={() => openCombineModal(run.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#075fc5] cursor-pointer whitespace-nowrap"
                        title="Pair into a convoy or merge stops into another truck run"
                      >
                        <Link2 className="w-3.5 h-3.5" /> Pair / Merge
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openTrueRoute(run)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#12334b] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <RouteIcon className="w-3.5 h-3.5" /> True Route
                    </button>
                    {canManage && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditRun(run)}
                          aria-label="Edit run crew, route, or status"
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#475569] cursor-pointer"
                          title="Edit run crew, route, or status"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRun(run)}
                          aria-label="Delete truck run"
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[#efc5c1] hover:bg-[#fff0ef] text-xs font-semibold text-[#dc2626] cursor-pointer"
                          title="Delete run"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Cylinder Load Reconciliation Bar */}
                <div className="px-4 py-2.5 bg-[#f8fafb] border-b border-[#eef3f6] flex flex-wrap items-center gap-3 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-[#0f172a]">
                    <PackageCheck className="w-3.5 h-3.5 text-[#0f766e]" />
                    <span>Cylinders:</span>
                  </div>
                  <label className="flex items-center gap-1 text-[#5b6e7d]">
                    Load Out
                    <input
                      type="number"
                      min={0}
                      disabled={!canManage}
                      value={ed.load_out}
                      onChange={(e) =>
                        setLoadEdits((prev) => ({
                          ...prev,
                          [run.id]: { ...ed, load_out: e.target.value },
                        }))
                      }
                      className="w-14 px-1.5 py-1 rounded border border-[#dce5ea] bg-white font-mono text-xs text-[#0f172a]"
                    />
                  </label>
                  <span className="font-mono tabular-nums text-[#0f766e]">
                    Full Del: <strong>{fullDelivered}</strong>
                  </span>
                  <span className="font-mono tabular-nums text-[#075fc5]">
                    Empties: <strong>{emptiesPickedUp}</strong>
                  </span>
                  <label className="flex items-center gap-1 text-[#5b6e7d]">
                    Ret Full
                    <input
                      type="number"
                      min={0}
                      disabled={!canManage}
                      value={ed.ret_full}
                      placeholder="—"
                      onChange={(e) =>
                        setLoadEdits((prev) => ({
                          ...prev,
                          [run.id]: { ...ed, ret_full: e.target.value },
                        }))
                      }
                      className="w-12 px-1.5 py-1 rounded border border-[#dce5ea] bg-white font-mono text-xs text-[#0f172a]"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[#5b6e7d]">
                    Ret Empty
                    <input
                      type="number"
                      min={0}
                      disabled={!canManage}
                      value={ed.ret_empty}
                      placeholder="—"
                      onChange={(e) =>
                        setLoadEdits((prev) => ({
                          ...prev,
                          [run.id]: { ...ed, ret_empty: e.target.value },
                        }))
                      }
                      className="w-12 px-1.5 py-1 rounded border border-[#dce5ea] bg-white font-mono text-xs text-[#0f172a]"
                    />
                  </label>
                  {variance !== null && (
                    <span
                      className={`font-mono font-bold tabular-nums ${
                        variance === 0 ? 'text-[#0f766e]' : 'text-[#dc2626]'
                      }`}
                    >
                      Diff: {variance > 0 ? `+${variance}` : variance}
                    </span>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => handleSaveLoadout(run)}
                      className="ml-auto px-2.5 py-1 rounded border border-[#dce5ea] bg-white hover:bg-[#f1f5f8] font-semibold text-[11px] cursor-pointer"
                    >
                      Save Load
                    </button>
                  )}
                </div>

                {/* Ordered Stop Sequence */}
                <div className="divide-y divide-[#eef3f6] flex-1">
                  {stops.length === 0 ? (
                    <div className="p-4 text-xs text-[#5b6e7d]">
                      No stops assigned to this truck yet.
                    </div>
                  ) : (
                    stops.map((del, idx) => (
                      <div
                        key={del.id}
                        className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-[#fafcfd]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-5 h-5 rounded-full bg-[#eef3f6] text-[#12334b] font-mono text-[11px] font-bold flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-[#0f172a] truncate">
                              {del.customer_name}
                            </div>
                            <div className="text-[11px] text-[#5b6e7d] font-mono tabular-nums">
                              {del.municipality || 'Isabela'} · Plan {del.planned_quantity ?? 0}
                              {del.actual_quantity != null
                                ? ` · Del ${del.actual_quantity} / Emp ${del.empty_collected ?? 0}`
                                : ''}
                              {del.payment_method ? ` · ${del.payment_method.toUpperCase()}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleCompleteStop(del)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer border ${
                              del.status === 'completed'
                                ? 'bg-[#eaf7ef] border-[#cce7d2] text-[#0f766e]'
                                : 'bg-white border-[#dce5ea] text-[#475569] hover:border-[#0f766e]'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            {del.status === 'completed' ? 'Completed' : 'Mark Done'}
                          </button>
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditStop(del)}
                                aria-label="Edit stop"
                                className="p-1.5 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] text-[#475569] cursor-pointer"
                                title="Edit stop"
                              >
                                <Edit3 className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteStop(del)}
                                aria-label="Delete stop"
                                className="p-1.5 rounded-lg border border-[#efc5c1] hover:bg-[#fff0ef] text-[#dc2626] cursor-pointer"
                                title="Delete stop"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {unassignedDeliveries.length > 0 && (
        <div className="bg-white border border-[#dce5ea] rounded-xl p-4 space-y-2">
          <div className="text-xs font-bold text-[#0f172a] flex items-center gap-1.5">
            <ListOrdered className="w-4 h-4 text-[#d97706]" />
            Unassigned Stops ({unassignedDeliveries.length})
          </div>
          <div className="divide-y divide-[#eef3f6]">
            {unassignedDeliveries.map((d) => (
              <div key={d.id} className="py-2 flex items-center justify-between text-xs">
                <div>
                  <span className="font-semibold text-[#0f172a]">{d.customer_name}</span>
                  <span className="text-[#5b6e7d] ml-2">
                    {d.municipality} · Plan {d.planned_quantity ?? 0}
                  </span>
                </div>
                {canManage && (
                  <div className="flex items-center gap-1.5">
                    <select
                      defaultValue=""
                      onChange={async (e) => {
                        const plate = e.target.value;
                        if (!plate) return;
                        try {
                          await apiFetch(`/api/deliveries/${d.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ truck_plate: plate }),
                          });
                          await loadAll(date);
                          notify(`Assigned "${d.customer_name}" to ${plate}.`);
                        } catch (err: unknown) {
                          notify(err instanceof Error ? err.message : 'Unable to assign truck.');
                        }
                      }}
                      aria-label={`Assign truck to ${d.customer_name}`}
                      className="px-2 py-1 rounded border border-[#dce5ea] text-xs font-mono"
                    >
                      <option value="">Assign truck…</option>
                      {trucks.map((t) => (
                        <option key={t.id} value={t.plate_number}>
                          {t.plate_number}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => openEditStop(d)}
                      aria-label="Edit unassigned stop"
                      className="p-1.5 rounded border border-[#dce5ea] text-[#475569] hover:bg-[#f4f7f9] cursor-pointer"
                      title="Edit stop"
                    >
                      <Edit3 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteStop(d)}
                      aria-label="Delete unassigned stop"
                      className="p-1.5 rounded border border-[#efc5c1] text-[#dc2626] hover:bg-[#fff0ef] cursor-pointer"
                      title="Delete stop"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* AI Route Optimizer Modal */}
      {aiOptimizerResult && (
        <div className="fixed inset-0 z-[1200] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-[#dce5ea] rounded-2xl max-w-3xl w-full shadow-2xl overflow-hidden my-6 animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-[#eef3f6] bg-[#f8fafb] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#0f766e]/10 flex items-center justify-center text-[#0f766e]">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#12334b] flex items-center gap-2">
                    <span>AI Route Optimizer</span>
                    <span className="font-mono text-xs px-2 py-0.5 rounded bg-[#12334b] text-white">
                      {aiOptimizerResult.truck_plate}
                    </span>
                  </h3>
                  <p className="text-xs text-[#5b6e7d]">
                    Fuel-efficient sequence &amp; traffic analysis for {aiOptimizerResult.driver_name || 'Driver'} · {aiOptimizerResult.total_stops} stops
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAiOptimizerResult(null)}
                className="w-8 h-8 rounded-lg hover:bg-[#eef3f6] flex items-center justify-center text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Content Body */}
            <div className="p-5 space-y-4 max-h-[calc(85vh-140px)] overflow-y-auto">
              {/* Metric Highlights Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl border border-[#dce5ea] bg-[#f8fafb]">
                  <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase flex items-center gap-1">
                    <RouteIcon className="w-3.5 h-3.5 text-[#075fc5]" /> Distance
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-base font-bold font-mono text-[#0f172a]">
                      {aiOptimizerResult.optimized_distance_km} km
                    </span>
                    {aiOptimizerResult.distance_saved_km > 0 && (
                      <span className="text-[11px] font-mono font-semibold text-[#0f766e]">
                        (-{aiOptimizerResult.distance_saved_km} km)
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-[#64748b]">
                    Was {aiOptimizerResult.original_distance_km} km ({aiOptimizerResult.percent_distance_saved}% saved)
                  </div>
                </div>

                <div className="p-3 rounded-xl border border-[#dce5ea] bg-[#f8fafb]">
                  <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase flex items-center gap-1">
                    <Fuel className="w-3.5 h-3.5 text-[#b45309]" /> Fuel Saved
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-base font-bold font-mono text-[#b45309]">
                      ~{aiOptimizerResult.fuel_saved_liters} L
                    </span>
                  </div>
                  <div className="text-[10px] text-[#0f766e] font-semibold font-mono">
                    ₱{aiOptimizerResult.est_fuel_cost_savings_php} diesel savings
                  </div>
                </div>

                <div className="p-3 rounded-xl border border-[#dce5ea] bg-[#f8fafb]">
                  <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-[#4f46e5]" /> Time Saved
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-base font-bold font-mono text-[#0f172a]">
                      ~{aiOptimizerResult.time_saved_minutes} mins
                    </span>
                  </div>
                  <div className="text-[10px] text-[#64748b]">
                    Avoids traffic slowdowns
                  </div>
                </div>

                <div className="p-3 rounded-xl border border-[#dce5ea] bg-[#f8fafb]">
                  <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase flex items-center gap-1">
                    <Gauge className="w-3.5 h-3.5 text-[#0f766e]" /> Efficiency Score
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-base font-bold font-mono text-[#0f766e]">
                      {aiOptimizerResult.fuel_efficiency_score} / 100
                    </span>
                  </div>
                  <div className="text-[10px] text-[#0f766e] font-semibold">
                    Optimal weight &amp; route
                  </div>
                </div>
              </div>

              {/* AI Traffic & Rationale Callout */}
              <div className="p-3.5 rounded-xl border border-[#0f766e]/20 bg-[#f0fdfa] text-xs text-[#134e48] space-y-1">
                <div className="font-bold flex items-center gap-1.5 text-[#0f766e]">
                  <Compass className="w-4 h-4 shrink-0" />
                  <span>Traffic &amp; Fuel Optimization Summary</span>
                </div>
                <p className="leading-relaxed">{aiOptimizerResult.traffic_summary}</p>
                <p className="text-[11px] text-[#0f766e]/80 leading-relaxed font-mono">
                  {aiOptimizerResult.ai_route_notes}
                </p>
              </div>

              {/* Suggested Stop Sequence Table */}
              <div>
                <div className="text-xs font-bold text-[#12334b] mb-2 flex items-center justify-between">
                  <span>Suggested Fuel-Efficient Sequence ({aiOptimizerResult.segments.length} stops)</span>
                  <span className="text-[11px] font-normal text-[#5b6e7d]">
                    Origin: Multigas Plant (Alicia)
                  </span>
                </div>

                <div className="border border-[#dce5ea] rounded-xl overflow-hidden">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-[#f8fafb] text-[#5b6e7d] border-b border-[#dce5ea]">
                        <th className="text-center px-3 py-2 w-14 font-semibold">Order</th>
                        <th className="text-left px-3 py-2 font-semibold">Customer &amp; Location</th>
                        <th className="text-right px-3 py-2 font-semibold">Cylinders</th>
                        <th className="text-right px-3 py-2 font-semibold">Distance</th>
                        <th className="text-left px-3 py-2 font-semibold">Traffic &amp; Fuel Rationale</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eef3f6]">
                      {aiOptimizerResult.segments.map((seg) => (
                        <tr key={seg.stop_id} className="hover:bg-[#f8fafb]">
                          <td className="px-3 py-2.5 text-center font-mono">
                            <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[#12334b] text-white font-bold text-xs">
                              {seg.suggested_order}
                            </span>
                            {seg.original_order !== seg.suggested_order && (
                              <div className="text-[10px] text-[#64748b] mt-0.5">
                                was #{seg.original_order}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-[#0f172a]">{seg.customer_name}</div>
                            <div className="text-[11px] text-[#5b6e7d]">{seg.municipality || 'Isabela'}</div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            <span className="font-semibold text-[#12334b]">{seg.planned_quantity || 0}</span>
                            <span className="text-[#64748b] text-[11px]"> cyl</span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            <div>{seg.segment_distance_km} km</div>
                            <div className="text-[10px] text-[#64748b]">~{seg.est_driving_minutes} min</div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-1.5 mb-1">
                              <span
                                className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                                  seg.traffic_level === 'heavy'
                                    ? 'bg-[#fee2e2] text-[#991b1b]'
                                    : seg.traffic_level === 'moderate'
                                    ? 'bg-[#fef3c7] text-[#92400e]'
                                    : 'bg-[#dcfce7] text-[#166534]'
                                }`}
                              >
                                {seg.traffic_level} traffic
                              </span>
                              <span className="text-[11px] text-[#475569]">{seg.traffic_notes}</span>
                            </div>
                            <div className="text-[11px] text-[#0f766e] flex items-center gap-1">
                              <Sparkles className="w-3 h-3 shrink-0" />
                              <span>{seg.fuel_efficiency_tip}</span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="px-5 py-3.5 border-t border-[#eef3f6] bg-[#f8fafb] flex items-center justify-between">
              <button
                type="button"
                onClick={() => setAiOptimizerResult(null)}
                className="px-4 py-2 rounded-xl border border-[#dce5ea] bg-white hover:bg-[#f1f5f8] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Cancel / Keep Current Sequence
              </button>
              <button
                type="button"
                onClick={handleApplyAiOptimization}
                disabled={aiApplying}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-bold cursor-pointer disabled:opacity-50 shadow-sm"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {aiApplying ? 'Applying Sequence…' : 'Apply AI Optimized Sequence'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* True Route Modal */}
      {routeModal && (() => {
        const modalSummary = buildSpeedRouteData(
          routeModal.points,
          routeModal.road.coordinates.length >= 2 ? routeModal.road.coordinates : undefined
        ).paceSummary;
        return (
          <div className="fixed inset-0 z-[1100] bg-slate-900/50 flex items-center justify-center p-4">
            <div className="bg-white border border-[#dce5ea] rounded-2xl max-w-4xl w-full overflow-hidden grid grid-cols-1 lg:grid-cols-[1fr_300px]">
              <div className="relative isolate z-0 h-[440px]">
                <div ref={modalMapHostRef} className="w-full h-full" />
                <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-[850] bg-slate-900/85 backdrop-blur-sm text-white px-2.5 py-1 rounded-lg text-[10px] font-medium flex flex-wrap items-center gap-x-2.5 gap-y-1 shadow max-w-[calc(100%-70px)]">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3.5 h-1.5 rounded-full bg-white ring-1 ring-slate-400" />
                    Inner: Truck Color
                  </span>
                  <span className="text-slate-400">|</span>
                  <span className="text-slate-300">Outline:</span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3.5 h-2 rounded-full border-2 border-[#16a34a] bg-white/90" />
                    Fast 45+
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3.5 h-2 rounded-full border-2 border-[#0284c7] bg-white/90" />
                    Normal 20–44
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3.5 h-2 rounded-full border-2 border-[#f59e0b] bg-white/90" />
                    Slow &lt;20
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#dc2626] ring-1 ring-white" />
                    Stopped
                  </span>
                </div>
              </div>
              <div className="p-4 border-l border-[#eef3f6] flex flex-col justify-between max-h-[440px]">
                <div className="space-y-3 overflow-y-auto">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-mono font-bold text-sm text-[#12334b]">
                        {routeModal.run.truck_plate}
                      </div>
                      <div className="text-xs text-[#5b6e7d]">
                        {routeModal.run.driver_name} · {(routeModal.road.distance_m / 1000).toFixed(1)}{' '}
                        km ({routeModal.road.snapped ? 'Road Snapped' : 'GPS Polyline'})
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-[#475569] mt-1">
                        Avg {modalSummary.avgMovingKmh} km/h · Max {modalSummary.maxKmh} km/h ·{' '}
                        <span className="text-[#dc2626] font-semibold">
                          {modalSummary.stopCount} {modalSummary.stopCount === 1 ? 'stop' : 'stops'}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRouteModal(null)}
                      aria-label="Close True Route modal"
                      className="text-[#5b6e7d] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="space-y-2 pt-2 border-t border-[#eef3f6]">
                    {routeModal.run.events.map((ev) => (
                      <div key={ev.id} className="text-xs">
                        <div className="flex justify-between font-semibold text-[#0f172a]">
                          <span>{escapeHtml(ev.place_name)}</span>
                          <span className="font-mono text-[#5b6e7d]">
                            {ev.event_time.slice(11, 16)}
                          </span>
                        </div>
                        {ev.details && <div className="text-[11px] text-[#5b6e7d]">{ev.details}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
      {/* Modal: Edit Truck Run */}
      {editingRun && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveRunEdit}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-md w-full p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">
                Edit Truck Run · <span className="font-mono">{editingRun.truck_plate}</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingRun(null)}
                aria-label="Close Edit Truck Run modal"
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Truck Plate
                </label>
                <select
                  value={erPlate}
                  onChange={(e) => setErPlate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                >
                  {trucks.map((t) => (
                    <option key={t.id} value={t.plate_number}>
                      {t.plate_number}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Status</label>
                <select
                  value={erStatus}
                  onChange={(e) => setErStatus(e.target.value as TruckRun['status'])}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                >
                  <option value="planned">Planned</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Driver</label>
                <input
                  type="text"
                  value={erDriver}
                  onChange={(e) => setErDriver(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Agent</label>
                <input
                  type="text"
                  value={erAgent}
                  onChange={(e) => setErAgent(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Route</label>
                <input
                  type="text"
                  value={erRoute}
                  onChange={(e) => setErRoute(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Convoy Code
                </label>
                <input
                  type="text"
                  value={erConvoy}
                  onChange={(e) => setErConvoy(e.target.value)}
                  placeholder="Optional (e.g. CONVOY-1)"
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono uppercase"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Notes</label>
              <input
                type="text"
                value={erNotes}
                onChange={(e) => setErNotes(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingRun(null)}
                className="px-3 py-2 rounded-lg border border-[#dce5ea] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
              >
                Save Run
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Combine Runs / Pair Convoy */}
      {combineModalOpen && (() => {
        const activeRuns = runs.filter((r) => r.status !== 'cancelled');
        const srcRun = activeRuns.find((r) => String(r.id) === combineSourceRunId);
        const tgtRun = activeRuns.find((r) => String(r.id) === combineTargetRunId);
        const srcStops = srcRun
          ? deliveries.filter(
              (d) => (d.truck_plate || '').toLowerCase() === srcRun.truck_plate.toLowerCase()
            )
          : [];
        return (
          <div className="fixed inset-0 z-[1000] bg-slate-900/50 flex items-center justify-center p-4">
            <form
              onSubmit={handleCombineRuns}
              className="bg-white border border-[#dce5ea] rounded-2xl max-w-md w-full p-5 space-y-3.5 shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-[#0f172a] flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-[#075fc5]" />
                  Combine Runs / Pair Convoy
                </h3>
                <button
                  type="button"
                  onClick={() => setCombineModalOpen(false)}
                  aria-label="Close Combine Runs modal"
                  className="text-[#5b6e7d] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setCombineMode('convoy')}
                  className={`p-2.5 rounded-xl border text-left cursor-pointer transition ${
                    combineMode === 'convoy'
                      ? 'border-[#075fc5] bg-[#eff6ff] text-[#075fc5]'
                      : 'border-[#dce5ea] bg-white text-[#475569]'
                  }`}
                >
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5" /> Pair as Convoy
                  </div>
                  <div className="text-[11px] opacity-85 mt-0.5">
                    Keep both trucks active with a shared convoy code
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setCombineMode('merge')}
                  className={`p-2.5 rounded-xl border text-left cursor-pointer transition ${
                    combineMode === 'merge'
                      ? 'border-[#0f766e] bg-[#e6f4f1] text-[#0f766e]'
                      : 'border-[#dce5ea] bg-white text-[#475569]'
                  }`}
                >
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    <GitMerge className="w-3.5 h-3.5" /> Merge Into One
                  </div>
                  <div className="text-[11px] opacity-85 mt-0.5">
                    Move all stops &amp; cylinders onto target truck
                  </div>
                </button>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  {combineMode === 'merge' ? 'Source Run (stops will move from)' : 'Truck Run A'}
                </label>
                <select
                  value={combineSourceRunId}
                  onChange={(e) => setCombineSourceRunId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                >
                  {activeRuns.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.truck_plate} · {r.route_name || 'Standard'} ({r.load_out_full} cyl)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  {combineMode === 'merge' ? 'Target Run (receives stops & load)' : 'Truck Run B'}
                </label>
                <select
                  value={combineTargetRunId}
                  onChange={(e) => setCombineTargetRunId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                >
                  {activeRuns.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.truck_plate} · {r.route_name || 'Standard'} ({r.load_out_full} cyl)
                    </option>
                  ))}
                </select>
              </div>

              {combineMode === 'convoy' && (
                <div>
                  <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                    Convoy Code (leave blank to auto-assign)
                  </label>
                  <input
                    type="text"
                    value={combineConvoyCode}
                    onChange={(e) => setCombineConvoyCode(e.target.value)}
                    placeholder="e.g. CONVOY-1"
                    className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono uppercase"
                  />
                </div>
              )}

              {srcRun && tgtRun && srcRun.id !== tgtRun.id && (
                <div className="p-2.5 rounded-lg bg-[#f8fafb] border border-[#dce5ea] text-[11px] text-[#334155]">
                  {combineMode === 'convoy' ? (
                    <>
                      Pairs <strong className="font-mono">{srcRun.truck_plate}</strong> and{' '}
                      <strong className="font-mono">{tgtRun.truck_plate}</strong> under{' '}
                      <strong className="font-mono">
                        {combineConvoyCode.trim().toUpperCase() || 'auto CONVOY code'}
                      </strong>
                      .
                    </>
                  ) : (
                    <>
                      Moves <strong>{srcStops.length}</strong> stop(s) and{' '}
                      <strong>{srcRun.load_out_full}</strong> full cylinders from{' '}
                      <strong className="font-mono">{srcRun.truck_plate}</strong> to{' '}
                      <strong className="font-mono">{tgtRun.truck_plate}</strong>, then closes{' '}
                      <strong className="font-mono">{srcRun.truck_plate}</strong>&apos;s run.
                    </>
                  )}
                </div>
              )}

              {combineSourceRunId && combineSourceRunId === combineTargetRunId && (
                <div className="text-[11px] font-semibold text-[#dc2626]">
                  Choose two different truck runs.
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCombineModalOpen(false)}
                  className="px-3 py-2 rounded-lg border border-[#dce5ea] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    combineBusy ||
                    !combineSourceRunId ||
                    !combineTargetRunId ||
                    combineSourceRunId === combineTargetRunId
                  }
                  className="px-4 py-2 rounded-lg bg-[#075fc5] hover:bg-[#064ea3] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {combineBusy
                    ? 'Applying…'
                    : combineMode === 'convoy'
                    ? 'Pair as Convoy'
                    : 'Merge Runs'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Modal: Edit Delivery Stop */}
      {editingStop && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveStopEdit}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-md w-full p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">Edit Scheduled Stop</h3>
              <button
                type="button"
                onClick={() => setEditingStop(null)}
                aria-label="Close Edit Scheduled Stop modal"
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Customer Name
              </label>
              <input
                type="text"
                required
                value={esCustomerName}
                onChange={(e) => setEsCustomerName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Municipality
                </label>
                <input
                  type="text"
                  value={esMuni}
                  onChange={(e) => setEsMuni(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Assigned Truck
                </label>
                <select
                  value={esPlate}
                  onChange={(e) => setEsPlate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                >
                  <option value="">Unassigned</option>
                  {trucks.map((t) => (
                    <option key={t.id} value={t.plate_number}>
                      {t.plate_number}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Planned Qty
                </label>
                <input
                  type="number"
                  min={0}
                  value={esPlannedQty}
                  onChange={(e) => setEsPlannedQty(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Actual Full
                </label>
                <input
                  type="number"
                  min={0}
                  value={esActualQty}
                  onChange={(e) => setEsActualQty(e.target.value)}
                  placeholder="—"
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Empties In
                </label>
                <input
                  type="number"
                  min={0}
                  value={esEmptyQty}
                  onChange={(e) => setEsEmptyQty(e.target.value)}
                  placeholder="—"
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Payment Method
                </label>
                <select
                  value={esPayMethod}
                  onChange={(e) => setEsPayMethod(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                >
                  <option value="">Unspecified</option>
                  <option value="cash">Cash</option>
                  <option value="gcash">GCash</option>
                  <option value="charge">Charge / Account</option>
                  <option value="partial">Partial</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Status</label>
                <select
                  value={esStatus}
                  onChange={(e) => setEsStatus(e.target.value as DailyDelivery['status'])}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                >
                  <option value="planned">Planned</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                  <option value="pending">Pending</option>
                  <option value="partial">Partial</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Remarks</label>
              <input
                type="text"
                value={esRemarks}
                onChange={(e) => setEsRemarks(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingStop(null)}
                className="px-3 py-2 rounded-lg border border-[#dce5ea] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
              >
                Save Stop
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
                    notify(err instanceof Error ? err.message : 'Action failed.');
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

      <FloatingToast toast={toast} onDismiss={dismiss} />
    </div>
  );
};
