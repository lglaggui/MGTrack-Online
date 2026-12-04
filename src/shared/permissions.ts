import type { AdminRoleKind, User, UserRole } from './types';

export type PermissionKey =
  | 'can_view_live_map'
  | 'can_manage_dispatch'
  | 'can_edit_directory_fleet'
  | 'can_export_reports'
  | 'can_share_live_links'
  | 'can_toggle_own_tracking'
  | 'can_manage_devices_users'
  | 'can_run_maintenance';

export type UserPermissions = Record<PermissionKey, boolean>;

export interface PermissionDefinition {
  key: PermissionKey;
  label: string;
  description: string;
  category: 'Operations' | 'Data & Reports' | 'Administration';
}

export const PERMISSION_KEYS: PermissionKey[] = [
  'can_view_live_map',
  'can_manage_dispatch',
  'can_edit_directory_fleet',
  'can_export_reports',
  'can_share_live_links',
  'can_toggle_own_tracking',
  'can_manage_devices_users',
  'can_run_maintenance',
];

export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  {
    key: 'can_view_live_map',
    label: 'Live Map & Fleet Tracking',
    description: 'View real-time truck positions, geofences, and traffic analytics.',
    category: 'Operations',
  },
  {
    key: 'can_manage_dispatch',
    label: 'Dispatch & Stop Scheduling',
    description: 'Assign delivery stops, edit stop order, and run AI Route Optimizer.',
    category: 'Operations',
  },
  {
    key: 'can_edit_directory_fleet',
    label: 'Directory, Geofences & Fleet',
    description: 'Add or edit customers, geofence pins, trucks, crew, and routes.',
    category: 'Operations',
  },
  {
    key: 'can_toggle_own_tracking',
    label: 'Mobile Opt-In / GPS Sharing',
    description: 'Register your phone and share live GPS location or offline breadcrumbs from the mobile app.',
    category: 'Operations',
  },
  {
    key: 'can_export_reports',
    label: 'Daily Reports & CSV Exports',
    description: 'Access trip summaries, fleet leaderboard, and download CSV spreadsheets.',
    category: 'Data & Reports',
  },
  {
    key: 'can_share_live_links',
    label: 'Customer Live Share Links',
    description: 'Create and revoke temporary public tracking URLs for customers.',
    category: 'Data & Reports',
  },
  {
    key: 'can_manage_devices_users',
    label: 'User Roles, Permissions & Devices',
    description: 'Reassign usertypes/admin roles, toggle permissions, and pair or revoke phones.',
    category: 'Administration',
  },
  {
    key: 'can_run_maintenance',
    label: 'System Maintenance & Snapshots',
    description: 'Purge old GPS history, kick non-admin sessions, and export database snapshots.',
    category: 'Administration',
  },
];

export function getDefaultPermissionsForRole(
  role: UserRole,
  adminKind?: AdminRoleKind | null
): UserPermissions {
  if (role === 'site_admin') {
    const kind: AdminRoleKind = adminKind || 'super_admin';
    if (kind === 'super_admin') {
      return {
        can_view_live_map: true,
        can_manage_dispatch: true,
        can_edit_directory_fleet: true,
        can_export_reports: true,
        can_share_live_links: true,
        can_toggle_own_tracking: true,
        can_manage_devices_users: true,
        can_run_maintenance: true,
      };
    }
    if (kind === 'access_admin') {
      return {
        can_view_live_map: true,
        can_manage_dispatch: true,
        can_edit_directory_fleet: true,
        can_export_reports: true,
        can_share_live_links: true,
        can_toggle_own_tracking: true,
        can_manage_devices_users: true,
        can_run_maintenance: false,
      };
    }
    if (kind === 'fleet_admin') {
      return {
        can_view_live_map: true,
        can_manage_dispatch: true,
        can_edit_directory_fleet: true,
        can_export_reports: true,
        can_share_live_links: true,
        can_toggle_own_tracking: true,
        can_manage_devices_users: false,
        can_run_maintenance: false,
      };
    }
    // plant_admin
    return {
      can_view_live_map: true,
      can_manage_dispatch: true,
      can_edit_directory_fleet: true,
      can_export_reports: true,
      can_share_live_links: true,
      can_toggle_own_tracking: true,
      can_manage_devices_users: false,
      can_run_maintenance: false,
    };
  }

  if (role === 'staff_encoder') {
    return {
      can_view_live_map: true,
      can_manage_dispatch: true,
      can_edit_directory_fleet: true,
      can_export_reports: true,
      can_share_live_links: true,
      can_toggle_own_tracking: true,
      can_manage_devices_users: false,
      can_run_maintenance: false,
    };
  }

  if (role === 'manager_viewer') {
    return {
      can_view_live_map: true,
      can_manage_dispatch: false,
      can_edit_directory_fleet: false,
      can_export_reports: true,
      can_share_live_links: false,
      can_toggle_own_tracking: true,
      can_manage_devices_users: false,
      can_run_maintenance: false,
    };
  }

  // driver_agent
  return {
    can_view_live_map: false,
    can_manage_dispatch: false,
    can_edit_directory_fleet: false,
    can_export_reports: false,
    can_share_live_links: false,
    can_toggle_own_tracking: true,
    can_manage_devices_users: false,
    can_run_maintenance: false,
  };
}

export function resolveUserPermissions(
  role: UserRole,
  adminKind?: AdminRoleKind | null,
  custom?: Partial<UserPermissions> | null
): UserPermissions {
  const base = getDefaultPermissionsForRole(role, adminKind);
  if (!custom || typeof custom !== 'object') return base;
  const merged: UserPermissions = { ...base };
  for (const key of PERMISSION_KEYS) {
    if (typeof custom[key] === 'boolean') {
      merged[key] = custom[key] as boolean;
    }
  }
  return merged;
}

export function sanitizePermissionPatch(
  raw: unknown
): Partial<UserPermissions> | null {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return null;
  const out: Partial<UserPermissions> = {};
  const obj = raw as Record<string, unknown>;
  for (const key of PERMISSION_KEYS) {
    if (typeof obj[key] === 'boolean') {
      out[key] = obj[key] as boolean;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function hasUserPermission(
  user: Pick<User, 'role' | 'admin_kind' | 'permissions'> | null | undefined,
  key: PermissionKey
): boolean {
  if (!user) return false;
  const resolved = resolveUserPermissions(user.role, user.admin_kind, user.permissions);
  return Boolean(resolved[key]);
}
