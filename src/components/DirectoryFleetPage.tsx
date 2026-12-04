import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  KeyRound,
  MapPin,
  Plus,
  QrCode,
  Shield,
  Smartphone,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { apiDownloadFile, apiFetch } from '../client/api';
import { hasUserPermission } from '../shared/permissions';
import { CustomersZonesPanel } from './CustomersZonesPanel';
import { DailyPhonePairingPanel } from './DailyPhonePairingPanel';
import { FloatingToast, useFloatingToast } from './FloatingToast';
import { PhoneDirectoryPanel } from './PhoneDirectoryPanel';
import { SendToPhoneModal } from './SendToPhoneModal';
import { TeamSettingsPanel } from './TeamSettingsPanel';
import { TrucksCrewPanel } from './TrucksCrewPanel';
import type {
  Customer,
  CustomerSuggestion,
  DefaultRoute,
  Device,
  FleetPersonnel,
  FleetTruck,
  Geofence,
  User,
  UserRole,
} from '../shared/types';

interface DirectoryFleetPageProps {
  user: User;
  onJumpToGeofenceOnMap: (geofenceId: number) => void;
  onCurrentUserUpdated?: (user: User) => void;
}

type DirectorySubTab =
  | 'customers'
  | 'fleet'
  | 'phone_directory'
  | 'phone_pairing'
  | 'team';

