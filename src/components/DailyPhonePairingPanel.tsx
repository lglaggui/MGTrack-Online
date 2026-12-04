import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  Edit3,
  KeyRound,
  Link2,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
  Truck,
  UserCheck,
} from 'lucide-react';
import { apiFetch } from '../client/api';
import { SendToPhoneModal } from './SendToPhoneModal';
import type {
  DailyPairingCrewOption,
  DailyPhoneAssignment,
  DailyPhonePairingSnapshot,
  UserRole,
} from '../shared/types';

interface DailyPhonePairingPanelProps {
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onPairingChanged?: () => void;
}

function manilaToday(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export const DailyPhonePairingPanel: React.FC<DailyPhonePairingPanelProps> = ({
  notify,
  onPairingChanged,
}) => {
  const [selectedDate, setSelectedDate] = useState<string>(() => manilaToday());
  const [snapshot, setSnapshot] = useState<DailyPhonePairingSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [qrAssignment, setQrAssignment] = useState<DailyPhoneAssignment | null>(null);

  // Quick-pair form state
  const [deviceChoice, setDeviceChoice] = useState<string>('');
  const [newPhoneLabel, setNewPhoneLabel] = useState<string>('');
  const [crewChoice, setCrewChoice] = useState<string>('');
  const [customCrewName, setCustomCrewName] = useState<string>('');
  const [customCrewRole, setCustomCrewRole] = useState<UserRole>('driver_agent');
  const [truckPlate, setTruckPlate] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  const loadPairings = useCallback(
    async (dateStr: string) => {
      setLoading(true);
      try {
        const res = await apiFetch<DailyPhonePairingSnapshot>(
          `/api/daily-pairings?date=${encodeURIComponent(dateStr)}`
        );
        setSnapshot(res);
        if (res.devices.length > 0 && !deviceChoice) {
          setDeviceChoice(String(res.devices[0].id));
        } else if (res.devices.length === 0 && !deviceChoice) {
          setDeviceChoice('__new__');
        }
        if (res.crew_options.length > 0 && !crewChoice) {
          const firstDriver = res.crew_options.find((c) => c.role === 'driver_agent');
          setCrewChoice((firstDriver || res.crew_options[0]).key);
        }
      } catch (err: unknown) {
        notify(err instanceof Error ? err.message : 'Unable to load daily phone pairings.', 'error');
      } finally {
        setLoading(false);
      }
    },
    [crewChoice, deviceChoice, notify]
  );

  useEffect(() => {
    void loadPairings(selectedDate);
  }, [selectedDate, loadPairings]);

  const crewMap = useMemo(() => {
    const map = new Map<string, DailyPairingCrewOption>();
    for (const c of snapshot?.crew_options || []) {
      map.set(c.key, c);
    }
    return map;
  }, [snapshot?.crew_options]);

  const selectedCrewObj = crewChoice && crewChoice !== '__custom__' ? crewMap.get(crewChoice) : null;
  const effectiveCrewRole: UserRole =
    crewChoice === '__custom__' ? customCrewRole : selectedCrewObj?.role || 'driver_agent';
  const isDeliveryCrew = effectiveCrewRole === 'driver_agent';

  const filteredAssignments = useMemo(() => {
    const list = snapshot?.assignments || [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (a) =>
        a.phone_label.toLowerCase().includes(q) ||
        a.crew_name.toLowerCase().includes(q) ||
        (a.truck_plate || '').toLowerCase().includes(q) ||
        a.notes.toLowerCase().includes(q)
    );
  }, [snapshot?.assignments, search]);

  const unassignedPhones = useMemo(() => {
    if (!snapshot) return [];
    const pairedIds = new Set(snapshot.assignments.map((a) => a.device_id));
    return snapshot.devices.filter((d) => !pairedIds.has(d.id));
  }, [snapshot]);

  const handleSavePairing = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        assignment_date: selectedDate,
        truck_plate: isDeliveryCrew ? truckPlate || null : null,
        notes: notes.trim(),
      };

      if (deviceChoice === '__new__') {
        if (!newPhoneLabel.trim()) {
          notify('Enter a name for the new phone (e.g. Spare Android #2).', 'error');
          setSaving(false);
          return;
        }
        payload.new_phone_label = newPhoneLabel.trim();
      } else {
        payload.device_id = Number(deviceChoice);
      }

      if (crewChoice === '__custom__') {
        if (!customCrewName.trim()) {
          notify('Enter the driver or agent name.', 'error');
          setSaving(false);
          return;
        }
        payload.crew_name = customCrewName.trim();
        payload.crew_role = customCrewRole;
      } else if (selectedCrewObj) {
        if (selectedCrewObj.user_id) payload.crew_user_id = selectedCrewObj.user_id;
        if (selectedCrewObj.personnel_id) payload.crew_personnel_id = selectedCrewObj.personnel_id;
        payload.crew_name = selectedCrewObj.full_name;
        payload.crew_role = selectedCrewObj.role;
      } else {
        notify('Select who is taking this phone today.', 'error');
        setSaving(false);
        return;
      }

      const res = await apiFetch<{ ok: boolean; assignment: DailyPhoneAssignment }>(
        '/api/daily-pairings',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );

      setNewPhoneLabel('');
      setCustomCrewName('');
      setNotes('');
      if (deviceChoice === '__new__') {
        setDeviceChoice(String(res.assignment.device_id));
      }
      notify(
        `Paired "${res.assignment.phone_label}" to ${res.assignment.crew_name}${
          res.assignment.truck_plate ? ` · Truck ${res.assignment.truck_plate}` : ''
        } (Auto-Auth active).`
      );
      await loadPairings(selectedDate);
      onPairingChanged?.();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to save pairing.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const copyAutoAuthLink = async (a: DailyPhoneAssignment) => {
    if (!a.auto_auth_token) {
      notify('Auto-auth token not available for this device.', 'error');
      return;
    }
    const url = `${window.location.origin}/?app=mobile&device_token=${encodeURIComponent(
      a.auto_auth_token
    )}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(a.id);
      notify(`Copied Auto-Auth link for ${a.phone_label} (${a.crew_name}).`);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === a.id ? null : prev));
      }, 2000);
    } catch {
      notify(url, 'info');
    }
  };

  const prefillForEdit = (a: DailyPhoneAssignment) => {
    setDeviceChoice(String(a.device_id));
    const matchByUser = a.crew_user_id ? `user:${a.crew_user_id}` : '';
    const matchByPers = a.crew_personnel_id ? `pers:${a.crew_personnel_id}` : '';
    const match =
      (matchByUser && crewMap.has(matchByUser) && matchByUser) ||
      (matchByPers && crewMap.has(matchByPers) && matchByPers) ||
      Array.from(crewMap.values()).find(
        (c) => c.full_name.trim().toLowerCase() === a.crew_name.trim().toLowerCase()
      )?.key ||
      '__custom__';
    setCrewChoice(match);
    if (match === '__custom__') {
      setCustomCrewName(a.crew_name);
      setCustomCrewRole(a.crew_role);
    }
    setTruckPlate(a.truck_plate || '');
    setNotes(a.notes || '');
  };

  const handleDelete = async (a: DailyPhoneAssignment) => {
    try {
      await apiFetch(`/api/daily-pairings/${a.id}`, { method: 'DELETE' });
      notify(`Removed pairing for ${a.phone_label} on ${a.assignment_date}.`);
      await loadPairings(selectedDate);
      onPairingChanged?.();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to remove pairing.', 'error');
    }
  };

  const isToday = selectedDate === manilaToday();

  return (
    <div className="space-y-4">
      {/* Top Explanation & Quick Pair Form */}
      <div className="bg-white border border-[#dce5ea] rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#0f172a] flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#0f766e]" />
              Phone, Crew &amp; Truck Pairing (Daily Auto-Auth)
            </h3>
            <p className="text-xs text-[#5b6e7d] mt-0.5">
              Set who is holding each phone on a given day and which truck they are using. Once opened via its Auto-Auth link or paired app, that phone signs in automatically with zero password needed.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 h-10 rounded-lg border border-[#dce5ea] bg-[#f8fafb] text-xs">
              <Calendar className="w-3.5 h-3.5 text-[#0f766e]" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value || manilaToday())}
                className="bg-transparent font-mono font-semibold text-[#12334b] focus:outline-none"
                aria-label="Pairing Date"
              />
            </div>
            {!isToday && (
              <button
                type="button"
                onClick={() => setSelectedDate(manilaToday())}
                className="min-h-[40px] px-3 rounded-lg border border-[#cce7d2] bg-[#eaf7ef] text-xs font-semibold text-[#0f766e] cursor-pointer whitespace-nowrap"
              >
                Jump to Today
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadPairings(selectedDate)}
              className="min-h-[40px] px-3 rounded-lg border border-[#dce5ea] bg-white hover:bg-[#f4f7f9] text-xs font-semibold text-[#12334b] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {/* Simple 1-Row Quick Pairing Form */}
        <form
          onSubmit={handleSavePairing}
          className="p-3.5 rounded-xl bg-[#f8fafb] border border-[#dce5ea] space-y-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#12334b] mb-1">
                1. Which Phone?
              </label>
              <select
                value={deviceChoice}
                onChange={(e) => setDeviceChoice(e.target.value)}
                className="w-full h-10 px-2.5 rounded-lg border border-[#dce5ea] bg-white text-xs font-semibold text-[#0f172a]"
              >
                {snapshot?.devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.device_label}
                  </option>
                ))}
                <option value="__new__">+ Add &amp; Pair New Phone…</option>
              </select>
              {deviceChoice === '__new__' && (
                <input
                  type="text"
                  value={newPhoneLabel}
                  onChange={(e) => setNewPhoneLabel(e.target.value)}
                  required
                  placeholder="New phone name (e.g. Redmi 13C #4)"
                  className="mt-1.5 w-full h-9 px-2.5 rounded-lg border border-[#0f766e] bg-white text-xs"
                />
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#12334b] mb-1">
                2. Taken By (Driver / Agent)
              </label>
              <select
                value={crewChoice}
                onChange={(e) => {
                  setCrewChoice(e.target.value);
                  const next = crewMap.get(e.target.value);
                  if (next && next.role !== 'driver_agent') {
                    setTruckPlate('');
                  }
                }}
                className="w-full h-10 px-2.5 rounded-lg border border-[#dce5ea] bg-white text-xs font-semibold text-[#0f172a]"
              >
                {snapshot?.crew_options.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.full_name} ({c.subtitle})
                  </option>
                ))}
                <option value="__custom__">+ Type Relief Crew Name…</option>
              </select>
              {crewChoice === '__custom__' && (
                <div className="mt-1.5 grid grid-cols-[1fr_auto] gap-1.5">
                  <input
                    type="text"
                    value={customCrewName}
                    onChange={(e) => setCustomCrewName(e.target.value)}
                    required
                    placeholder="Driver or agent name"
                    className="h-9 px-2.5 rounded-lg border border-[#0f766e] bg-white text-xs"
                  />
                  <select
                    value={customCrewRole}
                    onChange={(e) => setCustomCrewRole(e.target.value as UserRole)}
                    className="h-9 px-2 rounded-lg border border-[#dce5ea] bg-white text-[11px]"
                  >
                    <option value="driver_agent">Driver/Agent</option>
                    <option value="staff_encoder">Staff</option>
                    <option value="manager_viewer">Viewer</option>
                  </select>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#12334b] mb-1">
                3. Truck Used (Optional)
              </label>
              {isDeliveryCrew ? (
                <select
                  value={truckPlate}
                  onChange={(e) => setTruckPlate(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-lg border border-[#dce5ea] bg-white text-xs font-mono font-semibold text-[#0f172a]"
                >
                  <option value="">No Truck / Foot Agent</option>
                  {snapshot?.trucks.map((t) => (
                    <option key={t.id} value={t.plate_number}>
                      {t.plate_number} {t.truck_label ? `· ${t.truck_label}` : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  disabled
                  value="Personal Phone (No Truck)"
                  className="w-full h-10 px-2.5 rounded-lg border border-[#dce5ea] bg-[#eef3f6] text-xs text-[#64748b]"
                />
              )}
            </div>

            <div className="flex flex-col justify-between">
              <label className="block text-[11px] font-bold text-[#12334b] mb-1">
                4. Shift Note (Optional) &amp; Save
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Morning run"
                  className="flex-1 min-w-0 h-10 px-2.5 rounded-lg border border-[#dce5ea] bg-white text-xs"
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[40px] px-3.5 rounded-lg bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {saving ? 'Saving…' : 'Pair & Auto-Auth'}
                </button>
              </div>
            </div>
          </div>
        </form>

        {/* Unassigned active phones shortcut */}
        {unassignedPhones.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <span className="text-[11px] font-semibold text-[#5b6e7d]">
              Not yet assigned on {selectedDate}:
            </span>
            {unassignedPhones.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  setDeviceChoice(String(d.id));
                  setTruckPlate(d.truck_plate || '');
                }}
                className="px-2.5 py-1 rounded-lg border border-[#dce5ea] bg-[#f8fafb] hover:border-[#0f766e] hover:bg-[#eaf7ef] text-[11px] font-semibold text-[#12334b] cursor-pointer"
              >
                + Assign {d.device_label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Pairings List */}
      <div className="bg-white border border-[#dce5ea] rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#eef3f6] flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold text-[#0f172a]">
            {isToday ? "Today's Active Phone Pairings" : `Phone Pairings for ${selectedDate}`} (
            {filteredAssignments.length})
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by phone, driver, or plate…"
              className="w-full h-9 pl-8 pr-3 rounded-lg border border-[#dce5ea] text-xs"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-6 space-y-2">
            <div className="h-9 bg-[#f4f7f9] rounded animate-pulse" />
            <div className="h-9 bg-[#f4f7f9] rounded animate-pulse" />
          </div>
        ) : filteredAssignments.length === 0 ? (
          <div className="p-8 text-center space-y-1.5">
            <Smartphone className="w-8 h-8 text-[#94a3b8] mx-auto" />
            <div className="text-sm font-bold text-[#0f172a]">
              No phone pairings recorded for {selectedDate}
            </div>
            <p className="text-xs text-[#5b6e7d]">
              Use the 1-row form above to pair a phone with today&apos;s driver/agent and truck.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Card List (< 768px) */}
            <div className="md:hidden divide-y divide-[#eef3f6]">
              {filteredAssignments.map((a) => (
                <div key={`mp-${a.id}`} className="p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm text-[#0f172a]">{a.phone_label}</div>
                      <div className="text-xs font-semibold text-[#0f766e] flex items-center gap-1 mt-0.5">
                        <UserCheck className="w-3.5 h-3.5" />
                        {a.crew_name}
                      </div>
                      <div className="text-[11px] font-mono text-[#475569] mt-0.5">
                        {a.truck_plate ? `Truck: ${a.truck_plate}` : 'No Truck (Foot Agent / Staff)'}
                        {a.notes ? ` · ${a.notes}` : ''}
                      </div>
                    </div>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#eaf7ef] text-[#0f766e] border border-[#cce7d2] shrink-0">
                      Auto-Auth ON
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setQrAssignment(a)}
                      disabled={!a.auto_auth_token}
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] text-[#075fc5] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      QR / Send App
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyAutoAuthLink(a)}
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#cce7d2] bg-[#eaf7ef] text-[#0f766e] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {copiedId === a.id ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
                      {copiedId === a.id ? 'Copied Link!' : 'Copy Link'}
                    </button>
                    <button
                      type="button"
                      onClick={() => prefillForEdit(a)}
                      className="min-h-[40px] px-3 rounded-lg border border-[#dce5ea] text-[#12334b] font-semibold cursor-pointer"
                    >
                      Switch
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(a)}
                      className="min-h-[40px] px-2.5 rounded-lg border border-[#efc5c1] text-[#dc2626] cursor-pointer"
                      aria-label={`Delete pairing for ${a.phone_label}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop / Tablet Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#f8fafb] text-[#5b6e7d] border-b border-[#dce5ea]">
                    <th className="text-left px-4 py-2.5 font-semibold">Phone</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Crew (Driver / Agent)</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Truck Used</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Auto-Authentication</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Notes</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f6]">
                  {filteredAssignments.map((a) => (
                    <tr key={a.id} className="hover:bg-[#f8fafb]">
                      <td className="px-4 py-2.5">
                        <div className="font-bold text-[#0f172a]">{a.phone_label}</div>
                        <div className="text-[11px] font-mono text-[#5b6e7d]">
                          Device #{a.device_id}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-[#12334b] flex items-center gap-1.5">
                          <UserCheck className="w-3.5 h-3.5 text-[#0f766e] shrink-0" />
                          <span>{a.crew_name}</span>
                        </div>
                        <div className="text-[11px] text-[#5b6e7d]">
                          {a.crew_role === 'driver_agent'
                            ? 'Driver / Agent'
                            : a.crew_role === 'staff_encoder'
                            ? 'Staff / Encoder'
                            : a.crew_role === 'manager_viewer'
                            ? 'Manager / Viewer'
                            : 'Site Admin'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        {a.truck_plate ? (
                          <span className="inline-flex items-center gap-1 font-mono font-bold text-[#12334b] bg-[#f1f5f8] px-2 py-0.5 rounded">
                            <Truck className="w-3 h-3 text-[#0f766e]" />
                            {a.truck_plate}
                          </span>
                        ) : (
                          <span className="text-[#64748b]">No Truck (Personal / Agent)</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#eaf7ef] border border-[#cce7d2] text-[11px] font-semibold text-[#0f766e] whitespace-nowrap">
                          <KeyRound className="w-3 h-3" />
                          Zero-Password Ready
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-[#475569] max-w-[200px] truncate">
                        {a.notes || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setQrAssignment(a)}
                            disabled={!a.auto_auth_token}
                            className="px-2.5 py-1 rounded border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] text-[11px] font-semibold text-[#075fc5] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                            title="Show scannable QR code & native Android APK bundle for this phone"
                          >
                            <QrCode className="w-3 h-3" />
                            QR / Send App
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyAutoAuthLink(a)}
                            className="px-2.5 py-1 rounded border border-[#cce7d2] bg-[#eaf7ef] hover:bg-[#d8f1e2] text-[11px] font-semibold text-[#0f766e] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            title="Open this link once on the driver's phone for automatic daily login"
                          >
                            {copiedId === a.id ? (
                              <Check className="w-3 h-3" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            {copiedId === a.id ? 'Copied!' : 'Copy Auto-Auth Link'}
                          </button>
                          <button
                            type="button"
                            onClick={() => prefillForEdit(a)}
                            className="px-2.5 py-1 rounded border border-[#dce5ea] hover:bg-[#f4f7f9] text-[11px] font-semibold text-[#12334b] inline-flex items-center gap-1 cursor-pointer"
                            title="Reassign crew or truck for this phone"
                          >
                            <Edit3 className="w-3 h-3" />
                            Switch
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(a)}
                            className="p-1.5 rounded border border-[#efc5c1] text-[#dc2626] cursor-pointer"
                            title="Remove pairing"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {qrAssignment && qrAssignment.auto_auth_token && (
        <SendToPhoneModal
          title="Scan QR to Install & Pair Phone"
          phoneLabel={qrAssignment.phone_label}
          crewName={qrAssignment.crew_name}
          truckPlate={qrAssignment.truck_plate}
          deviceId={qrAssignment.device_id}
          autoAuthUrl={`${window.location.origin}/?app=mobile&device_token=${encodeURIComponent(
            qrAssignment.auto_auth_token
          )}`}
          onClose={() => setQrAssignment(null)}
          onNotify={notify}
        />
      )}
    </div>
  );
};
