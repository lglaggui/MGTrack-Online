import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Route as RouteIcon,
  Search,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../client/api';
import {
  getDefaultTruckColor,
  TRUCK_ROUTE_COLOR_PALETTE,
} from '../shared/routeSpeedSegments';
import type { DefaultRoute, FleetPersonnel, FleetTruck } from '../shared/types';

interface TrucksCrewPanelProps {
  canManage: boolean;
  isAdmin: boolean;
  trucks: FleetTruck[];
  setTrucks: React.Dispatch<React.SetStateAction<FleetTruck[]>>;
  personnel: FleetPersonnel[];
  routes: DefaultRoute[];
  onReloadFleet: () => Promise<void>;
  onConfirm: (opts: { title: string; message: string; onConfirm: () => Promise<void> }) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const TrucksCrewPanel: React.FC<TrucksCrewPanelProps> = ({
  canManage,
  isAdmin,
  trucks,
  setTrucks,
  personnel,
  routes,
  onReloadFleet,
  onConfirm,
  notify,
}) => {
  const [fleetSearch, setFleetSearch] = useState('');

  // Add Truck
  const [newPlate, setNewPlate] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newTruckType, setNewTruckType] = useState('LPG delivery');
  const [newTruckColor, setNewTruckColor] = useState('#0f766e');

  // Add Crew
  const [newPerson, setNewPerson] = useState('');
  const [newPersonType, setNewPersonType] = useState<'driver' | 'agent' | 'both'>('both');

  // Add Route
  const [newRouteName, setNewRouteName] = useState('');
  const [newRouteMunis, setNewRouteMunis] = useState('');

  // Edit Truck modal
  const [editingTruck, setEditingTruck] = useState<FleetTruck | null>(null);
  const [etLabel, setEtLabel] = useState('');
  const [etType, setEtType] = useState('LPG delivery');
  const [etDriverId, setEtDriverId] = useState('');
  const [etAgentId, setEtAgentId] = useState('');
  const [etRouteId, setEtRouteId] = useState('');
  const [etColor, setEtColor] = useState('#0f766e');

  // Edit Personnel modal
  const [editingPerson, setEditingPerson] = useState<FleetPersonnel | null>(null);
  const [epName, setEpName] = useState('');
  const [epType, setEpType] = useState<'driver' | 'agent' | 'both'>('both');
  const [epPhone, setEpPhone] = useState('');
  const [epStatus, setEpStatus] = useState<'active' | 'inactive'>('active');

  // Edit Route modal
  const [editingRoute, setEditingRoute] = useState<DefaultRoute | null>(null);
  const [erName, setErName] = useState('');
  const [erMunis, setErMunis] = useState('');
  const [erStatus, setErStatus] = useState<'active' | 'inactive'>('active');

  const personnelMap = useMemo(() => new Map(personnel.map((p) => [p.id, p])), [personnel]);
  const routeMap = useMemo(() => new Map(routes.map((r) => [r.id, r])), [routes]);

  const filteredTrucks = useMemo(() => {
    const term = fleetSearch.trim().toLowerCase();
    if (!term) return trucks;
    return trucks.filter((t) => {
      const drv = t.default_driver_id ? personnelMap.get(t.default_driver_id)?.full_name : '';
      const agt = t.default_agent_id ? personnelMap.get(t.default_agent_id)?.full_name : '';
      const rt = t.default_route_id ? routeMap.get(t.default_route_id)?.route_name : '';
      return (
        t.plate_number.toLowerCase().includes(term) ||
        (t.truck_label || '').toLowerCase().includes(term) ||
        (drv || '').toLowerCase().includes(term) ||
        (agt || '').toLowerCase().includes(term) ||
        (rt || '').toLowerCase().includes(term)
      );
    });
  }, [trucks, fleetSearch, personnelMap, routeMap]);

  const filteredPersonnel = useMemo(() => {
    const term = fleetSearch.trim().toLowerCase();
    if (!term) return personnel;
    return personnel.filter(
      (p) =>
        p.full_name.toLowerCase().includes(term) ||
        (p.phone || '').toLowerCase().includes(term) ||
        p.personnel_type.toLowerCase().includes(term)
    );
  }, [personnel, fleetSearch]);

  const openEditTruck = (t: FleetTruck) => {
    setEditingTruck(t);
    setEtLabel(t.truck_label || '');
    setEtType(t.truck_type || 'LPG delivery');
    setEtDriverId(t.default_driver_id != null ? String(t.default_driver_id) : '');
    setEtAgentId(t.default_agent_id != null ? String(t.default_agent_id) : '');
    setEtRouteId(t.default_route_id != null ? String(t.default_route_id) : '');
    setEtColor(t.route_color || getDefaultTruckColor(t.plate_number));
  };

