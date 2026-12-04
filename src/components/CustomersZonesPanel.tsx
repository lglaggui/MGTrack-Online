import React, { useMemo, useState } from 'react';
import { Edit3, MapPin, Plus, Radar, Search, Trash2, X } from 'lucide-react';
import { apiFetch } from '../client/api';
import type {
  Customer,
  CustomerSuggestion,
  Geofence,
  GeofenceZoneType,
} from '../shared/types';

function daysSince(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const ms = Date.parse(dateStr.slice(0, 10));
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((Date.now() - ms) / 86_400_000));
}

interface CustomersZonesPanelProps {
  canManage: boolean;
  customers: Customer[];
  totalCustomers: number;
  municipalities: string[];
  page: number;
  setPage: React.Dispatch<React.SetStateAction<number>>;
  q: string;
  setQ: (val: string) => void;
  muni: string;
  setMuni: (val: string) => void;
  geoFilter: 'all' | 'yes' | 'no';
  setGeoFilter: (val: 'all' | 'yes' | 'no') => void;
  suggestions: CustomerSuggestion[];
  geofences: Geofence[];
  onReloadCustomers: (p?: number) => Promise<void>;
  onReloadGeofences: () => Promise<void>;
  onReloadSuggestions: () => Promise<void>;
  onJumpToGeofenceOnMap: (geofenceId: number) => void;
  onConfirm: (opts: { title: string; message: string; onConfirm: () => Promise<void> }) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const CustomersZonesPanel: React.FC<CustomersZonesPanelProps> = ({
  canManage,
  customers,
  totalCustomers,
  municipalities,
  page,
  setPage,
  q,
  setQ,
  muni,
  setMuni,
  geoFilter,
  setGeoFilter,
  suggestions,
  geofences,
  onReloadCustomers,
  onReloadGeofences,
  onReloadSuggestions,
  onJumpToGeofenceOnMap,
  onConfirm,
  notify,
}) => {
  const [viewMode, setViewMode] = useState<'customers' | 'zones'>('customers');

  // Add Customer form
  const [showAddCust, setShowAddCust] = useState(false);
  const [cName, setCName] = useState('');
  const [cMuni, setCMuni] = useState('Alicia');
  const [cPhone, setCPhone] = useState('');
  const [cLat, setCLat] = useState('');
  const [cLon, setCLon] = useState('');

  // Edit Customer modal
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [ecName, setEcName] = useState('');
  const [ecMuni, setEcMuni] = useState('');
  const [ecAddress, setEcAddress] = useState('');
  const [ecPhone, setEcPhone] = useState('');
  const [ecStatus, setEcStatus] = useState<'active' | 'inactive'>('active');
  const [ecLat, setEcLat] = useState('');
  const [ecLon, setEcLon] = useState('');
  const [ecRadius, setEcRadius] = useState('150');

  // Edit Suggestion modal
  const [editingSug, setEditingSug] = useState<CustomerSuggestion | null>(null);
  const [esName, setEsName] = useState('');
  const [esNotes, setEsNotes] = useState('');
  const [esLat, setEsLat] = useState('');
  const [esLon, setEsLon] = useState('');

  // Zones state
  const [gfQ, setGfQ] = useState('');
  const [gfZone, setGfZone] = useState('');
  const [gfPage, setGfPage] = useState(1);
  const [showAddGf, setShowAddGf] = useState(false);
  const [ngName, setNgName] = useState('');
  const [ngAddress, setNgAddress] = useState('');
  const [ngPhone, setNgPhone] = useState('');
  const [ngZone, setNgZone] = useState<GeofenceZoneType>('customer');
  const [ngLat, setNgLat] = useState('');
  const [ngLon, setNgLon] = useState('');
  const [ngRadius, setNgRadius] = useState('150');

  const [editingGf, setEditingGf] = useState<Geofence | null>(null);
  const [egName, setEgName] = useState('');
  const [egAddress, setEgAddress] = useState('');
  const [egPhone, setEgPhone] = useState('');
  const [egZone, setEgZone] = useState<GeofenceZoneType>('customer');
  const [egLat, setEgLat] = useState('');
  const [egLon, setEgLon] = useState('');
  const [egRadius, setEgRadius] = useState('150');
  const [egActive, setEgActive] = useState(true);

  const filteredGeofences = useMemo(() => {
    const term = gfQ.trim().toLowerCase();
    return geofences.filter((g) => {
      if (gfZone && g.zone_type !== gfZone) return false;
      if (!term) return true;
      return (
        g.name.toLowerCase().includes(term) ||
        (g.customer_name || '').toLowerCase().includes(term) ||
        (g.address || '').toLowerCase().includes(term) ||
        String(g.id) === term
      );
    });
  }, [geofences, gfQ, gfZone]);

  const pagedGeofences = useMemo(() => {
    const start = (gfPage - 1) * 40;
    return filteredGeofences.slice(start, start + 40);
  }, [filteredGeofences, gfPage]);

  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/customers', {
        method: 'POST',
        body: JSON.stringify({
          customer_name: cName,
          municipality: cMuni,
          contact_number: cPhone || null,
          latitude: cLat ? Number(cLat) : null,
          longitude: cLon ? Number(cLon) : null,
          radius_m: 150,
        }),
      });
      setCName('');
      setCPhone('');
      setCLat('');
      setCLon('');
      setShowAddCust(false);
      await Promise.all([onReloadCustomers(1), onReloadGeofences()]);
      notify('Customer added to directory.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to add customer.', 'error');
    }
  };

  const openEditCustomer = (c: Customer) => {
    setEditingCustomer(c);
    setEcName(c.customer_name);
    setEcMuni(c.municipality);
    setEcAddress(c.address || '');
    setEcPhone(c.contact_number || '');
    setEcStatus(c.status === 'inactive' ? 'inactive' : 'active');
    setEcLat(c.latitude != null ? String(c.latitude) : '');
    setEcLon(c.longitude != null ? String(c.longitude) : '');
    setEcRadius(String(c.radius_m || 150));
  };

  const handleSaveCustomerEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer) return;
    try {
      await apiFetch(`/api/customers/${editingCustomer.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          customer_name: ecName,
          municipality: ecMuni,
          address: ecAddress || null,
          contact_number: ecPhone || null,
          status: ecStatus,
          latitude: ecLat ? Number(ecLat) : null,
          longitude: ecLon ? Number(ecLon) : null,
          radius_m: ecRadius ? Number(ecRadius) : 150,
        }),
      });
      setEditingCustomer(null);
      await Promise.all([onReloadCustomers(page), onReloadGeofences()]);
      notify('Customer record updated.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update customer.', 'error');
    }
  };

  const handleToggleCustomerStatus = async (c: Customer) => {
    const nextStatus = c.status === 'active' ? 'inactive' : 'active';
    try {
      await apiFetch(`/api/customers/${c.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await onReloadCustomers(page);
      notify(nextStatus === 'active' ? `Activated "${c.customer_name}".` : `Disabled "${c.customer_name}".`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update customer status.', 'error');
    }
  };

  const handleReviewSuggestion = async (sug: CustomerSuggestion, approve: boolean) => {
    try {
      await apiFetch(`/api/customer-suggestions/${sug.id}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision: approve ? 'approve' : 'reject',
          name: sug.possible_name,
          radius_m: 150,
        }),
      });
      await Promise.all([onReloadSuggestions(), onReloadCustomers(1), onReloadGeofences()]);
      notify(approve ? `Approved "${sug.possible_name}"` : 'Suggestion dismissed.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Review failed.', 'error');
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
      await onReloadSuggestions();
      notify('Driver pin suggestion updated.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update suggestion.', 'error');
    }
  };

  const handleAddGeofence = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/geofences', {
        method: 'POST',
        body: JSON.stringify({
          name: ngName,
          customer_name: ngName,
          address: ngAddress || null,
          contact_number: ngPhone || null,
          zone_type: ngZone,
          latitude: Number(ngLat),
          longitude: Number(ngLon),
          radius_m: Number(ngRadius || 150),
        }),
      });
      setNgName('');
      setNgAddress('');
      setNgPhone('');
      setNgLat('');
      setNgLon('');
      setShowAddGf(false);
      await Promise.all([onReloadGeofences(), onReloadCustomers(page)]);
      notify('Map zone created.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to create map zone.', 'error');
    }
  };

  const openEditGeofence = (g: Geofence) => {
    setEditingGf(g);
    setEgName(g.name);
    setEgAddress(g.address || '');
    setEgPhone(g.contact_number || '');
    setEgZone(g.zone_type);
    setEgLat(String(g.latitude));
    setEgLon(String(g.longitude));
    setEgRadius(String(g.radius_m));
    setEgActive(g.is_active === 1);
  };

  const handleSaveGfEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGf) return;
    try {
      await apiFetch(`/api/geofences/${editingGf.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: egName,
          customer_name: egName,
          address: egAddress || null,
          contact_number: egPhone || null,
          zone_type: egZone,
          latitude: Number(egLat),
          longitude: Number(egLon),
          radius_m: Number(egRadius || 150),
          is_active: egActive ? 1 : 0,
        }),
      });
      setEditingGf(null);
      await Promise.all([onReloadGeofences(), onReloadCustomers(page)]);
      notify('Map zone updated.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update map zone.', 'error');
    }
  };

  const handleToggleGfActive = async (g: Geofence) => {
    try {
      const next = g.is_active === 1 ? 0 : 1;
      await apiFetch(`/api/geofences/${g.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: g.name,
          customer_name: g.customer_name,
          address: g.address,
          contact_number: g.contact_number,
          zone_type: g.zone_type,
          latitude: g.latitude,
          longitude: g.longitude,
          radius_m: g.radius_m,
          is_active: next,
        }),
      });
      await onReloadGeofences();
      notify(next === 1 ? `Activated zone "${g.name}".` : `Disabled zone "${g.name}".`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update zone.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar: Switch between Customer Stores & Map Zones */}
      <div className="bg-white border border-[#dce5ea] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-[#f1f5f8] rounded-lg">
          <button
            type="button"
            onClick={() => setViewMode('customers')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
              viewMode === 'customers'
                ? 'bg-white text-[#12334b] shadow-sm'
                : 'text-[#5b6e7d] hover:text-[#0f172a]'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" /> Customers ({totalCustomers})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('zones')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
              viewMode === 'zones'
                ? 'bg-white text-[#12334b] shadow-sm'
                : 'text-[#5b6e7d] hover:text-[#0f172a]'
            }`}
          >
            <Radar className="w-3.5 h-3.5" /> Map Zones ({geofences.length})
          </button>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() =>
              viewMode === 'customers' ? setShowAddCust((v) => !v) : setShowAddGf((v) => !v)
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            {viewMode === 'customers' ? 'Add Customer' : 'Add Map Zone'}
          </button>
        )}
      </div>

      {/* Pending Driver Pin Suggestions */}
      {suggestions.length > 0 && canManage && (
        <div className="bg-[#fffbeb] border border-[#fde68a] rounded-xl p-4 space-y-2">
          <div className="text-xs font-bold text-[#92400e]">
            Driver Store Pin Suggestions ({suggestions.length})
          </div>
          {suggestions.map((s) => (
            <div
              key={s.id}
              className="bg-white border border-[#fde68a] rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div>
                <span className="font-bold text-[#0f172a]">{s.possible_name}</span>
                {s.notes && <span className="text-[#475569] ml-2">({s.notes})</span>}
                <span className="text-[#5b6e7d] ml-2">
                  By {s.submitted_by} ·{' '}
                  <span className="font-mono tabular-nums">
                    {s.latitude.toFixed(5)}, {s.longitude.toFixed(5)}
                  </span>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleReviewSuggestion(s, true)}
                  className="px-2.5 py-1 rounded bg-[#0f766e] text-white font-semibold cursor-pointer"
                >
                  Approve &amp; Pin
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingSug(s);
                    setEsName(s.possible_name || '');
                    setEsNotes(s.notes || '');
                    setEsLat(String(s.latitude));
                    setEsLon(String(s.longitude));
                  }}
                  className="px-2 py-1 rounded border border-[#dce5ea] text-[#475569] font-semibold cursor-pointer inline-flex items-center gap-1"
                >
                  <Edit3 className="w-3 h-3" /> Edit
                </button>
                <button
                  type="button"
                  onClick={() => handleReviewSuggestion(s, false)}
                  className="px-2.5 py-1 rounded border border-[#dce5ea] text-[#5b6e7d] font-semibold cursor-pointer"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onConfirm({
                      title: 'Delete Driver Pin Suggestion',
                      message: `Remove "${s.possible_name || 'Driver Pin'}" permanently?`,
                      onConfirm: async () => {
                        await apiFetch(`/api/customer-suggestions/${s.id}`, { method: 'DELETE' });
                        await onReloadSuggestions();
                        notify('Deleted driver pin suggestion.');
                      },
                    })
                  }
                  className="px-2 py-1 rounded border border-[#efc5c1] text-[#dc2626] font-semibold cursor-pointer inline-flex items-center"
                  title="Delete suggestion"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* CUSTOMERS VIEW */}
      {viewMode === 'customers' && (
        <div className="space-y-4">
          {showAddCust && canManage && (
            <form
              onSubmit={handleAddCustomer}
              className="bg-white border border-[#dce5ea] rounded-xl p-4 grid grid-cols-1 md:grid-cols-6 gap-2.5 items-end"
            >
              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Customer / Store Name
                </label>
                <input
                  type="text"
                  required
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Municipality
                </label>
                <input
                  type="text"
                  required
                  value={cMuni}
                  onChange={(e) => setCMuni(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Contact #
                </label>
                <input
                  type="text"
                  value={cPhone}
                  onChange={(e) => setCPhone(e.target.value)}
                  placeholder="+63…"
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Lat / Lon (optional)
                </label>
                <div className="grid grid-cols-2 gap-1">
                  <input
                    type="text"
                    value={cLat}
                    onChange={(e) => setCLat(e.target.value)}
                    placeholder="16.78"
                    className="px-2 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={cLon}
                    onChange={(e) => setCLon(e.target.value)}
                    placeholder="121.69"
                    className="px-2 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="h-9 px-3 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
              >
                Save Customer
              </button>
            </form>
          )}

          <div className="bg-white border border-[#dce5ea] rounded-xl overflow-hidden">
            <div className="p-3 border-b border-[#eef3f6] flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search customers, municipalities, barangays…"
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <select
                value={muni}
                onChange={(e) => {
                  setMuni(e.target.value);
                  setPage(1);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
              >
                <option value="">All Municipalities ({municipalities.length})</option>
                {municipalities.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                value={geoFilter}
                onChange={(e) => {
                  setGeoFilter(e.target.value as 'all' | 'yes' | 'no');
                  setPage(1);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
              >
                <option value="all">All Customers</option>
                <option value="yes">With Map Pin</option>
                <option value="no">Needs Map Pin</option>
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#f8fafb] text-[#5b6e7d] border-b border-[#dce5ea]">
                    <th className="text-left px-4 py-2.5 font-semibold">Customer</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Municipality / Address</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Last Delivery</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Map Pin</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f6]">
                  {customers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-[#5b6e7d]">
                        No customers match your filter.
                      </td>
                    </tr>
                  ) : (
                    customers.map((c) => {
                      const days = daysSince(c.last_delivered_at);
                      return (
                        <tr key={c.id} className="hover:bg-[#f8fafb]">
                          <td className="px-4 py-2.5 font-semibold text-[#0f172a]">
                            <div className="flex items-center gap-2">
                              <span>{c.customer_name}</span>
                              {c.status !== 'active' && (
                                <span className="text-[10px] font-mono uppercase text-[#dc2626]">
                                  {c.status}
                                </span>
                              )}
                            </div>
                            {c.contact_number && (
                              <div className="text-[11px] font-normal text-[#5b6e7d] font-mono">
                                {c.contact_number}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-[#475569]">
                            {c.municipality}
                            {c.barangay ? `, ${c.barangay}` : ''}
                            {c.address ? ` · ${c.address}` : ''}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums">
                            {days === null ? (
                              <span className="text-[#94a3b8]">No log</span>
                            ) : days === 0 ? (
                              <span className="text-[#0f766e] font-semibold">Today</span>
                            ) : days >= 7 ? (
                              <span className="text-[#dc2626] font-semibold">{days}d ago (Overdue)</span>
                            ) : (
                              <span className="text-[#475569]">{days}d ago</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums">
                            {c.geofence_id ? (
                              <span className="text-[#0f766e]">Pinned ({c.radius_m || 150}m)</span>
                            ) : (
                              <span className="text-[#94a3b8]">Directory only</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2.5">
                            {canManage && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleCustomerStatus(c)}
                                  className={`text-xs font-semibold cursor-pointer ${
                                    c.status === 'active' ? 'text-[#5b6e7d]' : 'text-[#0f766e]'
                                  }`}
                                >
                                  {c.status === 'active' ? 'Disable' : 'Approve'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditCustomer(c)}
                                  className="text-xs font-semibold text-[#475569] hover:text-[#0f172a] cursor-pointer"
                                >
                                  {c.geofence_id ? 'Edit' : 'Pin Zone'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onConfirm({
                                      title: 'Delete Customer',
                                      message: `Remove "${c.customer_name}" (${c.municipality}) from the Customer Directory?`,
                                      onConfirm: async () => {
                                        await apiFetch(`/api/customers/${c.id}`, { method: 'DELETE' });
                                        await onReloadCustomers(page);
                                        notify(`Deleted customer "${c.customer_name}".`);
                                      },
                                    })
                                  }
                                  className="inline-flex items-center text-xs font-semibold text-[#dc2626] cursor-pointer"
                                  title="Delete customer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            )}
                            {c.geofence_id ? (
                              <button
                                type="button"
                                onClick={() => onJumpToGeofenceOnMap(c.geofence_id as number)}
                                className="text-xs font-semibold text-[#075fc5] cursor-pointer"
                              >
                                Focus Map →
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-4 py-2.5 border-t border-[#eef3f6] flex items-center justify-between text-xs text-[#5b6e7d]">
              <span className="font-mono tabular-nums">
                Page {page} · {totalCustomers} records
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded border border-[#dce5ea] disabled:opacity-40 cursor-pointer"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={page * 40 >= totalCustomers}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-2.5 py-1 rounded border border-[#dce5ea] disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MAP ZONES VIEW */}
      {viewMode === 'zones' && (
        <div className="space-y-4">
          {showAddGf && canManage && (
            <form
              onSubmit={handleAddGeofence}
              className="bg-white border border-[#dce5ea] rounded-xl p-4 grid grid-cols-1 md:grid-cols-7 gap-2.5 items-end"
            >
              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Zone / Store Name
                </label>
                <input
                  type="text"
                  required
                  value={ngName}
                  onChange={(e) => setNgName(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Zone Type
                </label>
                <select
                  value={ngZone}
                  onChange={(e) => setNgZone(e.target.value as GeofenceZoneType)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                >
                  <option value="customer">Customer</option>
                  <option value="plant">Plant</option>
                  <option value="warehouse">Warehouse</option>
                  <option value="restricted">Restricted</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Address
                </label>
                <input
                  type="text"
                  value={ngAddress}
                  onChange={(e) => setNgAddress(e.target.value)}
                  placeholder="Alicia, Isabela"
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Latitude
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  value={ngLat}
                  onChange={(e) => setNgLat(e.target.value)}
                  placeholder="16.8428"
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Longitude / Radius (m)
                </label>
                <div className="grid grid-cols-2 gap-1">
                  <input
                    type="number"
                    step="any"
                    required
                    value={ngLon}
                    onChange={(e) => setNgLon(e.target.value)}
                    placeholder="121.74"
                    className="px-2 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                  />
                  <input
                    type="number"
                    min={10}
                    max={5000}
                    value={ngRadius}
                    onChange={(e) => setNgRadius(e.target.value)}
                    className="px-2 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="h-9 px-3 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
              >
                Save Zone
              </button>
            </form>
          )}

          <div className="bg-white border border-[#dce5ea] rounded-xl overflow-hidden">
            <div className="p-3 border-b border-[#eef3f6] flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={gfQ}
                  onChange={(e) => {
                    setGfQ(e.target.value);
                    setGfPage(1);
                  }}
                  placeholder="Search zone name, customer, address…"
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <select
                value={gfZone}
                onChange={(e) => {
                  setGfZone(e.target.value);
                  setGfPage(1);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
              >
                <option value="">All Zone Types ({geofences.length})</option>
                <option value="customer">Customer Zones</option>
                <option value="plant">Plant Hubs</option>
                <option value="warehouse">Warehouses</option>
                <option value="restricted">Restricted Zones</option>
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#f8fafb] text-[#5b6e7d] border-b border-[#dce5ea]">
                    <th className="text-left px-4 py-2.5 font-semibold">Zone Name</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Type</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Address</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Coordinates</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Radius</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f6]">
                  {pagedGeofences.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[#5b6e7d]">
                        No map zones match your filter.
                      </td>
                    </tr>
                  ) : (
                    pagedGeofences.map((g) => (
                      <tr key={g.id} className="hover:bg-[#f8fafb]">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-[#0f172a]">
                            {g.name}
                            {g.is_active !== 1 && (
                              <span className="ml-2 text-[10px] font-mono text-[#dc2626] uppercase">
                                Inactive
                              </span>
                            )}
                          </div>
                          {g.contact_number && (
                            <div className="text-[11px] font-mono text-[#5b6e7d]">{g.contact_number}</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono uppercase text-[11px] text-[#475569]">
                          {g.zone_type}
                        </td>
                        <td className="px-3 py-2.5 text-[#475569]">{g.address || '—'}</td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-[11px] text-[#5b6e7d]">
                          {g.latitude.toFixed(5)}, {g.longitude.toFixed(5)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#0f766e] font-semibold">
                          {g.radius_m}m
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2.5">
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleGfActive(g)}
                                className={`text-xs font-semibold cursor-pointer ${
                                  g.is_active === 1 ? 'text-[#5b6e7d]' : 'text-[#0f766e]'
                                }`}
                              >
                                {g.is_active === 1 ? 'Disable' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditGeofence(g)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[#475569] hover:text-[#0f172a] cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onConfirm({
                                    title: 'Delete Map Zone',
                                    message: `Delete map zone "${g.name}" (#${g.id}) permanently?`,
                                    onConfirm: async () => {
                                      await apiFetch(`/api/geofences/${g.id}`, { method: 'DELETE' });
                                      await Promise.all([onReloadGeofences(), onReloadCustomers(page)]);
                                      notify(`Deleted map zone "${g.name}".`);
                                    },
                                  })
                                }
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[#dc2626] cursor-pointer"
                                title="Delete map zone"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => onJumpToGeofenceOnMap(g.id)}
                            className="text-xs font-semibold text-[#075fc5] cursor-pointer"
                          >
                            Focus Map →
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-4 py-2.5 border-t border-[#eef3f6] flex items-center justify-between text-xs text-[#5b6e7d]">
              <span className="font-mono tabular-nums">
                Page {gfPage} · {filteredGeofences.length} zones
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={gfPage <= 1}
                  onClick={() => setGfPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded border border-[#dce5ea] disabled:opacity-40 cursor-pointer"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={gfPage * 40 >= filteredGeofences.length}
                  onClick={() => setGfPage((p) => p + 1)}
                  className="px-2.5 py-1 rounded border border-[#dce5ea] disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Edit / Pin Customer */}
      {editingCustomer && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCustomerEdit}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-md w-full p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">
                {editingCustomer.geofence_id ? 'Edit Customer' : 'Pin Zone & Edit Customer'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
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
                value={ecName}
                onChange={(e) => setEcName(e.target.value)}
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
                  required
                  value={ecMuni}
                  onChange={(e) => setEcMuni(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Contact #
                </label>
                <input
                  type="text"
                  value={ecPhone}
                  onChange={(e) => setEcPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Address</label>
              <input
                type="text"
                value={ecAddress}
                onChange={(e) => setEcAddress(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Status</label>
              <select
                value={ecStatus}
                onChange={(e) => setEcStatus(e.target.value as 'active' | 'inactive')}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              >
                <option value="active">Active</option>
                <option value="inactive">Disabled</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Lat</label>
                <input
                  type="number"
                  step="any"
                  value={ecLat}
                  onChange={(e) => setEcLat(e.target.value)}
                  placeholder="16.78"
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Lon</label>
                <input
                  type="number"
                  step="any"
                  value={ecLon}
                  onChange={(e) => setEcLon(e.target.value)}
                  placeholder="121.69"
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Radius (m)
                </label>
                <input
                  type="number"
                  min={10}
                  max={5000}
                  value={ecRadius}
                  onChange={(e) => setEcRadius(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
            </div>
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
            >
              Save Customer Changes
            </button>
          </form>
        </div>
      )}

      {/* Modal: Edit Map Zone */}
      {editingGf && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveGfEdit}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-md w-full p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">Edit Map Zone</h3>
              <button
                type="button"
                onClick={() => setEditingGf(null)}
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Name</label>
              <input
                type="text"
                required
                value={egName}
                onChange={(e) => setEgName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Type</label>
                <select
                  value={egZone}
                  onChange={(e) => setEgZone(e.target.value as GeofenceZoneType)}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
                >
                  <option value="customer">Customer</option>
                  <option value="plant">Plant</option>
                  <option value="warehouse">Warehouse</option>
                  <option value="restricted">Restricted</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Contact #
                </label>
                <input
                  type="text"
                  value={egPhone}
                  onChange={(e) => setEgPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Address</label>
              <input
                type="text"
                value={egAddress}
                onChange={(e) => setEgAddress(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Lat</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={egLat}
                  onChange={(e) => setEgLat(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Lon</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={egLon}
                  onChange={(e) => setEgLon(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Radius (m)
                </label>
                <input
                  type="number"
                  min={10}
                  max={5000}
                  required
                  value={egRadius}
                  onChange={(e) => setEgRadius(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-[#0f172a]">
              <input
                type="checkbox"
                checked={egActive}
                onChange={(e) => setEgActive(e.target.checked)}
              />
              Active zone on Live Map
            </label>
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
            >
              Save Map Zone Changes
            </button>
          </form>
        </div>
      )}

      {/* Modal: Edit Driver Pin Suggestion */}
      {editingSug && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveSuggestionEdit}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-sm w-full p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">Edit Driver Pin Suggestion</h3>
              <button
                type="button"
                onClick={() => setEditingSug(null)}
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              required
              value={esName}
              onChange={(e) => setEsName(e.target.value)}
              placeholder="Customer name"
              className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
            />
            <input
              type="text"
              value={esNotes}
              onChange={(e) => setEsNotes(e.target.value)}
              placeholder="Notes"
              className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="any"
                required
                value={esLat}
                onChange={(e) => setEsLat(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
              />
              <input
                type="number"
                step="any"
                required
                value={esLon}
                onChange={(e) => setEsLon(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
            >
              Save Pin Suggestion
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
