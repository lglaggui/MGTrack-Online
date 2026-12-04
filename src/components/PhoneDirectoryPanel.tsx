import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Columns,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Phone,
  Plus,
  Search,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../client/api';
import type {
  FleetTruck,
  PhoneDirectoryCustomColumn,
  PhoneDirectoryEntry,
  PhoneDirectoryResponse,
} from '../shared/types';

interface PhoneDirectoryPanelProps {
  trucks: FleetTruck[];
  canManage: boolean;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

function csvSafeCell(val: string): string {
  const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const PhoneDirectoryPanel: React.FC<PhoneDirectoryPanelProps> = ({
  trucks,
  canManage,
  notify,
}) => {
  const [entries, setEntries] = useState<PhoneDirectoryEntry[]>([]);
  const [customColumns, setCustomColumns] = useState<PhoneDirectoryCustomColumn[]>([]);
  const [devices, setDevices] = useState<PhoneDirectoryResponse['devices']>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [revealedIds, setRevealedIds] = useState<Set<number>>(new Set());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Add / Edit entry modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<PhoneDirectoryEntry | null>(null);
  const [fDeviceId, setFDeviceId] = useState<string>('');
  const [fPhoneLabel, setFPhoneLabel] = useState('');
  const [fHandlerName, setFHandlerName] = useState('');
  const [fPhoneNumber, setFPhoneNumber] = useState('');
  const [fGmail, setFGmail] = useState('');
  const [fUsername, setFUsername] = useState('');
  const [fPassword, setFPassword] = useState('');
  const [fShowPasswordInput, setFShowPasswordInput] = useState(false);
  const [fTruckPlate, setFTruckPlate] = useState('');
  const [fNotes, setFNotes] = useState('');
  const [fCustomFields, setFCustomFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Customize columns modal
  const [colsModalOpen, setColsModalOpen] = useState(false);
  const [draftColumns, setDraftColumns] = useState<PhoneDirectoryCustomColumn[]>([]);
  const [newColLabel, setNewColLabel] = useState('');
  const [savingCols, setSavingCols] = useState(false);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiFetch<PhoneDirectoryResponse>('/api/phone-directory');
      setEntries(res.entries || []);
      setCustomColumns(res.custom_columns || []);
      setDevices(res.devices || []);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load phone directory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  const deviceById = useMemo(() => new Map(devices.map((d) => [d.id, d])), [devices]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return entries;
    return entries.filter((e) => {
      if (
        e.phone_label.toLowerCase().includes(term) ||
        e.handler_name.toLowerCase().includes(term) ||
        e.phone_number.toLowerCase().includes(term) ||
        e.gmail_address.toLowerCase().includes(term) ||
        e.app_login_username.toLowerCase().includes(term) ||
        (e.truck_plate || '').toLowerCase().includes(term) ||
        e.notes.toLowerCase().includes(term)
      ) {
        return true;
      }
      return Object.values(e.custom_fields || {}).some((v) => v.toLowerCase().includes(term));
    });
  }, [entries, search]);

  const copyText = async (key: string, value: string, label: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      notify(`Copied ${label}.`);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      notify(`${label}: ${value}`, 'info');
    }
  };

  const toggleReveal = (id: number) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openAddModal = () => {
    setEditingEntry(null);
    setFDeviceId('');
    setFPhoneLabel('');
    setFHandlerName('');
    setFPhoneNumber('');
    setFGmail('');
    setFUsername('');
    setFPassword('');
    setFShowPasswordInput(false);
    setFTruckPlate('');
    setFNotes('');
    setFCustomFields({});
    setModalOpen(true);
  };

  const openEditModal = (entry: PhoneDirectoryEntry) => {
    setEditingEntry(entry);
    setFDeviceId(entry.device_id ? String(entry.device_id) : '');
    setFPhoneLabel(entry.phone_label);
    setFHandlerName(entry.handler_name);
    setFPhoneNumber(entry.phone_number);
    setFGmail(entry.gmail_address);
    setFUsername(entry.app_login_username);
    setFPassword(entry.app_password);
    setFShowPasswordInput(false);
    setFTruckPlate(entry.truck_plate || '');
    setFNotes(entry.notes);
    setFCustomFields({ ...(entry.custom_fields || {}) });
    setModalOpen(true);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        device_id: fDeviceId ? Number(fDeviceId) : null,
        phone_label: fPhoneLabel,
        handler_name: fHandlerName,
        phone_number: fPhoneNumber,
        gmail_address: fGmail,
        app_login_username: fUsername,
        app_password: fPassword,
        truck_plate: fTruckPlate || null,
        notes: fNotes,
        custom_fields: fCustomFields,
      };
      if (editingEntry) {
        await apiFetch(`/api/phone-directory/${editingEntry.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('Updated phone identification record.');
      } else {
        await apiFetch('/api/phone-directory', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Added phone identification record.');
      }
      setModalOpen(false);
      await loadDirectory();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to save record.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEntry = async (entry: PhoneDirectoryEntry) => {
    try {
      await apiFetch(`/api/phone-directory/${entry.id}`, { method: 'DELETE' });
      notify(`Removed "${entry.phone_label}".`);
      await loadDirectory();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to delete record.', 'error');
    }
  };

  const handleSaveColumns = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCols(true);
    try {
      const combined = [...draftColumns];
      if (newColLabel.trim()) {
        combined.push({ key: newColLabel.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'), label: newColLabel.trim() });
      }
      await apiFetch('/api/phone-directory/columns', {
        method: 'PUT',
        body: JSON.stringify({ columns: combined }),
      });
      setColsModalOpen(false);
      setNewColLabel('');
      notify('Updated custom table columns.');
      await loadDirectory();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to save custom columns.', 'error');
    } finally {
      setSavingCols(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Phone / Device Name',
      'Handler Name',
      'Truck Plate',
      'Phone Number',
      'Gmail Address',
      'App Login / Username',
      'Password Status',
      ...customColumns.map((c) => c.label),
      'Notes',
      'Last Updated',
    ];
    const rows = filtered.map((e) => [
      e.phone_label,
      e.handler_name,
      e.truck_plate || '',
      e.phone_number,
      e.gmail_address,
      e.app_login_username,
      e.app_password ? 'Encoded (hidden in CSV)' : 'Not set',
      ...customColumns.map((c) => e.custom_fields?.[c.key] || ''),
      e.notes,
      e.updated_at,
    ]);
    const csv = [headers, ...rows].map((row) => row.map((v) => csvSafeCell(String(v))).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mgtrack-phone-directory.csv';
    a.click();
    URL.revokeObjectURL(url);
    notify('Downloaded Phone Directory CSV.');
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#dce5ea] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#0f172a]">
              Phone Directory
            </h3>
            <p className="text-xs text-[#5b6e7d] mt-0.5">
              Easy identification table for who holds each phone, phone/SIM number, Gmail address, app login username, manually encoded passwords, and custom fields.
            </p>
          </div>
          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setDraftColumns(customColumns.map((c) => ({ ...c })));
                  setNewColLabel('');
                  setColsModalOpen(true);
                }}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[#dce5ea] bg-white hover:bg-[#f4f7f9] text-xs font-semibold text-[#12334b] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Columns className="w-3.5 h-3.5 text-[#0f766e]" />
                Customize Columns ({customColumns.length})
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[#dce5ea] bg-white hover:bg-[#f4f7f9] text-xs font-semibold text-[#12334b] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#0f766e]" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={openAddModal}
                className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Phone Record
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search handler, phone number, Gmail, login, plate…"
              className="w-full h-10 pl-8 pr-3 rounded-lg border border-[#dce5ea] text-xs"
            />
          </div>
          <div className="text-xs text-[#5b6e7d] font-mono tabular-nums">
            Showing {filtered.length} of {entries.length} phones
          </div>
        </div>
      </div>

      {loadError && (
        <div className="bg-[#fff0ef] border border-[#efc5c1] text-[#9e413d] px-4 py-3 rounded-xl text-xs font-semibold flex items-center justify-between">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadDirectory()}
            className="px-3 py-1 rounded bg-white border border-[#efc5c1] cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-[#dce5ea] rounded-xl p-6 space-y-3">
          <div className="h-4 bg-[#eef3f6] rounded w-1/3 animate-pulse" />
          <div className="h-10 bg-[#f4f7f9] rounded animate-pulse" />
          <div className="h-10 bg-[#f4f7f9] rounded animate-pulse" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-[#dce5ea] rounded-xl p-8 text-center space-y-2">
          <Smartphone className="w-8 h-8 text-[#94a3b8] mx-auto" />
          <div className="text-sm font-bold text-[#0f172a]">
            {entries.length === 0 ? 'No phone records yet' : 'No matching phones found'}
          </div>
          <p className="text-xs text-[#5b6e7d] max-w-md mx-auto">
            Add company phones, handlers, Gmail accounts, and app logins so your team always knows who is holding each device.
          </p>
          {canManage && entries.length === 0 && (
            <button
              type="button"
              onClick={openAddModal}
              className="mt-2 min-h-[40px] px-4 py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add First Phone Record
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile Card View (< 768px) */}
          <div className="md:hidden space-y-2.5">
            {filtered.map((entry) => {
              const linked = entry.device_id ? deviceById.get(entry.device_id) : null;
              const revealed = revealedIds.has(entry.id);
              return (
                <div
                  key={`m-${entry.id}`}
                  className="bg-white border border-[#dce5ea] rounded-xl p-3.5 space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm text-[#0f172a]">{entry.phone_label}</div>
                      <div className="text-xs text-[#0f766e] font-semibold">
                        Handler: {entry.handler_name}
                        {entry.truck_plate ? ` · ${entry.truck_plate}` : ''}
                      </div>
                      {linked && (
                        <div className="text-[11px] text-[#5b6e7d]">
                          Paired: {linked.device_label} ({linked.is_sharing_live ? 'Live' : 'Paused'})
                        </div>
                      )}
                    </div>
                    {canManage && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditModal(entry)}
                          className="min-w-[36px] min-h-[36px] rounded-lg border border-[#dce5ea] flex items-center justify-center text-[#12334b] cursor-pointer"
                          title="Edit phone record"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteEntry(entry)}
                          className="min-w-[36px] min-h-[36px] rounded-lg border border-[#efc5c1] flex items-center justify-center text-[#dc2626] cursor-pointer"
                          title="Delete phone record"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 pt-1 border-t border-[#eef3f6]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#5b6e7d]">Phone #:</span>
                      {entry.phone_number ? (
                        <a href={`tel:${entry.phone_number}`} className="font-mono font-semibold text-[#0f766e]">
                          {entry.phone_number}
                        </a>
                      ) : (
                        <span className="text-[#94a3b8]">Not set</span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#5b6e7d]">Gmail:</span>
                      <span className="font-mono text-[#0f172a] truncate">{entry.gmail_address || 'Not set'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#5b6e7d]">App Login:</span>
                      <span className="font-mono text-[#0f172a] truncate">{entry.app_login_username || 'Not set'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#5b6e7d]">App Password:</span>
                      {entry.app_password ? (
                        <div className="inline-flex items-center gap-1.5">
                          <code className="font-mono text-[#0f172a] bg-[#f4f7f9] px-1.5 py-0.5 rounded">
                            {revealed ? entry.app_password : '••••••••'}
                          </code>
                          <button
                            type="button"
                            onClick={() => toggleReveal(entry.id)}
                            className="p-1 text-[#475569] cursor-pointer"
                            aria-label={revealed ? 'Hide password' : 'Show password'}
                          >
                            {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => copyText(`pw-${entry.id}`, entry.app_password, 'App password')}
                            className="p-1 text-[#0f766e] cursor-pointer"
                            aria-label="Copy password"
                          >
                            {copiedKey === `pw-${entry.id}` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      ) : (
                        <span className="text-[#94a3b8]">Not set</span>
                      )}
                    </div>
                    {customColumns.map((col) => (
                      <div key={col.key} className="flex items-center justify-between gap-2">
                        <span className="text-[#5b6e7d]">{col.label}:</span>
                        <span className="text-[#0f172a]">{entry.custom_fields?.[col.key] || '—'}</span>
                      </div>
                    ))}
                  </div>
                  {entry.notes && <div className="text-[11px] text-[#5b6e7d] pt-1">{entry.notes}</div>}
                </div>
              );
            })}
          </div>

          {/* Desktop / Tablet / TV Spreadsheet Table (>= 768px) */}
          <div className="hidden md:block bg-white border border-[#dce5ea] rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-[#f8fafb] text-[#5b6e7d] border-b border-[#dce5ea]">
                  <tr>
                    <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">Phone / Device</th>
                    <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">Handler</th>
                    <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">Phone Number</th>
                    <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">Gmail Address</th>
                    <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">App Login</th>
                    <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">App Password</th>
                    {customColumns.map((col) => (
                      <th key={col.key} className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">
                        {col.label}
                      </th>
                    ))}
                    <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">Notes</th>
                    {canManage && (
                      <th className="text-right px-3 py-2.5 font-semibold whitespace-nowrap">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f6]">
                  {filtered.map((entry) => {
                    const linked = entry.device_id ? deviceById.get(entry.device_id) : null;
                    const revealed = revealedIds.has(entry.id);
                    return (
                      <tr key={entry.id} className="hover:bg-[#f8fafb] align-top">
                        <td className="px-3 py-2.5 min-w-[160px]">
                          <div className="font-bold text-[#0f172a]">{entry.phone_label}</div>
                          <div className="text-[11px] text-[#5b6e7d] font-mono">
                            {entry.truck_plate || 'Personal phone'}
                            {linked ? ` · ${linked.is_sharing_live ? 'GPS Live' : 'GPS Off'}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 min-w-[130px] font-semibold text-[#12334b]">
                          {entry.handler_name}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {entry.phone_number ? (
                            <div className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                              <a
                                href={`tel:${entry.phone_number}`}
                                className="text-[#0f766e] hover:underline inline-flex items-center gap-1"
                              >
                                <Phone className="w-3 h-3" />
                                {entry.phone_number}
                              </a>
                              <button
                                type="button"
                                onClick={() => copyText(`num-${entry.id}`, entry.phone_number, 'Phone number')}
                                className="p-1 text-[#64748b] hover:text-[#0f172a] cursor-pointer"
                                title="Copy phone number"
                              >
                                {copiedKey === `num-${entry.id}` ? <Check className="w-3 h-3 text-[#0f766e]" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </div>
                          ) : (
                            <span className="text-[#94a3b8]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 min-w-[170px]">
                          {entry.gmail_address ? (
                            <div className="inline-flex items-center gap-1.5 font-mono">
                              <span className="truncate max-w-[190px]">{entry.gmail_address}</span>
                              <button
                                type="button"
                                onClick={() => copyText(`gm-${entry.id}`, entry.gmail_address, 'Gmail address')}
                                className="p-1 text-[#64748b] hover:text-[#0f172a] cursor-pointer shrink-0"
                                title="Copy Gmail"
                              >
                                {copiedKey === `gm-${entry.id}` ? <Check className="w-3 h-3 text-[#0f766e]" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </div>
                          ) : (
                            <span className="text-[#94a3b8]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 min-w-[130px]">
                          {entry.app_login_username ? (
                            <div className="inline-flex items-center gap-1.5 font-mono">
                              <span>{entry.app_login_username}</span>
                              <button
                                type="button"
                                onClick={() => copyText(`un-${entry.id}`, entry.app_login_username, 'Username')}
                                className="p-1 text-[#64748b] hover:text-[#0f172a] cursor-pointer"
                                title="Copy login username"
                              >
                                {copiedKey === `un-${entry.id}` ? <Check className="w-3 h-3 text-[#0f766e]" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </div>
                          ) : (
                            <span className="text-[#94a3b8]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {entry.app_password ? (
                            <div className="inline-flex items-center gap-1">
                              <code className="font-mono bg-[#f4f7f9] px-1.5 py-0.5 rounded text-[#0f172a]">
                                {revealed ? entry.app_password : '••••••••'}
                              </code>
                              <button
                                type="button"
                                onClick={() => toggleReveal(entry.id)}
                                className="p-1 text-[#475569] hover:text-[#0f172a] cursor-pointer"
                                title={revealed ? 'Hide password' : 'Show password'}
                              >
                                {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => copyText(`pw-${entry.id}`, entry.app_password, 'App password')}
                                className="p-1 text-[#0f766e] hover:text-[#12334b] cursor-pointer"
                                title="Copy password"
                              >
                                {copiedKey === `pw-${entry.id}` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                          ) : (
                            <span className="text-[#94a3b8]">Not set</span>
                          )}
                        </td>
                        {customColumns.map((col) => (
                          <td key={col.key} className="px-3 py-2.5 min-w-[110px] text-[#334155]">
                            {entry.custom_fields?.[col.key] || <span className="text-[#94a3b8]">—</span>}
                          </td>
                        ))}
                        <td className="px-3 py-2.5 max-w-[200px] text-[#5b6e7d]">
                          <div className="truncate" title={entry.notes}>
                            {entry.notes || '—'}
                          </div>
                        </td>
                        {canManage && (
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditModal(entry)}
                                className="p-1.5 rounded border border-[#dce5ea] hover:bg-[#eef3f6] text-[#12334b] cursor-pointer"
                                title="Edit record"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteEntry(entry)}
                                className="p-1.5 rounded border border-[#efc5c1] hover:bg-[#fff0ef] text-[#dc2626] cursor-pointer"
                                title="Delete record"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Modal: Add / Edit Phone Directory Record */}
      {modalOpen && (
        <div className="fixed inset-0 z-[1100] bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEntry}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">
                {editingEntry ? 'Edit Phone Record' : 'Add Phone Identification & Login Record'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close phone record modal"
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {devices.length > 0 && (
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Link to Paired App Device (Optional auto-fill)
                </label>
                <select
                  value={fDeviceId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFDeviceId(val);
                    const picked = devices.find((d) => String(d.id) === val);
                    if (picked) {
                      if (!fPhoneLabel) setFPhoneLabel(picked.device_label);
                      if (!fHandlerName) setFHandlerName(picked.user_name);
                      if (!fTruckPlate && picked.truck_plate) setFTruckPlate(picked.truck_plate);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] bg-white"
                >
                  <option value="">Standalone / Not linked to a paired unit</option>
                  {devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.device_label} · {d.user_name}
                      {d.truck_plate ? ` (${d.truck_plate})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Phone Name / Label *
                </label>
                <input
                  type="text"
                  required
                  value={fPhoneLabel}
                  onChange={(e) => setFPhoneLabel(e.target.value)}
                  placeholder="e.g. Samsung A15 · Unit 1"
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Phone Handler *
                </label>
                <input
                  type="text"
                  required
                  value={fHandlerName}
                  onChange={(e) => setFHandlerName(e.target.value)}
                  placeholder="Who uses / holds this phone?"
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Phone / SIM Number
                </label>
                <input
                  type="text"
                  value={fPhoneNumber}
                  onChange={(e) => setFPhoneNumber(e.target.value)}
                  placeholder="+63 917 …"
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Assigned Truck (Optional)
                </label>
                <input
                  type="text"
                  list="phone-dir-trucks"
                  value={fTruckPlate}
                  onChange={(e) => setFTruckPlate(e.target.value)}
                  placeholder="Plate # or leave blank"
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] font-mono"
                />
                <datalist id="phone-dir-trucks">
                  {trucks.map((t) => (
                    <option key={t.id} value={t.plate_number} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Gmail Address on Phone
                </label>
                <input
                  type="email"
                  value={fGmail}
                  onChange={(e) => setFGmail(e.target.value)}
                  placeholder="device.account@gmail.com"
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  App Login / Username
                </label>
                <input
                  type="text"
                  value={fUsername}
                  onChange={(e) => setFUsername(e.target.value)}
                  placeholder="e.g. arnold.t"
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                App Password (Encoded Manually · Encrypted at Rest)
              </label>
              <div className="relative">
                <input
                  type={fShowPasswordInput ? 'text' : 'password'}
                  value={fPassword}
                  onChange={(e) => setFPassword(e.target.value)}
                  placeholder="Enter password to save for office reference"
                  autoComplete="off"
                  className="w-full px-3 py-2 pr-10 rounded-lg border border-[#dce5ea] font-mono"
                />
                <button
                  type="button"
                  onClick={() => setFShowPasswordInput((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5b6e7d] cursor-pointer"
                  aria-label={fShowPasswordInput ? 'Hide password input' : 'Show password input'}
                >
                  {fShowPasswordInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {customColumns.length > 0 && (
              <div className="pt-2 border-t border-[#eef3f6] space-y-2">
                <div className="text-[11px] font-bold text-[#12334b]">Custom Columns</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {customColumns.map((col) => (
                    <div key={col.key}>
                      <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                        {col.label}
                      </label>
                      <input
                        type="text"
                        value={fCustomFields[col.key] || ''}
                        onChange={(e) =>
                          setFCustomFields((prev) => ({ ...prev, [col.key]: e.target.value }))
                        }
                        placeholder={`Enter ${col.label.toLowerCase()}…`}
                        className="w-full px-3 py-2 rounded-lg border border-[#dce5ea]"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Notes / Extra Details
              </label>
              <textarea
                rows={2}
                value={fNotes}
                onChange={(e) => setFNotes(e.target.value)}
                placeholder="e.g. Lock screen PIN, SIM load promo, branch assignment…"
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#dce5ea] text-[#475569] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-[#0f766e] text-white font-semibold cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving…' : editingEntry ? 'Save Changes' : 'Save Phone Record'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Customize Extra Columns */}
      {colsModalOpen && (
        <div className="fixed inset-0 z-[1100] bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveColumns}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-md w-full p-5 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">Customize Identification Columns</h3>
              <button
                type="button"
                onClick={() => setColsModalOpen(false)}
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-[#5b6e7d]">
              Add any extra columns your office needs (for example: SIM Carrier, IMEI, Screen PIN, Branch, or Recovery Email).
            </p>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {draftColumns.map((col, idx) => (
                <div key={col.key} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={col.label}
                    onChange={(e) =>
                      setDraftColumns((prev) =>
                        prev.map((c, i) => (i === idx ? { ...c, label: e.target.value } : c))
                      )
                    }
                    className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#dce5ea]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraftColumns((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="p-1.5 rounded border border-[#efc5c1] text-[#dc2626] cursor-pointer"
                    title="Remove column"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={newColLabel}
                onChange={(e) => setNewColLabel(e.target.value)}
                placeholder="New column name (e.g. IMEI / Screen PIN)"
                className="flex-1 px-3 py-2 rounded-lg border border-[#dce5ea]"
              />
              <button
                type="button"
                onClick={() => {
                  const lbl = newColLabel.trim();
                  if (!lbl) return;
                  setDraftColumns((prev) => [
                    ...prev,
                    {
                      key: lbl.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_' + (prev.length + 1),
                      label: lbl,
                    },
                  ]);
                  setNewColLabel('');
                }}
                className="px-3 py-2 rounded-lg border border-[#dce5ea] bg-[#f8fafb] font-semibold text-[#12334b] cursor-pointer"
              >
                + Add
              </button>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setColsModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#dce5ea] text-[#475569] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCols}
                className="px-4 py-2 rounded-lg bg-[#0f766e] text-white font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingCols ? 'Saving…' : 'Save Columns'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