export const DirectoryFleetPage: React.FC<DirectoryFleetPageProps> = ({
  user,
  onJumpToGeofenceOnMap,
  onCurrentUserUpdated,
}) => {
  const [subTab, setSubTab] = useState<DirectorySubTab>('customers');
  const { toast, notify, dismiss } = useFloatingToast(3800);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Customers & Zones state
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [totalCustomers, setTotalCustomers] = useState(0);
  const [municipalities, setMunicipalities] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [muni, setMuni] = useState('');
  const [geoFilter, setGeoFilter] = useState<'all' | 'yes' | 'no'>('all');
  const [page, setPage] = useState(1);
  const [suggestions, setSuggestions] = useState<CustomerSuggestion[]>([]);
  const [geofences, setGeofences] = useState<Geofence[]>([]);

  // Fleet state
  const [trucks, setTrucks] = useState<FleetTruck[]>([]);
  const [personnel, setPersonnel] = useState<FleetPersonnel[]>([]);
  const [routes, setRoutes] = useState<DefaultRoute[]>([]);

  // Paired Devices & Team Accounts state
  const [devices, setDevices] = useState<Device[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [managementPhone, setManagementPhone] = useState('');
  const [supervisorPinConfigured, setSupervisorPinConfigured] = useState(false);

  // Paired devices UI inside Phone Pairing tab
  const [showPairedDevices, setShowPairedDevices] = useState(true);
  const [showPairForm, setShowPairForm] = useState(false);
  const [pairRole, setPairRole] = useState<UserRole>('driver_agent');
  const [pairUserId, setPairUserId] = useState('');
  const [pairPlate, setPairPlate] = useState('');
  const [pairLabel, setPairLabel] = useState('');
  const [qrDeviceTarget, setQrDeviceTarget] = useState<Device | null>(null);

  // Edit Paired Device modal
  const [editingDevice, setEditingDevice] = useState<Device | null>(null);
  const [edLabel, setEdLabel] = useState('');
  const [edUserId, setEdUserId] = useState('');
  const [edUserName, setEdUserName] = useState('');
  const [edPlate, setEdPlate] = useState('');
  const [edUnitLabel, setEdUnitLabel] = useState('');
  const [edRole, setEdRole] = useState<UserRole>('driver_agent');
  const [edStatus, setEdStatus] = useState<'active' | 'revoked'>('active');

  // Shared confirmation dialog
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const canManage =
    (user.role === 'site_admin' || user.role === 'staff_encoder') &&
    hasUserPermission(user, 'can_edit_directory_fleet');
  const isAdmin = user.role === 'site_admin';

  const loadCustomers = useCallback(
    async (p = page) => {
      const params = new URLSearchParams({
        page: String(p),
        pageSize: '40',
      });
      if (q.trim()) params.set('q', q.trim());
      if (muni) params.set('municipality', muni);
      if (geoFilter !== 'all') params.set('geofenced', geoFilter);
      const res = await apiFetch<{
        total: number;
        municipalities: string[];
        customers: Customer[];
      }>(`/api/customers?${params.toString()}`);
      setCustomers(res.customers);
      setTotalCustomers(res.total);
      setMunicipalities(res.municipalities);
      setLoadError(null);
    },
    [page, q, muni, geoFilter]
  );

  const loadGeofences = useCallback(async () => {
    const res = await apiFetch<{ total: number; geofences: Geofence[] }>('/api/geofences');
    setGeofences(res.geofences);
    setLoadError(null);
  }, []);

  const loadSuggestions = useCallback(async () => {
    const res = await apiFetch<{ suggestions: CustomerSuggestion[] }>('/api/customer-suggestions');
    setSuggestions(res.suggestions.filter((s) => s.status === 'pending'));
  }, []);

  const loadFleet = useCallback(async () => {
    const res = await apiFetch<{
      trucks: FleetTruck[];
      personnel: FleetPersonnel[];
      routes: DefaultRoute[];
    }>('/api/fleet');
    setTrucks(res.trucks);
    setPersonnel(res.personnel);
    setRoutes(res.routes);
    if (res.trucks[0]) {
      setPairPlate((prev) => prev || res.trucks[0].plate_number);
    }
    setLoadError(null);
  }, []);

  const loadAdminAccess = useCallback(async () => {
    if (!isAdmin) return;
    const [pmRes, uRes, secRes] = await Promise.all([
      apiFetch<{ devices: Device[] }>('/api/phone-management'),
      apiFetch<{ users: User[] }>('/api/users'),
      apiFetch<{ management_phone: string; supervisor_pin_configured: boolean }>(
        '/api/security/settings'
      ),
    ]);
    setDevices(pmRes.devices);
    setUsers(uRes.users);
    const firstDriver = uRes.users.find((u) => u.role === 'driver_agent' && u.status === 'active');
    if (firstDriver) {
      setPairUserId((prev) => prev || String(firstDriver.id));
    }
    setManagementPhone(secRes.management_phone || '');
    setSupervisorPinConfigured(secRes.supervisor_pin_configured);
  }, [isAdmin]);

  const reloadAllInitial = () => {
    setLoadError(null);
    Promise.all([
      loadCustomers(page),
      loadGeofences(),
      loadSuggestions(),
      loadFleet(),
      loadAdminAccess(),
    ]).catch((err: unknown) => {
      setLoadError(err instanceof Error ? err.message : 'Unable to load directory & fleet data.');
    });
  };

  useEffect(() => {
    loadCustomers(page).catch((err: unknown) => {
      setLoadError(err instanceof Error ? err.message : 'Unable to load customers.');
    });
  }, [loadCustomers, page]);

  useEffect(() => {
    Promise.all([loadGeofences(), loadSuggestions(), loadFleet(), loadAdminAccess()]).catch(
      (err: unknown) => {
        setLoadError(err instanceof Error ? err.message : 'Unable to load fleet data.');
      }
    );
  }, [loadGeofences, loadSuggestions, loadFleet, loadAdminAccess]);

  const driverUsers = useMemo(
    () => users.filter((u) => u.role === 'driver_agent' && u.status === 'active'),
    [users]
  );
  const viewerUsers = useMemo(
    () => users.filter((u) => u.role !== 'driver_agent' && u.status === 'active'),
    [users]
  );
  const usersForPhoneRole = (role: UserRole) => {
    if (role === 'driver_agent') return driverUsers;
    const exact = viewerUsers.filter((u) => u.role === role);
    return exact.length > 0 ? exact : viewerUsers;
  };

  const handleRotateDeviceToken = async (d: Device) => {
    try {
      await apiFetch(`/api/devices/${d.id}/rotate-token`, { method: 'POST' });
      await loadAdminAccess();
      notify(`Rotated auto-auth link for "${d.device_label}". Old links are now disabled.`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to rotate device token.', 'error');
    }
  };

  const handleSaveDeviceEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDevice) return;
    const isDelivery = edRole === 'driver_agent';
    try {
      await apiFetch(`/api/devices/${editingDevice.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          device_label: edLabel,
          user_id: edUserId ? Number(edUserId) : undefined,
          user_name: edUserName,
          truck_plate: isDelivery ? edPlate || null : null,
          unit_label: isDelivery ? edUnitLabel || null : null,
          role: edRole,
          status: edStatus,
        }),
      });
      setEditingDevice(null);
      await loadAdminAccess();
      notify('Paired phone updated.');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update device.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      {/* Clean 5-Tab Navigation */}
      <div className="bg-white border border-[#dce5ea] rounded-xl px-4 py-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSubTab('customers')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
            subTab === 'customers'
              ? 'bg-[#12334b] text-white'
              : 'bg-[#f1f5f8] text-[#475569] hover:text-[#0f172a]'
          }`}
        >
          <MapPin className="w-3.5 h-3.5" /> Customers &amp; Zones ({totalCustomers})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('fleet')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
            subTab === 'fleet'
              ? 'bg-[#12334b] text-white'
              : 'bg-[#f1f5f8] text-[#475569] hover:text-[#0f172a]'
          }`}
        >
          <Truck className="w-3.5 h-3.5" /> Trucks &amp; Crew ({trucks.length})
        </button>
        {canManage && (
          <>
            <button
              type="button"
              onClick={() => setSubTab('phone_directory')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                subTab === 'phone_directory'
                  ? 'bg-[#12334b] text-white'
                  : 'bg-[#f1f5f8] text-[#475569] hover:text-[#0f172a]'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" /> Phone Directory
            </button>
            <button
              type="button"
              onClick={() => setSubTab('phone_pairing')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                subTab === 'phone_pairing'
                  ? 'bg-[#12334b] text-white'
                  : 'bg-[#f1f5f8] text-[#475569] hover:text-[#0f172a]'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" /> Phone &amp; Crew Pairing
            </button>
          </>
        )}
        {isAdmin && (
          <button
            type="button"
            onClick={() => setSubTab('team')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'team'
                ? 'bg-[#12334b] text-white'
                : 'bg-[#f1f5f8] text-[#475569] hover:text-[#0f172a]'
            }`}
          >
            <Shield className="w-3.5 h-3.5" /> Team &amp; Settings ({users.length})
          </button>
        )}
      </div>

      {loadError && (
        <div className="bg-[#fff0ef] border border-[#efc5c1] text-[#9e413d] px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={reloadAllInitial}
            className="px-2.5 py-1 rounded bg-white border border-[#efc5c1] text-[#9e413d] cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Tab 1: Customers & Map Zones */}
      {subTab === 'customers' && (
        <CustomersZonesPanel
          canManage={canManage}
          customers={customers}
          totalCustomers={totalCustomers}
          municipalities={municipalities}
          page={page}
          setPage={setPage}
          q={q}
          setQ={setQ}
          muni={muni}
          setMuni={setMuni}
          geoFilter={geoFilter}
          setGeoFilter={setGeoFilter}
          suggestions={suggestions}
          geofences={geofences}
          onReloadCustomers={loadCustomers}
          onReloadGeofences={loadGeofences}
          onReloadSuggestions={loadSuggestions}
          onJumpToGeofenceOnMap={onJumpToGeofenceOnMap}
          onConfirm={setConfirmDialog}
          notify={notify}
        />
      )}

      {/* Tab 2: Trucks, Crew & Default Routes */}
      {subTab === 'fleet' && (
        <TrucksCrewPanel
          canManage={canManage}
          isAdmin={isAdmin}
          trucks={trucks}
          setTrucks={setTrucks}
          personnel={personnel}
          routes={routes}
          onReloadFleet={loadFleet}
          onConfirm={setConfirmDialog}
          notify={notify}
        />
      )}

      {/* Tab 3: Phone Directory */}
      {subTab === 'phone_directory' && canManage && (
        <PhoneDirectoryPanel trucks={trucks} canManage={canManage} notify={notify} />
      )}

      {/* Tab 4: Phone & Crew Pairing + Registered Phones */}
      {subTab === 'phone_pairing' && canManage && (
        <div className="space-y-4">
          <DailyPhonePairingPanel
            notify={notify}
            onPairingChanged={() => loadAdminAccess().catch(() => {})}
          />

          {isAdmin && (
            <div className="bg-white border border-[#dce5ea] rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowPairedDevices((v) => !v)}
                  className="inline-flex items-center gap-2 text-sm font-bold text-[#0f172a] cursor-pointer"
                >
                  <Smartphone className="w-4 h-4 text-[#0f766e]" />
                  Registered Phones ({devices.length})
                  {showPairedDevices ? (
                    <ChevronUp className="w-4 h-4 text-[#5b6e7d]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#5b6e7d]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowPairedDevices(true);
                    setShowPairForm((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#12334b] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" /> Register Phone
                </button>
              </div>

              {showPairedDevices && (
                <>
                  {showPairForm && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const isDelivery = pairRole === 'driver_agent';
                        try {
                          await apiFetch('/api/devices', {
                            method: 'POST',
                            body: JSON.stringify({
                              role: pairRole,
                              user_id: Number(pairUserId),
                              device_label:
                                pairLabel.trim() ||
                                (isDelivery
                                  ? `Delivery Phone · ${pairPlate || 'Personal'}`
                                  : 'Trackable Mobile Phone'),
                              truck_plate: isDelivery ? pairPlate || null : null,
                            }),
                          });
                          setPairLabel('');
                          setShowPairForm(false);
                          await loadAdminAccess();
                          notify('Phone registered and ready for QR / Auto-Auth.');
                        } catch (err: unknown) {
                          notify(
                            err instanceof Error ? err.message : 'Unable to register phone.',
                            'error'
                          );
                        }
                      }}
                      className="grid grid-cols-1 sm:grid-cols-4 gap-2 p-3 rounded-lg bg-[#f8fafb] border border-[#eef3f6]"
                    >
                      <select
                        value={pairRole}
                        onChange={(e) => {
                          const nextRole = e.target.value as UserRole;
                          setPairRole(nextRole);
                          const pool = usersForPhoneRole(nextRole);
                          setPairUserId(pool[0] ? String(pool[0].id) : '');
                          if (nextRole === 'driver_agent') {
                            setPairPlate(trucks[0]?.plate_number || '');
                          } else {
                            setPairPlate('');
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white text-xs font-semibold"
                      >
                        <option value="driver_agent">Delivery Phone</option>
                        <option value="manager_viewer">Manager / Viewer</option>
                        <option value="staff_encoder">Dispatcher / Staff</option>
                        <option value="site_admin">Site Admin</option>
                      </select>
                      <select
                        required
                        value={pairUserId}
                        onChange={(e) => setPairUserId(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white text-xs"
                      >
                        <option value="">Select Account…</option>
                        {usersForPhoneRole(pairRole).map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.full_name}
                          </option>
                        ))}
                      </select>
                      {pairRole === 'driver_agent' ? (
                        <select
                          value={pairPlate}
                          onChange={(e) => setPairPlate(e.target.value)}
                          className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white text-xs font-mono"
                        >
                          <option value="">Personal / No Truck</option>
                          {trucks.map((t) => (
                            <option key={t.id} value={t.plate_number}>
                              {t.plate_number}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          disabled
                          value="Personal phone (Opt-In)"
                          className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-[#eef3f6] text-xs text-[#64748b]"
                        />
                      )}
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          required
                          value={pairLabel}
                          onChange={(e) => setPairLabel(e.target.value)}
                          placeholder="Phone label (e.g. Samsung A15)"
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white text-xs"
                        />
                        <button
                          type="submit"
                          className="px-3 py-1.5 rounded-lg bg-[#0f766e] text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    </form>
                  )}

                  {devices.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[#5b6e7d]">
                      No phones registered yet. Use the quick pairing form above or click Register Phone.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#eef3f6]">
                      {devices.map((d) => {
                        const isDeliveryDev = d.role === 'driver_agent';
                        return (
                          <div
                            key={d.id}
                            className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div>
                              <div className="font-semibold text-[#0f172a]">
                                {d.device_label}
                                {isDeliveryDev && d.truck_plate ? ` · ${d.truck_plate}` : ''}
                                {d.status !== 'active' && (
                                  <span className="ml-1.5 text-[10px] font-mono uppercase text-[#dc2626]">
                                    {d.status}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[#5b6e7d]">
                                {d.user_name} ·{' '}
                                {d.is_sharing_live ? 'Sharing Live GPS' : 'Standby'}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {d.status === 'active' && d.zero_login_token && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setQrDeviceTarget(d)}
                                    className="px-2 py-1 rounded border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] text-[11px] font-semibold text-[#075fc5] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <QrCode className="w-3 h-3" /> QR / Send
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const link = `${window.location.origin}/?app=mobile&device_token=${encodeURIComponent(
                                        d.zero_login_token!
                                      )}`;
                                      try {
                                        await navigator.clipboard.writeText(link);
                                        notify(
                                          `Copied Auto-Auth link for ${d.device_label}.`
                                        );
                                      } catch {
                                        notify(`Token: ${d.zero_login_token}`);
                                      }
                                    }}
                                    className="px-2 py-1 rounded border border-[#cce7d2] bg-[#eaf7ef] text-[11px] font-semibold text-[#0f766e] cursor-pointer"
                                  >
                                    Copy Link
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      apiDownloadFile(
                                        `/api/mobile/native-project.zip?device_id=${d.id}`,
                                        `mgtrack-${(d.truck_plate || d.device_label || 'unit')
                                          .toLowerCase()
                                          .replace(/[^a-z0-9]+/g, '-')}-apk-kit.zip`
                                      ).catch((err: unknown) => {
                                        notify(
                                          err instanceof Error
                                            ? err.message
                                            : 'Unable to download APK kit.',
                                          'error'
                                        );
                                      })
                                    }
                                    className="px-2 py-1 rounded border border-[#dce5ea] text-[11px] font-semibold text-[#12334b] cursor-pointer"
                                  >
                                    APK Kit (.zip)
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRotateDeviceToken(d)}
                                    className="px-2 py-1 rounded border border-[#fde68a] bg-[#fffbeb] text-[11px] font-semibold text-[#b45309] inline-flex items-center gap-1 cursor-pointer"
                                    title="Generate a fresh link and disable old ones"
                                  >
                                    <KeyRound className="w-3 h-3" /> New Link
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDevice(d);
                                  setEdLabel(d.device_label);
                                  setEdUserId(String(d.user_id));
                                  setEdUserName(d.user_name);
                                  setEdPlate(d.role === 'driver_agent' ? d.truck_plate || '' : '');
                                  setEdUnitLabel(
                                    d.role === 'driver_agent' ? d.unit_label || '' : ''
                                  );
                                  setEdRole(d.role);
                                  setEdStatus(d.status);
                                }}
                                className="px-2 py-1 rounded border border-[#dce5ea] text-[11px] font-semibold text-[#475569] cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/api/devices/${d.id}/revoke`, {
                                      method: 'POST',
                                    });
                                    await loadAdminAccess();
                                    notify(
                                      d.status === 'active'
                                        ? `Revoked "${d.device_label}".`
                                        : `Restored "${d.device_label}".`
                                    );
                                  } catch (err: unknown) {
                                    notify(
                                      err instanceof Error
                                        ? err.message
                                        : 'Unable to update device status.',
                                      'error'
                                    );
                                  }
                                }}
                                className={`px-2 py-1 rounded border text-[11px] font-semibold cursor-pointer ${
                                  d.status === 'active'
                                    ? 'border-[#efc5c1] text-[#dc2626]'
                                    : 'border-[#cce7d2] text-[#0f766e]'
                                }`}
                              >
                                {d.status === 'active' ? 'Revoke' : 'Restore'}
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete device ${d.device_label}`}
                                onClick={() =>
                                  setConfirmDialog({
                                    title: 'Delete Registered Phone',
                                    message: `Remove "${d.device_label}" (${
                                      d.truck_plate || d.user_name
                                    })?`,
                                    onConfirm: async () => {
                                      await apiFetch(`/api/devices/${d.id}`, { method: 'DELETE' });
                                      await loadAdminAccess();
                                      notify(`Deleted "${d.device_label}".`);
                                    },
                                  })
                                }
                                className="p-1 rounded border border-[#efc5c1] text-[#dc2626] cursor-pointer"
                                title="Delete device"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tab 5: Team & Settings */}
      {subTab === 'team' && isAdmin && (
        <TeamSettingsPanel
          currentUser={user}
          users={users}
          managementPhone={managementPhone}
          setManagementPhone={setManagementPhone}
          supervisorPinConfigured={supervisorPinConfigured}
          setSupervisorPinConfigured={setSupervisorPinConfigured}
          onReloadAdminAccess={loadAdminAccess}
          onCurrentUserUpdated={onCurrentUserUpdated}
          onConfirm={setConfirmDialog}
          notify={notify}
        />
      )}

      {/* Modal: Edit Paired Device */}
      {editingDevice && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveDeviceEdit}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-md w-full p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">Edit Registered Phone</h3>
              <button
                type="button"
                aria-label="Close Edit Device modal"
                onClick={() => setEditingDevice(null)}
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Phone Label
              </label>
              <input
                type="text"
                required
                value={edLabel}
                onChange={(e) => setEdLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Role
                </label>
                <select
                  value={edRole}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    setEdRole(nextRole);
                    const pool = usersForPhoneRole(nextRole);
                    const picked = pool[0];
                    setEdUserId(picked ? String(picked.id) : '');
                    setEdUserName(picked?.full_name || '');
                    if (nextRole === 'driver_agent') {
                      setEdPlate((prev) => prev || trucks[0]?.plate_number || '');
                    } else {
                      setEdPlate('');
                      setEdUnitLabel('');
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
                >
                  <option value="driver_agent">Delivery Phone</option>
                  <option value="manager_viewer">Manager / Viewer</option>
                  <option value="staff_encoder">Dispatcher / Staff</option>
                  <option value="site_admin">Site Admin</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Assigned Account
                </label>
                <select
                  required
                  value={edUserId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEdUserId(val);
                    const picked = users.find((u) => String(u.id) === val);
                    if (picked) setEdUserName(picked.full_name);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
                >
                  <option value="">Select Account…</option>
                  {usersForPhoneRole(edRole).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name} (@{u.username})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {edRole === 'driver_agent' && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                    Truck Plate (Optional)
                  </label>
                  <select
                    value={edPlate}
                    onChange={(e) => setEdPlate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                  >
                    <option value="">Personal / No Truck</option>
                    {trucks.map((t) => (
                      <option key={t.id} value={t.plate_number}>
                        {t.plate_number}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                    Unit Label
                  </label>
                  <input
                    type="text"
                    value={edUnitLabel}
                    onChange={(e) => setEdUnitLabel(e.target.value)}
                    placeholder="e.g. Truck 6"
                    className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
                  />
                </div>
              </div>
            )}
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Status</label>
              <select
                value={edStatus}
                onChange={(e) => setEdStatus(e.target.value as 'active' | 'revoked')}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              >
                <option value="active">Active</option>
                <option value="revoked">Revoked</option>
              </select>
            </div>
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
            >
              Save Changes
            </button>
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
                    notify(err instanceof Error ? err.message : 'Action failed.', 'error');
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

      {qrDeviceTarget && qrDeviceTarget.zero_login_token && (
        <SendToPhoneModal
          title="Scan QR to Install & Pair Phone"
          phoneLabel={qrDeviceTarget.device_label}
          crewName={qrDeviceTarget.user_name}
          truckPlate={qrDeviceTarget.truck_plate}
          deviceId={qrDeviceTarget.id}
          autoAuthUrl={`${window.location.origin}/?app=mobile&device_token=${encodeURIComponent(
            qrDeviceTarget.zero_login_token
          )}`}
          onClose={() => setQrDeviceTarget(null)}
          onNotify={(msg) => notify(msg)}
        />
      )}

      <FloatingToast toast={toast} onDismiss={dismiss} />
    </div>
  );
};
