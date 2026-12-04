import React, { useRef, useState } from 'react';
import { Camera, Search, Shield, Trash2, Upload, Users, X } from 'lucide-react';
import { apiFetch } from '../client/api';
import { UserAvatar, compressAvatarImage } from './UserAvatar';
import type { User, UserRole } from '../shared/types';

const ROLE_LABELS: Record<UserRole, string> = {
  driver_agent: 'Driver / Agent',
  staff_encoder: 'Dispatcher / Staff',
  manager_viewer: 'Viewer / Manager',
  site_admin: 'Site Admin',
};

interface TeamSettingsPanelProps {
  currentUser: User;
  users: User[];
  managementPhone: string;
  setManagementPhone: (v: string) => void;
  supervisorPinConfigured: boolean;
  setSupervisorPinConfigured: (v: boolean) => void;
  onReloadAdminAccess: () => Promise<void>;
  onCurrentUserUpdated?: (user: User) => void;
  onConfirm: (opts: { title: string; message: string; onConfirm: () => Promise<void> }) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const TeamSettingsPanel: React.FC<TeamSettingsPanelProps> = ({
  currentUser,
  users,
  managementPhone,
  setManagementPhone,
  supervisorPinConfigured,
  setSupervisorPinConfigured,
  onReloadAdminAccess,
  onCurrentUserUpdated,
  onConfirm,
  notify,
}) => {
  const isSuperAdmin =
    currentUser.role === 'site_admin' &&
    (!currentUser.admin_kind || currentUser.admin_kind === 'super_admin');

  // Add account state
  const [newUserFull, setNewUserFull] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('driver_agent');

  // Filter users
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | UserRole>('all');

  // Hotline & PIN
  const [newSupervisorPin, setNewSupervisorPin] = useState('');

  // Edit User modal
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [euFullName, setEuFullName] = useState('');
  const [euUsername, setEuUsername] = useState('');
  const [euEmail, setEuEmail] = useState('');
  const [euPhone, setEuPhone] = useState('');
  const [euRole, setEuRole] = useState<UserRole>('driver_agent');
  const [euStatus, setEuStatus] = useState<'active' | 'inactive'>('active');
  const [euPassword, setEuPassword] = useState('');
  const [euAvatar, setEuAvatar] = useState<string | null>(null);
  const [euUploading, setEuUploading] = useState(false);
  const euFileInputRef = useRef<HTMLInputElement | null>(null);
  const euCameraInputRef = useRef<HTMLInputElement | null>(null);

  const openEditUser = (u: User) => {
    setEditingUser(u);
    setEuFullName(u.full_name);
    setEuUsername(u.username);
    setEuEmail(u.email || '');
    setEuPhone(u.phone || '');
    setEuRole(u.role);
    setEuStatus(u.status === 'inactive' ? 'inactive' : 'active');
    setEuPassword('');
    setEuAvatar(u.avatar_photo || null);
  };

  const handleAdminUserAvatarPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setEuUploading(true);
    try {
      const compressed = await compressAvatarImage(file);
      setEuAvatar(compressed);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to process photo.', 'error');
    } finally {
      setEuUploading(false);
    }
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    try {
      const payload: Record<string, unknown> = {
        full_name: euFullName.trim(),
        username: euUsername.trim(),
        email: euEmail.trim() || null,
        phone: euPhone.trim() || null,
        role: euRole,
        admin_kind:
          euRole === 'site_admin'
            ? editingUser.admin_kind || 'plant_admin'
            : null,
        status: euStatus,
        avatar_photo: euAvatar,
      };
      if (euPassword.trim().length > 0) {
        payload.password = euPassword;
      }
      const res = await apiFetch<{ ok: boolean; user: User }>(`/api/users/${editingUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setEditingUser(null);
      await onReloadAdminAccess();
      if (res.user.id === currentUser.id && onCurrentUserUpdated) {
        onCurrentUserUpdated(res.user);
      }
      notify(`Updated account "${res.user.full_name}".`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update user.', 'error');
    }
  };

  const handleInlineRoleChange = async (target: User, nextRole: UserRole) => {
    try {
      const res = await apiFetch<{ ok: boolean; user: User }>(`/api/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          role: nextRole,
          admin_kind:
            nextRole === 'site_admin' ? target.admin_kind || 'plant_admin' : null,
        }),
      });
      await onReloadAdminAccess();
      if (res.user.id === currentUser.id && onCurrentUserUpdated) {
        onCurrentUserUpdated(res.user);
      }
      notify(`Updated ${res.user.full_name} to ${ROLE_LABELS[nextRole]}.`);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Unable to update role.', 'error');
    }
  };

  const filteredUsers = users.filter((u) => {
    if (userRoleFilter !== 'all' && u.role !== userRoleFilter) return false;
    const term = userSearch.trim().toLowerCase();
    if (!term) return true;
    return (
      u.full_name.toLowerCase().includes(term) ||
      u.username.toLowerCase().includes(term)
    );
  });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        {/* Team Accounts */}
        <div className="lg:col-span-2 bg-white border border-[#dce5ea] rounded-xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#0f172a] flex items-center gap-1.5">
              <Users className="w-4 h-4 text-[#0f766e]" /> Team Accounts ({users.length})
            </h3>
            <span className="text-xs text-[#5b6e7d]">
              Manage who can sign in as Driver, Staff, Viewer, or Admin
            </span>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiFetch('/api/users', {
                  method: 'POST',
                  body: JSON.stringify({
                    full_name: newUserFull,
                    username: newUsername,
                    password: newUserPass,
                    role: newUserRole,
                    admin_kind: newUserRole === 'site_admin' ? 'plant_admin' : null,
                  }),
                });
                setNewUserFull('');
                setNewUsername('');
                setNewUserPass('');
                await onReloadAdminAccess();
                notify('Account created.');
              } catch (err: unknown) {
                notify(err instanceof Error ? err.message : 'Unable to create account.', 'error');
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2 p-3 rounded-lg bg-[#f8fafb] border border-[#eef3f6]"
          >
            <input
              type="text"
              required
              placeholder="Full name"
              value={newUserFull}
              onChange={(e) => setNewUserFull(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white text-xs"
            />
            <input
              type="text"
              required
              placeholder="Username"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white text-xs"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Password (6+ chars)"
              value={newUserPass}
              onChange={(e) => setNewUserPass(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white text-xs"
            />
            <select
              value={newUserRole}
              onChange={(e) => setNewUserRole(e.target.value as UserRole)}
              className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] bg-white text-xs font-semibold"
            >
              <option value="driver_agent">Driver / Agent</option>
              <option value="staff_encoder">Dispatcher / Staff</option>
              <option value="manager_viewer">Viewer / Manager</option>
              <option value="site_admin">Site Admin</option>
            </select>
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              + Add Account
            </button>
          </form>

          {/* Search & Role Filter */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search team members…"
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1 bg-[#f1f5f8] p-0.5 rounded-lg text-[11px]">
              {(
                [
                  ['all', 'All'],
                  ['driver_agent', 'Drivers'],
                  ['staff_encoder', 'Staff'],
                  ['manager_viewer', 'Viewers'],
                  ['site_admin', 'Admins'],
                ] as const
              ).map(([rk, label]) => (
                <button
                  key={rk}
                  type="button"
                  onClick={() => setUserRoleFilter(rk)}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer whitespace-nowrap ${
                    userRoleFilter === rk
                      ? 'bg-white text-[#12334b] shadow-sm'
                      : 'text-[#5b6e7d] hover:text-[#0f172a]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-[#eef3f6] max-h-[520px] overflow-y-auto">
            {filteredUsers.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#5b6e7d]">
                No team accounts match your filter.
              </div>
            ) : (
              filteredUsers.map((u) => {
                const targetIsSuper =
                  u.role === 'site_admin' && (!u.admin_kind || u.admin_kind === 'super_admin');
                const lockedForActor = targetIsSuper && !isSuperAdmin;
                return (
                  <div
                    key={u.id}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <UserAvatar user={u} sizeClass="w-8 h-8 text-xs" />
                      <div className="min-w-0">
                        <div className="font-semibold text-[#0f172a] truncate">
                          {u.full_name}{' '}
                          <span className="font-mono text-[11px] text-[#5b6e7d]">
                            @{u.username}
                          </span>
                          {u.status !== 'active' && (
                            <span className="ml-1.5 font-mono text-[10px] uppercase text-[#dc2626]">
                              {u.status}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#5b6e7d] truncate">
                          {ROLE_LABELS[u.role]}
                          {u.last_login_at
                            ? ` · Last seen ${u.last_login_at.slice(0, 10)}`
                            : ' · Not logged in yet'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <select
                        value={u.role}
                        disabled={lockedForActor}
                        aria-label={`Role for ${u.full_name}`}
                        onChange={(e) => handleInlineRoleChange(u, e.target.value as UserRole)}
                        className="px-2 py-1 rounded border border-[#dce5ea] bg-[#f8fafb] text-[11px] font-semibold text-[#12334b] disabled:opacity-50 cursor-pointer"
                      >
                        <option value="driver_agent">Driver / Agent</option>
                        <option value="staff_encoder">Dispatcher / Staff</option>
                        <option value="manager_viewer">Viewer / Manager</option>
                        <option value="site_admin">Site Admin</option>
                      </select>
                      <button
                        type="button"
                        disabled={u.id === currentUser.id || lockedForActor}
                        onClick={async () => {
                          try {
                            await apiFetch(`/api/users/${u.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({
                                status: u.status === 'active' ? 'inactive' : 'active',
                              }),
                            });
                            await onReloadAdminAccess();
                          } catch (err: unknown) {
                            notify(
                              err instanceof Error ? err.message : 'Unable to update status.',
                              'error'
                            );
                          }
                        }}
                        className={`px-2 py-1 rounded border text-[11px] font-semibold cursor-pointer disabled:opacity-40 ${
                          u.status === 'active'
                            ? 'border-[#dce5ea] text-[#5b6e7d]'
                            : 'border-[#cce7d2] text-[#0f766e]'
                        }`}
                      >
                        {u.status === 'active' ? 'Disable' : 'Approve'}
                      </button>
                      <button
                        type="button"
                        disabled={lockedForActor}
                        onClick={() => openEditUser(u)}
                        className="px-2 py-1 rounded border border-[#dce5ea] text-[11px] font-semibold text-[#075fc5] cursor-pointer disabled:opacity-40"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={u.id === currentUser.id || lockedForActor}
                        onClick={() =>
                          onConfirm({
                            title: 'Delete Team Account',
                            message: `Permanently delete "${u.full_name}" (@${u.username})?`,
                            onConfirm: async () => {
                              await apiFetch(`/api/users/${u.id}`, { method: 'DELETE' });
                              await onReloadAdminAccess();
                              notify(`Deleted user "${u.full_name}".`);
                            },
                          })
                        }
                        className="p-1.5 rounded border border-[#efc5c1] text-[#dc2626] cursor-pointer disabled:opacity-35"
                        title={u.id === currentUser.id ? 'Cannot delete own account' : 'Delete user'}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Dispatch Hotline & Shift Lock PIN */}
        <div className="bg-white border border-[#dce5ea] rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#0f172a] flex items-center gap-1.5">
              <Shield className="w-4 h-4 text-[#0f766e]" /> Hotline &amp; Shift Lock PIN
            </h3>
          </div>
          <p className="text-xs text-[#5b6e7d]">
            Shown on driver phones for quick office calls and optional supervisor PIN lock on tracking toggles.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const res = await apiFetch<{
                  management_phone: string;
                  supervisor_pin_configured: boolean;
                }>('/api/security/settings', {
                  method: 'PATCH',
                  body: JSON.stringify({
                    management_phone: managementPhone.trim(),
                    supervisor_pin: newSupervisorPin.trim() || undefined,
                  }),
                });
                setManagementPhone(res.management_phone);
                setSupervisorPinConfigured(res.supervisor_pin_configured);
                setNewSupervisorPin('');
                await onReloadAdminAccess();
                notify('Hotline & Shift Lock settings saved.');
              } catch (err: unknown) {
                notify(
                  err instanceof Error ? err.message : 'Unable to save settings.',
                  'error'
                );
              }
            }}
            className="space-y-3"
          >
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Dispatch / Office Hotline
              </label>
              <input
                type="text"
                required
                value={managementPhone}
                onChange={(e) => setManagementPhone(e.target.value)}
                placeholder="+63 917 555 0100"
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                {supervisorPinConfigured
                  ? 'New Supervisor PIN (leave blank to keep)'
                  : 'Supervisor Shift Lock PIN (optional)'}
              </label>
              <input
                type="password"
                value={newSupervisorPin}
                onChange={(e) => setNewSupervisorPin(e.target.value)}
                placeholder="4–12 characters"
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
              />
              <div className="mt-1 text-[11px] text-[#5b6e7d]">
                Status: {supervisorPinConfigured ? 'PIN active' : 'No PIN set'}
              </div>
            </div>
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-semibold cursor-pointer"
            >
              Save Settings
            </button>
          </form>
        </div>
      </div>

      {/* Modal: Edit User Account */}
      {editingUser && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveUserEdit}
            className="bg-white border border-[#dce5ea] rounded-2xl max-w-md w-full p-5 space-y-3 shadow-xl my-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#0f172a]">
                Edit Account · @{editingUser.username}
              </h3>
              <button
                type="button"
                aria-label="Close Edit User modal"
                onClick={() => setEditingUser(null)}
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3.5 p-3 rounded-xl bg-[#f8fafb] border border-[#eef3f6]">
              <UserAvatar
                user={{ full_name: euFullName || editingUser.full_name, avatar_photo: euAvatar }}
                sizeClass="w-14 h-14 text-base"
              />
              <div className="flex-1 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={euUploading}
                  onClick={() => euFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#dce5ea] text-xs font-semibold text-[#0f172a] cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-[#0f766e]" />
                  {euUploading ? 'Processing…' : 'Upload Photo'}
                </button>
                <button
                  type="button"
                  disabled={euUploading}
                  onClick={() => euCameraInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#dce5ea] text-xs font-semibold text-[#0f172a] cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5 text-[#075fc5]" /> Camera
                </button>
                {euAvatar && (
                  <button
                    type="button"
                    onClick={() => setEuAvatar(null)}
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[#efc5c1] text-xs font-semibold text-[#dc2626] cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" /> Remove
                  </button>
                )}
                <input
                  ref={euFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleAdminUserAvatarPick}
                  className="hidden"
                />
                <input
                  ref={euCameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="user"
                  onChange={handleAdminUserAvatarPick}
                  className="hidden"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={euFullName}
                  onChange={(e) => setEuFullName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Username
                </label>
                <input
                  type="text"
                  required
                  value={euUsername}
                  onChange={(e) => setEuUsername(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Email</label>
                <input
                  type="email"
                  value={euEmail}
                  onChange={(e) => setEuEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Phone</label>
                <input
                  type="text"
                  value={euPhone}
                  onChange={(e) => setEuPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Role</label>
                <select
                  value={euRole}
                  onChange={(e) => setEuRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
                >
                  <option value="driver_agent">Driver / Agent</option>
                  <option value="staff_encoder">Dispatcher / Staff</option>
                  <option value="manager_viewer">Viewer / Manager</option>
                  <option value="site_admin">Site Admin</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">Status</label>
                <select
                  value={euStatus}
                  disabled={editingUser.id === currentUser.id}
                  onChange={(e) => setEuStatus(e.target.value as 'active' | 'inactive')}
                  className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs disabled:opacity-50"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Disabled</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Reset Password (leave blank to keep current)
              </label>
              <input
                type="password"
                minLength={6}
                value={euPassword}
                onChange={(e) => setEuPassword(e.target.value)}
                placeholder="New password (6+ chars)"
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={euUploading}
              className="w-full py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold cursor-pointer"
            >
              Save Account Changes
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