  const handleQuickTruckColor = async (t: FleetTruck, hex: string) => {
    try {
      await apiFetch(`/api/fleet/trucks/${t.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ route_color: hex }),
      });
      setTrucks((prev) =>
        prev.map((item) => (item.id === t.id ? { ...item, route_color: hex } : item))
      );
      notify(`Route color for ${t.plate_number} updated.`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update route color.', 'error');
    }
  };

  const handleSaveTruckEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTruck) return;
    try {
      await apiFetch(`/api/fleet/trucks/${editingTruck.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          truck_label: etLabel || null,
          truck_type: etType,
          default_driver_id: etDriverId ? Number(etDriverId) : null,
          default_agent_id: etAgentId ? Number(etAgentId) : null,
          default_route_id: etRouteId ? Number(etRouteId) : null,
          ...(isAdmin ? { route_color: etColor } : {}),
        }),
      });
      setEditingTruck(null);
      await onReloadFleet();
      notify(`Updated ${editingTruck.plate_number}.`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update truck.', 'error');
    }
  };

  const handleSavePersonEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPerson) return;
    try {
      await apiFetch(`/api/fleet/personnel/${editingPerson.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: epName,
          personnel_type: epType,
          phone: epPhone || null,
          status: epStatus,
        }),
      });
      setEditingPerson(null);
      await onReloadFleet();
      notify('Crew member updated.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update crew member.', 'error');
    }
  };

  const handleSaveRouteEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoute) return;
    try {
      await apiFetch(`/api/fleet/routes/${editingRoute.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          route_name: erName,
          municipalities: erMunis || null,
          status: erStatus,
        }),
      });
      setEditingRoute(null);
      await onReloadFleet();
      notify('Default route updated.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update route.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#dce5ea] rounded-xl px-4 py-2.5 flex items-center gap-2.5">
        <Search className="w-3.5 h-3.5 text-[#64748b]" />
        <input
          type="text"
          value={fleetSearch}
          onChange={(e) => setFleetSearch(e.target.value)}
          placeholder="Filter trucks, plates, drivers, P.I.C. agents, or routes…"
          className="flex-1 text-xs focus:outline-none"
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Trucks Column */}
        <div className="xl:col-span-2 bg-white border border-[#dce5ea] rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#0f172a]">
              Fleet Trucks ({filteredTrucks.length})
            </h3>
            {canManage && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiFetch('/api/fleet/trucks', {
                      method: 'POST',
                      body: JSON.stringify({
                        plate_number: newPlate,
                        truck_label: newLabel || null,
                        truck_type: newTruckType,
                        ...(isAdmin ? { route_color: newTruckColor } : {}),
                      }),
                    });
                    setNewPlate('');
                    setNewLabel('');
                    await onReloadFleet();
                    notify('Truck added to fleet.');
                  } catch (err: unknown) {
                    notify(err instanceof Error ? err.message : 'Failed to add truck.', 'error');
                  }
                }}
                className="flex flex-wrap items-center gap-1.5"
              >
                <input
                  type="text"
                  required
                  value={newPlate}
                  onChange={(e) => setNewPlate(e.target.value)}
                  placeholder="Plate #"
                  className="w-24 px-2 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
                <input
                  type="text"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="Label (e.g. Truck 6)"
                  className="w-32 px-2 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
                />
                <select
                  value={newTruckType}
                  onChange={(e) => setNewTruckType(e.target.value)}
                  className="px-2 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
                >
                  <option value="LPG delivery">LPG</option>
                  <option value="OXY delivery">OXY</option>
                </select>
                {isAdmin && (
                  <label
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-[#dce5ea] bg-white cursor-pointer"
                    title="Assign truck route color"
                  >
                    <input
                      type="color"
                      value={newTruckColor}
                      onChange={(e) => setNewTruckColor(e.target.value)}
                      aria-label="New truck route color"
                      className="w-5 h-5 p-0 border-0 bg-transparent cursor-pointer"
                    />
                  </label>
                )}
                <button
                  type="submit"
                  className="px-2.5 py-1.5 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  + Add Truck
                </button>
              </form>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#f8fafb] text-[#5b6e7d] border-b border-[#dce5ea]">
                  <th className="text-left px-3 py-2 font-semibold">Plate / Unit</th>
                  <th className="text-left px-3 py-2 font-semibold">Map Color</th>
                  <th className="text-left px-3 py-2 font-semibold">Phone Battery</th>
                  <th className="text-left px-3 py-2 font-semibold">Type</th>
                  <th className="text-left px-3 py-2 font-semibold">Default Crew</th>
                  <th className="text-left px-3 py-2 font-semibold">Default Route</th>
                  {canManage && <th className="text-right px-3 py-2 font-semibold">Edit</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f6]">
                {filteredTrucks.length === 0 ? (
                  <tr>
                    <td colSpan={canManage ? 7 : 6} className="px-3 py-8 text-center text-[#5b6e7d]">
                      No trucks match your filter.
                    </td>
                  </tr>
                ) : (
                  filteredTrucks.map((t) => {
                    const defDriver = t.default_driver_id
                      ? personnelMap.get(t.default_driver_id)
                      : null;
                    const defAgent = t.default_agent_id
                      ? personnelMap.get(t.default_agent_id)
                      : null;
                    const defRoute = t.default_route_id
                      ? routeMap.get(t.default_route_id)
                      : null;
                    const truckColor = t.route_color || getDefaultTruckColor(t.plate_number);
                    const pct = t.latest_battery_pct;
                    const isCharging = Boolean(t.latest_battery_charging);
                    const isLowBatt = pct != null && pct < 20 && !isCharging;
                    return (
                      <tr
                        key={t.id}
                        className={isLowBatt ? 'bg-[#fff5f5] hover:bg-[#fee2e2]/50' : 'hover:bg-[#f8fafb]'}
                      >
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className="w-3 h-3 rounded-sm border border-slate-300 shrink-0"
                              style={{ background: truckColor }}
                            />
                            <span className="font-mono font-bold text-[#12334b]">
                              {t.plate_number}
                            </span>
                            {isLowBatt && (
                              <span
                                className="inline-flex items-center gap-1 text-[#b91c1c] font-mono text-[10px] font-bold"
                                title="Device battery below 20%"
                              >
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                LOW
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#5b6e7d] pl-5">{t.truck_label || '—'}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          {isAdmin ? (
                            <label
                              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-[#dce5ea] bg-white hover:bg-[#f4f7f9] cursor-pointer"
                              title={`Change route color for ${t.plate_number}`}
                            >
                              <input
                                type="color"
                                value={truckColor}
                                onChange={(e) => handleQuickTruckColor(t, e.target.value)}
                                aria-label={`Route color for ${t.plate_number}`}
                                className="w-4 h-4 p-0 border-0 bg-transparent cursor-pointer"
                              />
                              <span className="font-mono text-[11px] text-[#334155] uppercase tabular-nums">
                                {truckColor}
                              </span>
                            </label>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#475569] uppercase tabular-nums">
                              <span
                                className="w-3.5 h-3.5 rounded border border-slate-300 shrink-0"
                                style={{ background: truckColor }}
                              />
                              {truckColor}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs tabular-nums">
                          {pct == null ? (
                            <span className="text-[#94a3b8] text-[11px] font-sans">No signal</span>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1 font-semibold ${
                                pct >= 50
                                  ? 'text-[#0f766e]'
                                  : pct >= 20
                                  ? 'text-[#d97706]'
                                  : 'text-[#dc2626]'
                              }`}
                            >
                              {pct}%
                              {isCharging && <Zap className="w-3 h-3 text-[#0f766e]" />}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-[#475569]">{t.truck_type}</td>
                        <td className="px-3 py-2.5 text-[#0f172a]">
                          {defAgent || defDriver ? (
                            <div className="space-y-0.5">
                              {defAgent && (
                                <div className="font-semibold">P.I.C: {defAgent.full_name}</div>
                              )}
                              {defDriver && (
                                <div className="text-[11px] text-[#5b6e7d]">
                                  Driver: {defDriver.full_name}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[#94a3b8]">Unassigned</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-[#475569]">
                          {defRoute ? defRoute.route_name : <span className="text-[#94a3b8]">Any</span>}
                        </td>
                        {canManage && (
                          <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => openEditTruck(t)}
                              className="text-xs font-semibold text-[#075fc5] cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onConfirm({
                                  title: 'Delete Fleet Truck',
                                  message: `Remove truck "${t.plate_number}" from fleet registry?`,
                                  onConfirm: async () => {
                                    await apiFetch(`/api/fleet/trucks/${t.id}`, { method: 'DELETE' });
                                    await onReloadFleet();
                                    notify(`Deleted truck "${t.plate_number}".`);
                                  },
                                })
                              }
                              className="inline-flex items-center text-xs font-semibold text-[#dc2626] cursor-pointer"
                              title="Delete truck"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Drivers, P.I.C. & Default Routes Stack */}
        <div className="space-y-4">
          <div className="bg-white border border-[#dce5ea] rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-[#0f172a]">
              Drivers &amp; P.I.C. ({filteredPersonnel.length})
            </h3>
            {canManage && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiFetch('/api/fleet/personnel', {
                      method: 'POST',
                      body: JSON.stringify({
                        full_name: newPerson,
                        personnel_type: newPersonType,
                      }),
                    });
                    setNewPerson('');
                    await onReloadFleet();
                    notify('Crew member added.');
                  } catch (err: unknown) {
                    notify(err instanceof Error ? err.message : 'Unable to add crew.', 'error');
                  }
                }}
                className="grid grid-cols-[1fr_76px_auto] gap-1.5"
              >
                <input
                  type="text"
                  required
                  value={newPerson}
                  onChange={(e) => setNewPerson(e.target.value)}
                  placeholder="Full name"
                  className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
                />
                <select
                  value={newPersonType}
                  onChange={(e) => setNewPersonType(e.target.value as 'driver' | 'agent' | 'both')}
                  className="px-1.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
                >
                  <option value="both">Both</option>
                  <option value="driver">Driver</option>
                  <option value="agent">Agent</option>
                </select>
                <button
                  type="submit"
                  className="px-2.5 py-1.5 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
                >
                  Add
                </button>
              </form>
            )}
            <div className="divide-y divide-[#eef3f6] max-h-72 overflow-y-auto">
              {filteredPersonnel.map((p) => (
                <div key={p.id} className="py-2 text-xs flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#0f172a] truncate">
                      {p.full_name}
                      {p.status !== 'active' && (
                        <span className="ml-1.5 text-[10px] font-mono uppercase text-[#dc2626]">
                          {p.status}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#5b6e7d] font-mono">
                      {p.personnel_type.toUpperCase()}
                      {p.phone ? ` · ${p.phone}` : ''}
                    </div>
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPerson(p);
                          setEpName(p.full_name);
                          setEpType(p.personnel_type);
                          setEpPhone(p.phone || '');
                          setEpStatus(p.status === 'inactive' ? 'inactive' : 'active');
                        }}
                        className="text-[11px] font-semibold text-[#075fc5] cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onConfirm({
                            title: 'Delete Crew Member',
                            message: `Remove "${p.full_name}" from drivers & P.I.C. list?`,
                            onConfirm: async () => {
                              await apiFetch(`/api/fleet/personnel/${p.id}`, { method: 'DELETE' });
                              await onReloadFleet();
                              notify(`Deleted crew member "${p.full_name}".`);
                            },
                          })
                        }
                        className="text-[#dc2626] cursor-pointer inline-flex items-center"
                        title="Delete crew member"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-[#dce5ea] rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-[#0f172a] flex items-center gap-1.5">
              <RouteIcon className="w-4 h-4 text-[#0f766e]" />
              Default Routes ({routes.length})
            </h3>
            {canManage && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiFetch('/api/fleet/routes', {
                      method: 'POST',
                      body: JSON.stringify({
                        route_name: newRouteName,
                        municipalities: newRouteMunis || null,
                      }),
                    });
                    setNewRouteName('');
                    setNewRouteMunis('');
                    await onReloadFleet();
                    notify('Default route added.');
                  } catch (err: unknown) {
                    notify(err instanceof Error ? err.message : 'Unable to add route.', 'error');
                  }
                }}
                className="space-y-1.5"
              >
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    required
                    value={newRouteName}
                    onChange={(e) => setNewRouteName(e.target.value)}
                    placeholder="Route name"
                    className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1.5 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                <input
                  type="text"
                  value={newRouteMunis}
                  onChange={(e) => setNewRouteMunis(e.target.value)}
                  placeholder="Municipalities (comma-separated)"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
                />
              </form>
            )}
            <div className="divide-y divide-[#eef3f6] max-h-72 overflow-y-auto">
              {routes.map((r) => (
                <div key={r.id} className="py-2 text-xs flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#12334b]">
                      {r.route_name}
                      {r.status !== 'active' && (
                        <span className="ml-1.5 text-[10px] font-mono uppercase text-[#dc2626]">
                          {r.status}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#5b6e7d]">
                      {r.municipalities || r.route_description || '—'}
                    </div>
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRoute(r);
                          setErName(r.route_name);
                          setErMunis(r.municipalities || '');
                          setErStatus(r.status === 'inactive' ? 'inactive' : 'active');
                        }}
                        className="text-[11px] font-semibold text-[#075fc5] cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onConfirm({
                            title: 'Delete Default Route',
                            message: `Remove default route "${r.route_name}"?`,
                            onConfirm: async () => {
                              await apiFetch(`/api/fleet/routes/${r.id}`, { method: 'DELETE' });
                              await onReloadFleet();
                              notify(`Deleted route "${r.route_name}".`);
                            },
                          })
                        }
                        className="text-[#dc2626] cursor-pointer inline-flex items-center"
                        title="Delete route"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Modal: Edit Truck */}
      {editingTruck && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveTruckEdit}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-md w-full p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">
                Edit Truck · <span className="font-mono">{editingTruck.plate_number}</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingTruck(null)}
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Unit Label
                </label>
                <input
                  type="text"
                  value={etLabel}
                  onChange={(e) => setEtLabel(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Type</label>
                <select
                  value={etType}
                  onChange={(e) => setEtType(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
                >
                  <option value="LPG delivery">LPG delivery</option>
                  <option value="OXY delivery">OXY delivery</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Default P.I.C. / Agent
              </label>
              <select
                value={etAgentId}
                onChange={(e) => setEtAgentId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              >
                <option value="">Unassigned</option>
                {personnel.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Default Driver
              </label>
              <select
                value={etDriverId}
                onChange={(e) => setEtDriverId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              >
                <option value="">Unassigned</option>
                {personnel.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Default Route
              </label>
              <select
                value={etRouteId}
                onChange={(e) => setEtRouteId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              >
                <option value="">Any / Variable</option>
                {routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.route_name}
                  </option>
                ))}
              </select>
            </div>
            {isAdmin && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[11px] font-semibold text-[#5b6e7d]">
                    Assigned Route Color
                  </label>
                  <span className="font-mono text-[11px] text-[#475569] uppercase tabular-nums">
                    {etColor}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {TRUCK_ROUTE_COLOR_PALETTE.map((preset) => {
                    const active = etColor.toLowerCase() === preset.hex.toLowerCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        onClick={() => setEtColor(preset.hex)}
                        title={`${preset.name} (${preset.hex})`}
                        aria-label={`Select ${preset.name} (${preset.hex})`}
                        className={`w-6 h-6 rounded-md cursor-pointer transition flex items-center justify-center ${
                          active
                            ? 'ring-2 ring-offset-1 ring-[#0f172a]'
                            : 'border border-slate-300 hover:scale-105'
                        }`}
                        style={{ background: preset.hex }}
                      >
                        {active && <Check className="w-3.5 h-3.5 text-white" />}
                      </button>
                    );
                  })}
                  <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-[#dce5ea] text-[11px] text-[#475569] cursor-pointer">
                    <input
                      type="color"
                      value={etColor}
                      onChange={(e) => setEtColor(e.target.value)}
                      aria-label="Custom truck route color"
                      className="w-4 h-4 p-0 border-0 bg-transparent cursor-pointer"
                    />
                    Custom
                  </label>
                </div>
              </div>
            )}
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
            >
              Save Truck Defaults
            </button>
          </form>
        </div>
      )}

      {/* Modal: Edit Personnel */}
      {editingPerson && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSavePersonEdit}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-sm w-full p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">Edit Crew Member</h3>
              <button
                type="button"
                onClick={() => setEditingPerson(null)}
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              required
              value={epName}
              onChange={(e) => setEpName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
            />
            <select
              value={epType}
              onChange={(e) => setEpType(e.target.value as 'driver' | 'agent' | 'both')}
              className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
            >
              <option value="both">Driver &amp; Agent (Both)</option>
              <option value="driver">Driver</option>
              <option value="agent">P.I.C. / Agent</option>
            </select>
            <input
              type="text"
              value={epPhone}
              onChange={(e) => setEpPhone(e.target.value)}
              placeholder="Phone number"
              className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
            />
            <select
              value={epStatus}
              onChange={(e) => setEpStatus(e.target.value as 'active' | 'inactive')}
              className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
            >
              Save Crew Member
            </button>
          </form>
        </div>
      )}

      {/* Modal: Edit Route */}
      {editingRoute && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveRouteEdit}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-sm w-full p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">Edit Default Route</h3>
              <button
                type="button"
                onClick={() => setEditingRoute(null)}
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              required
              value={erName}
              onChange={(e) => setErName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
            />
            <input
              type="text"
              value={erMunis}
              onChange={(e) => setErMunis(e.target.value)}
              placeholder="Municipalities covered"
              className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
            />
            <select
              value={erStatus}
              onChange={(e) => setErStatus(e.target.value as 'active' | 'inactive')}
              className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
            >
              Save Route
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
