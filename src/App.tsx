import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  Check,
  ClipboardList,
  Compass,
  Database,
  Feather,
  FileBarChart2,
  HelpCircle,
  Lock,
  LogOut,
  Map as MapIcon,
  Monitor,
  Search,
  Smartphone,
  Tablet,
  Truck,
  WifiOff,
  X,
} from 'lucide-react';
import { ApiError, apiFetch, connectTrackingWs, setSessionToken } from './client/api';
import {
  DISPLAY_PROFILE_OPTIONS,
  useDisplayMode,
  type DisplayProfile,
} from './client/displayMode';
import { useLiteMode } from './client/liteMode';
import { FloatingToast, useFloatingToast } from './components/FloatingToast';
import {
  clearOfflineSessionProfile,
  getOfflineSessionProfile,
  getSmartSyncPolicy,
  getTotalUnsyncedOfflineStats,
  OFFLINE_QUEUE_EVENT,
  saveOfflineSessionProfile,
} from './client/offlineRouteDb';
import type { MapFocusRequest } from './components/LiveMapPage';
import { PWAInstallButton } from './components/PWAInstallButton';
import { UserAvatar } from './components/UserAvatar';
import { hasUserPermission } from './shared/permissions';
import type { AdminRoleKind, Device, GlobalSearchResult, User } from './shared/types';

const AuthGate = lazy(() =>
  import('./components/AuthGate').then((m) => ({ default: m.AuthGate }))
);
const HelpFaqModal = lazy(() =>
  import('./components/HelpFaqModal').then((m) => ({ default: m.HelpFaqModal }))
);
const ProfileModal = lazy(() =>
  import('./components/ProfileModal').then((m) => ({ default: m.ProfileModal }))
);

const loadLiveMapPage = () => import('./components/LiveMapPage');
const loadDispatchStopsPage = () => import('./components/DispatchStopsPage');
const loadDailyReportsPage = () => import('./components/DailyReportsPage');
const loadDirectoryFleetPage = () => import('./components/DirectoryFleetPage');
const loadMobileTrackerPage = () => import('./components/MobileTrackerPage');

const LiveMapPage = lazy(() =>
  loadLiveMapPage().then((m) => ({ default: m.LiveMapPage }))
);
const DispatchStopsPage = lazy(() =>
  loadDispatchStopsPage().then((m) => ({ default: m.DispatchStopsPage }))
);
const DailyReportsPage = lazy(() =>
  loadDailyReportsPage().then((m) => ({ default: m.DailyReportsPage }))
);
const DirectoryFleetPage = lazy(() =>
  loadDirectoryFleetPage().then((m) => ({ default: m.DirectoryFleetPage }))
);
const MobileTrackerPage = lazy(() =>
  loadMobileTrackerPage().then((m) => ({ default: m.MobileTrackerPage }))
);
const PublicShareView = lazy(() =>
  import('./components/PublicShareView').then((m) => ({ default: m.PublicShareView }))
);

type WebTab = 'map' | 'dispatch' | 'reports' | 'directory' | 'mobile';

function prefetchTabModule(tabId: WebTab): void {
  if (typeof navigator === 'undefined') return;
  const conn = (
    navigator as unknown as {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (conn?.saveData) return;
  if (conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') return;
  if (typeof window !== 'undefined' && window.innerWidth < 768) return;

  if (tabId === 'map') void loadLiveMapPage();
  else if (tabId === 'dispatch') void loadDispatchStopsPage();
  else if (tabId === 'reports') void loadDailyReportsPage();
  else if (tabId === 'directory') void loadDirectoryFleetPage();
  else if (tabId === 'mobile') void loadMobileTrackerPage();
}

const ADMIN_SUBROLE_LABELS: Record<AdminRoleKind, string> = {
  super_admin: 'Super Admin',
  fleet_admin: 'Fleet & Ops Admin',
  access_admin: 'Access & Device Admin',
  plant_admin: 'Plant Dispatch Admin',
};

function formatUserBadgeLabel(user: User): string {
  if (user.role === 'site_admin') {
    const kind = user.admin_kind || 'super_admin';
    return ADMIN_SUBROLE_LABELS[kind] || 'Site Admin';
  }
  if (user.role === 'staff_encoder') return 'Staff / Encoder';
  if (user.role === 'manager_viewer') return 'Manager / Viewer';
  return 'Driver / Agent';
}

export default function App() {
  const [liteMode, toggleLiteMode] = useLiteMode();
  const { displayProfile, setProfile, wallboardFullscreen, setWallboard } = useDisplayMode();
  const { toast, notify, dismiss } = useFloatingToast(4500);
  const [user, setUser] = useState<User | null>(null);
  const [cachedDevice, setCachedDevice] = useState<Device | null>(null);
  const [cachedDeviceId, setCachedDeviceId] = useState<number | null>(null);
  const cachedDeviceIdRef = useRef<number | null>(null);
  cachedDeviceIdRef.current = cachedDeviceId;
  const cachedDeviceRef = useRef<Device | null>(null);
  cachedDeviceRef.current = cachedDevice;
  const userRef = useRef<User | null>(null);
  userRef.current = user;

  useEffect(() => {
    const activeUid = userRef.current?.id;
    if (!activeUid) return;
    const disconnect = connectTrackingWs((msg) => {
      if (msg.type === 'geofence:event') {
        const ev = msg.event;
        const title = `Geofence ${ev.event_type}: ${ev.geofence_name}`;
        const body = `${ev.truck_plate || ev.driver_name}${ev.dwell_seconds ? ` (${Math.max(1, Math.round(ev.dwell_seconds / 60))}m dwell)` : ''}`;
        notify(`${title} · ${body}`, 'info');
        if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          window.Notification.permission === 'granted'
        ) {
          try {
            new window.Notification(title, { body, tag: `gf-${ev.id}` });
          } catch {}
        }
      } else if (msg.type === 'alert:created') {
        const al = msg.alert;
        const title = `Alert: ${al.title}`;
        notify(title, al.alert_type === 'low_battery' ? 'error' : 'info');
        if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          window.Notification.permission === 'granted'
        ) {
          try {
            new window.Notification(title, { body: al.details || al.alert_type, tag: `al-${al.id}` });
          } catch {}
        }
      } else if (msg.type === 'pairing:updated') {
        const curUser = userRef.current;
        const curDevId = cachedDeviceIdRef.current;
        if (!curUser) return;
        const matchesThisDevice =
          (curDevId != null && msg.assignment.device_id === curDevId) ||
          (msg.device != null && msg.device.user_id === curUser.id);
        if (matchesThisDevice) {
          const nextUser: User = {
            ...curUser,
            full_name: msg.assignment.crew_name || curUser.full_name,
          };
          const nextDev = msg.device ?? cachedDeviceRef.current;
          setUser(nextUser);
          if (nextDev) {
            setCachedDevice(nextDev);
            setCachedDeviceId(nextDev.id);
          }
          saveOfflineSessionProfile(nextUser, nextDev ?? null).catch(() => {});
          notify(
            `Today's pairing updated: ${msg.assignment.crew_name}${
              msg.assignment.truck_plate ? ` · Truck ${msg.assignment.truck_plate}` : ''
            }`,
            'info'
          );
        }
      }
    });
    return () => {
      disconnect();
    };
  }, [user?.id, notify]);
  const [isOfflineSession, setIsOfflineSession] = useState(false);
  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [unsyncedOffline, setUnsyncedOffline] = useState<{
    total: number;
    actions: number;
    points: number;
  }>({ total: 0, actions: 0, points: 0 });
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [tab, setTab] = useState<WebTab>('map');
  const [focusRequest, setFocusRequest] = useState<MapFocusRequest | null>(null);
  const [requestedMobileView, setRequestedMobileView] = useState<{
    view: 'stops' | 'map' | 'dispatch' | 'sync';
    nonce: number;
  } | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [displayMenuOpen, setDisplayMenuOpen] = useState(false);
  const displayMenuRef = useRef<HTMLDivElement | null>(null);
  const [quickStartDismissed, setQuickStartDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('mgtrack_quickstart_dismissed_v1') === '1';
    } catch {
      return false;
    }
  });

  // Global Quick Search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GlobalSearchResult | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Driver Shift Lock awareness on Sign Out
  const [mobileStatus, setMobileStatus] = useState<{
    trackingEnabled: boolean;
    supervisorPinConfigured: boolean;
    deviceId: number | null;
  }>({ trackingEnabled: true, supervisorPinConfigured: false, deviceId: null });
  const [signOutPinOpen, setSignOutPinOpen] = useState(false);
  const [signOutPin, setSignOutPin] = useState('');
  const [signOutPinError, setSignOutPinError] = useState<string | null>(null);

  const shareToken =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('share')
      : null;
  const mobileEntryRequested =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('app') === 'mobile'
      : false;
  const urlDeviceToken =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('device_token')
      : null;

  useEffect(() => {
    if (shareToken) {
      setCheckingAuth(false);
      return;
    }
    let cancelled = false;

    const syncNativeBridge = (dev: Device | null, devToken: string | null) => {
      try {
        if (!dev || !devToken || typeof window === 'undefined') return;
        const bridge = (
          window as unknown as {
            MgTrackNative?: {
              configureDevice?: (
                apiBaseUrl: string,
                deviceToken: string,
                truckPlate: string,
                wifiOnly: boolean
              ) => void;
              setSmartSyncPolicy?: (policyJson: string) => void;
            };
          }
        ).MgTrackNative;
        const policy = getSmartSyncPolicy();
        const wifiOnly = policy.mode === 'wifi_only' || policy.mode === 'charging_wifi';
        bridge?.configureDevice?.(window.location.origin, devToken, dev.truck_plate || '', wifiOnly);
        bridge?.setSmartSyncPolicy?.(JSON.stringify(policy));
      } catch {
        // Ignore bridge errors on web browsers
      }
    };

    const tryDeviceTokenSession = async (rawTok: string): Promise<boolean> => {
      try {
        const res = await apiFetch<{
          ok: boolean;
          user: User;
          device: Device;
          token: string;
          device_token: string;
        }>('/api/auth/device-session', {
          method: 'POST',
          body: JSON.stringify({ device_token: rawTok }),
        });
        if (cancelled) return true;
        setSessionToken(res.token);
        try {
          window.localStorage.setItem('mgtrack_paired_device_token', res.device_token);
        } catch {}
        const dev = res.device ?? null;
        setUser(res.user);
        setCachedDevice(dev);
        setCachedDeviceId(dev?.id ?? null);
        setIsOfflineSession(false);
        syncNativeBridge(dev, res.device_token);
        setTab(res.user.role === 'driver_agent' || mobileEntryRequested ? 'mobile' : 'map');
        await saveOfflineSessionProfile(res.user, dev);
        return true;
      } catch {
        return false;
      }
    };

    const checkAuth = async () => {
      try {
        if (urlDeviceToken && urlDeviceToken.trim()) {
          try {
            window.localStorage.setItem('mgtrack_paired_device_token', urlDeviceToken.trim());
          } catch {}
          const pairedOk = await tryDeviceTokenSession(urlDeviceToken.trim());
          if (pairedOk) {
            if (typeof window !== 'undefined') {
              const cleanUrl = new URL(window.location.href);
              cleanUrl.searchParams.delete('device_token');
              window.history.replaceState({}, '', cleanUrl.toString());
            }
            return;
          }
        }

        const res = await apiFetch<{ ok: boolean; user: User; device?: Device | null }>(
          '/api/auth/me'
        );
        if (cancelled) return;
        const dev = res.device ?? null;
        setUser(res.user);
        setCachedDevice(dev);
        setCachedDeviceId(dev?.id ?? null);
        setIsOfflineSession(false);
        setTab((prev) =>
          res.user.role === 'driver_agent'
            ? prev === 'reports'
              ? 'reports'
              : 'mobile'
            : res.user.role === 'manager_viewer'
            ? mobileEntryRequested
              ? 'mobile'
              : prev === 'reports' || prev === 'mobile'
              ? prev
              : 'map'
            : mobileEntryRequested && prev === 'map'
            ? 'mobile'
            : prev
        );
        await saveOfflineSessionProfile(res.user, dev);
      } catch (err: unknown) {
        if (cancelled) return;
        const isAuthRejection =
          err instanceof ApiError && (err.status === 401 || err.status === 403);
        let savedDevTok: string | null = null;
        try {
          savedDevTok = window.localStorage.getItem('mgtrack_paired_device_token');
        } catch {}

        if (isAuthRejection && savedDevTok) {
          const rePaired = await tryDeviceTokenSession(savedDevTok);
          if (rePaired) return;
        }

        if (isAuthRejection) {
          await clearOfflineSessionProfile();
          setUser(null);
          setIsOfflineSession(false);
        } else {
          // Offline / network failure: keep the last signed-in driver/staff profile active
          const cached = await getOfflineSessionProfile();
          if (cached) {
            const dev = cached.device ?? null;
            setUser(cached.user);
            setCachedDevice(dev);
            setCachedDeviceId(dev?.id ?? null);
            setIsOfflineSession(true);
            setTab(
              cached.user.role === 'driver_agent'
                ? 'mobile'
                : mobileEntryRequested
                ? 'mobile'
                : 'map'
            );
          } else {
            setUser(null);
          }
        }
      } finally {
        if (!cancelled) setCheckingAuth(false);
      }
    };

    checkAuth();

    const onOnline = () => {
      setIsBrowserOnline(true);
      apiFetch<{ ok: boolean; user: User; device?: Device | null }>('/api/auth/me')
        .then((res) => {
          if (cancelled) return;
          const dev = res.device ?? null;
          setUser(res.user);
          setCachedDevice(dev);
          setCachedDeviceId(dev?.id ?? null);
          setIsOfflineSession(false);
          saveOfflineSessionProfile(res.user, dev);
        })
        .catch(async (err: unknown) => {
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            let savedDevTok: string | null = null;
            try {
              savedDevTok = window.localStorage.getItem('mgtrack_paired_device_token');
            } catch {}
            if (savedDevTok && (await tryDeviceTokenSession(savedDevTok))) return;
            clearOfflineSessionProfile();
            setUser(null);
            setIsOfflineSession(false);
          }
        });
    };
    const onOffline = () => {
      setIsBrowserOnline(false);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [shareToken, mobileEntryRequested, urlDeviceToken]);

  useEffect(() => {
    let active = true;
    const refreshUnsynced = () => {
      getTotalUnsyncedOfflineStats()
        .then((stats) => {
          if (active) setUnsyncedOffline(stats);
        })
        .catch(() => {});
    };

    refreshUnsynced();
    window.addEventListener(OFFLINE_QUEUE_EVENT, refreshUnsynced);
    window.addEventListener('online', refreshUnsynced);
    window.addEventListener('offline', refreshUnsynced);
    window.addEventListener('focus', refreshUnsynced);
    const pollMs = !isBrowserOnline || isOfflineSession ? 4000 : 15000;
    const timer = window.setInterval(refreshUnsynced, pollMs);

    return () => {
      active = false;
      window.removeEventListener(OFFLINE_QUEUE_EVENT, refreshUnsynced);
      window.removeEventListener('online', refreshUnsynced);
      window.removeEventListener('offline', refreshUnsynced);
      window.removeEventListener('focus', refreshUnsynced);
      window.clearInterval(timer);
    };
  }, [isBrowserOnline, isOfflineSession]);

  useEffect(() => {
    if (!user || searchQuery.trim().length < 2) {
      setSearchResults(null);
      return;
    }
    const timer = window.setTimeout(() => {
      apiFetch<{ ok: boolean } & GlobalSearchResult>(
        `/api/search?q=${encodeURIComponent(searchQuery.trim())}`
      )
        .then((res) => {
          setSearchResults(res);
          setSearchOpen(true);
        })
        .catch(() => {});
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchQuery, user]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
      if (displayMenuRef.current && !displayMenuRef.current.contains(e.target as Node)) {
        setDisplayMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setDisplayMenuOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (searchInputRef.current) {
          e.preventDefault();
          searchInputRef.current.focus();
          searchInputRef.current.select();
        }
      } else if (e.key === '/' && !inEditable && searchInputRef.current) {
        e.preventDefault();
        searchInputRef.current.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  if (shareToken) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#f4f7f9] flex items-center justify-center text-xs font-semibold text-[#5b6e7d]">
            Loading shared tracking link…
          </div>
        }
      >
        <PublicShareView
          token={shareToken}
          onBackHome={() => {
            window.history.replaceState({}, '', '/');
            window.location.reload();
          }}
        />
      </Suspense>
    );
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-[#f4f7f9] flex items-center justify-center text-xs font-semibold text-[#5b6e7d]">
        Restoring MGTrack session…
      </div>
    );
  }

  if (!user) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#f4f7f9] flex items-center justify-center text-xs font-semibold text-[#5b6e7d]">
            Loading MGTrack sign-in…
          </div>
        }
      >
        <AuthGate
          onAuthenticated={(u, opts) => {
            setUser(u);
            setIsOfflineSession(false);
            setTab(
              u.role === 'driver_agent'
                ? 'mobile'
                : u.role === 'manager_viewer'
                ? 'map'
                : mobileEntryRequested || opts?.device
                ? 'mobile'
                : 'map'
            );
            if (opts?.device) {
              setCachedDevice(opts.device);
              setCachedDeviceId(opts.device.id);
              saveOfflineSessionProfile(u, opts.device).catch(() => {});
              return;
            }
            apiFetch<{ ok: boolean; user: User; device?: Device | null }>('/api/auth/me')
              .then((res) => {
                const dev = res.user.role === 'manager_viewer' ? null : res.device ?? null;
                setCachedDevice(dev);
                setCachedDeviceId(dev?.id ?? null);
                return saveOfflineSessionProfile(res.user, dev);
              })
              .catch(() => saveOfflineSessionProfile(u, null));
          }}
        />
      </Suspense>
    );
  }

  const performLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    try {
      window.localStorage.removeItem('mgtrack_paired_device_token');
    } catch {}
    await clearOfflineSessionProfile();
    setSignOutPinOpen(false);
    setSignOutPin('');
    setSignOutPinError(null);
    setSessionToken(null);
    setUser(null);
    setCachedDevice(null);
    setCachedDeviceId(null);
    setIsOfflineSession(false);
    setProfileOpen(false);
    setSearchQuery('');
    setSearchResults(null);
  };

  const handleLogout = async () => {
    if (
      user.role === 'driver_agent' &&
      mobileStatus.trackingEnabled &&
      mobileStatus.supervisorPinConfigured
    ) {
      setSignOutPin('');
      setSignOutPinError(null);
      setSignOutPinOpen(true);
      return;
    }
    await performLogout();
  };

  const jumpToTruck = (deviceId: number | null, plate: string) => {
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults(null);
    setTab('map');
    setFocusRequest({
      kind: 'truck',
      id: deviceId ?? undefined,
      plate,
      nonce: Date.now(),
    });
  };

  const jumpToGeofence = (geofenceId: number) => {
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults(null);
    setTab('map');
    setFocusRequest({
      kind: 'geofence',
      id: geofenceId,
      nonce: Date.now(),
    });
  };

  const isDriver = user.role === 'driver_agent';
  const isViewer = user.role === 'manager_viewer';

  const canViewMap = !isDriver && hasUserPermission(user, 'can_view_live_map');
  const canManageDispatch =
    !isDriver && !isViewer && hasUserPermission(user, 'can_manage_dispatch');
  const canViewReports = isDriver || hasUserPermission(user, 'can_export_reports');
  const canAccessDirectory =
    !isDriver &&
    !isViewer &&
    (user.role === 'site_admin' || hasUserPermission(user, 'can_edit_directory_fleet'));

  const navItems: Array<{ id: WebTab; label: string; icon: React.ReactNode }> = isDriver
    ? [
        { id: 'mobile', label: 'My Phone', icon: <Smartphone className="w-4 h-4" /> },
        { id: 'reports', label: 'My Summary', icon: <FileBarChart2 className="w-4 h-4" /> },
      ]
    : isViewer
    ? [
        ...(canViewMap
          ? [{ id: 'map' as WebTab, label: 'Live Map', icon: <MapIcon className="w-4 h-4" /> }]
          : []),
        ...(canViewReports
          ? [{ id: 'reports' as WebTab, label: 'Daily Reports', icon: <FileBarChart2 className="w-4 h-4" /> }]
          : []),
        { id: 'mobile' as WebTab, label: 'Mobile App', icon: <Smartphone className="w-4 h-4" /> },
      ]
    : [
        ...(canViewMap
          ? [{ id: 'map' as WebTab, label: 'Live Map', icon: <MapIcon className="w-4 h-4" /> }]
          : []),
        ...(canManageDispatch
          ? [{ id: 'dispatch' as WebTab, label: 'Dispatch', icon: <ClipboardList className="w-4 h-4" /> }]
          : []),
        ...(canViewReports
          ? [{ id: 'reports' as WebTab, label: 'Daily Reports', icon: <FileBarChart2 className="w-4 h-4" /> }]
          : []),
        ...(canAccessDirectory
          ? [{ id: 'directory' as WebTab, label: 'Directory & Fleet', icon: <Database className="w-4 h-4" /> }]
          : []),
        { id: 'mobile', label: 'Mobile App', icon: <Smartphone className="w-4 h-4" /> },
      ];

  const activeTab: WebTab = navItems.some((item) => item.id === tab)
    ? tab
    : navItems[0]?.id || 'mobile';

  const isOfflineState = !isBrowserOnline || isOfflineSession;

  const hasDropdownResults =
    searchResults &&
    (searchResults.trucks.length > 0 ||
      searchResults.geofences.length > 0 ||
      searchResults.customers.length > 0);

  const isWallboardMap = wallboardFullscreen && activeTab === 'map';

  const displayIcon =
    displayProfile === 'phone' ? (
      <Smartphone className="w-3.5 h-3.5 text-[#5eead4]" />
    ) : displayProfile === 'tablet' ? (
      <Tablet className="w-3.5 h-3.5 text-[#5eead4]" />
    ) : (
      <Monitor className="w-3.5 h-3.5 text-[#5eead4]" />
    );

  const activeDisplayLabel =
    DISPLAY_PROFILE_OPTIONS.find((o) => o.id === displayProfile)?.shortLabel || 'Display';

  return (
    <div className="min-h-screen bg-[#f4f7f9] flex flex-col">
      {/* Clean Single-Row Top Bar (hidden when Live Map is in TV Wallboard fullscreen) */}
      {!isWallboardMap && (
      <header className="sticky top-0 z-40 bg-[#12334b] text-white border-b border-[#0d273b] no-print">
        <div className="mg-app-container max-w-[1680px] mx-auto px-4 h-14 flex items-center justify-between gap-3">
          {/* Zone 1: Brand + 4 Primary Tabs */}
          <div className="flex items-center gap-4 min-w-0">
            <div className="flex items-center gap-2.5 shrink-0">
              <img
                src="/assets/mg-multigas-logo.jpg"
                alt="MGTrack"
                className="w-8 h-8 rounded-lg object-cover border border-white/20"
              />
              <span className="font-extrabold text-sm tracking-tight whitespace-nowrap">
                MGTrack
              </span>
            </div>

            <nav className="hidden md:flex items-center gap-1">
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    onMouseEnter={() => prefetchTabModule(item.id)}
                    onFocus={() => prefetchTabModule(item.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                      active
                        ? 'bg-[#0f766e] text-white'
                        : 'text-slate-200 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {item.icon}
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Zone 2: Global Quick Search (Dispatchers/Admins/Managers) */}
          {!isDriver && (
            <div ref={searchContainerRef} className="relative flex-1 max-w-xs hidden lg:block">
              <Search className="w-3.5 h-3.5 text-slate-300 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onFocus={() => {
                  if (searchQuery.trim().length >= 2 && searchResults) setSearchOpen(true);
                }}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                placeholder="Quick search truck, driver, customer… (/)"
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white/10 border border-white/15 text-xs text-white placeholder:text-slate-300 focus:outline-none focus:bg-white focus:text-[#0f172a] focus:placeholder:text-[#64748b]"
              />
              {searchOpen && searchQuery.trim().length >= 2 && searchResults && (
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-white text-[#0f172a] border border-[#dce5ea] rounded-xl shadow-xl z-[950] max-h-80 overflow-y-auto divide-y divide-[#eef3f6]">
                  {!hasDropdownResults && (
                    <div className="p-3 text-xs text-[#5b6e7d]">No matching trucks or customers.</div>
                  )}
                  {searchResults.trucks.map((t) => (
                    <button
                      key={`tr-${t.plate_number}`}
                      type="button"
                      onClick={() => jumpToTruck(t.device_id, t.plate_number)}
                      className="w-full px-3 py-2 text-left hover:bg-[#f4f7f9] text-xs flex items-center justify-between cursor-pointer"
                    >
                      <span className="font-mono font-bold text-[#12334b] flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5 text-[#0f766e]" />
                        {t.plate_number}
                      </span>
                      <span className="text-[#5b6e7d]">{t.driver_name || 'Fleet Unit'}</span>
                    </button>
                  ))}
                  {searchResults.geofences.map((g) => (
                    <button
                      key={`gf-${g.id}`}
                      type="button"
                      onClick={() => jumpToGeofence(g.id)}
                      className="w-full px-3 py-2 text-left hover:bg-[#f4f7f9] text-xs flex items-center justify-between cursor-pointer"
                    >
                      <span className="font-semibold text-[#0f172a] truncate">{g.name}</span>
                      <span className="text-[11px] font-mono text-[#0f766e] shrink-0 ml-2">
                        Map Pin →
                      </span>
                    </button>
                  ))}
                  {searchResults.customers
                    .filter((c) => !c.geofence_id)
                    .slice(0, 4)
                    .map((c) => (
                      <button
                        key={`cu-${c.id}`}
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setSearchResults(null);
                          setTab('directory');
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-[#f4f7f9] text-xs flex items-center justify-between cursor-pointer"
                      >
                        <span className="font-semibold text-[#0f172a] truncate">
                          {c.customer_name}
                        </span>
                        <span className="text-[11px] text-[#5b6e7d] shrink-0 ml-2">
                          {c.municipality}
                        </span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}

          {/* Zone 3: Offline Unsynced Counter, Help & FAQs, PWA/TV Install, Profile, Sign Out */}
          <div className="flex items-center gap-2 shrink-0">
            {isOfflineState && (
              <button
                type="button"
                onClick={() => {
                  setTab('mobile');
                  setRequestedMobileView({ view: 'sync', nonce: Date.now() });
                }}
                title={`Offline mode · ${unsyncedOffline.total} unsynced events (${unsyncedOffline.actions} queued actions, ${unsyncedOffline.points} GPS fixes). Click to open Sync & App.`}
                aria-label={`Offline mode with ${unsyncedOffline.total} unsynced events`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#fef3c7] border border-[#f59e0b] text-[#92400e] text-xs font-bold font-mono tabular-nums whitespace-nowrap shrink-0 cursor-pointer"
              >
                <WifiOff className="w-3.5 h-3.5 text-[#b45309] shrink-0" />
                <span>Offline</span>
                <span className="text-[#b45309]">·</span>
                <span>{unsyncedOffline.total} unsynced</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              title="Open Beginner Guide, Field Tips & FAQs"
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5 text-[#5eead4]" />
              <span className="hidden xl:inline">Guide &amp; Help</span>
              <span className="xl:hidden">Help</span>
            </button>
            {/* Display Mode Switcher (Phone, Tablet, Desktop, TV / Wallboard, Lite Mode, Install App) */}
            <div ref={displayMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setDisplayMenuOpen((v) => !v)}
                aria-expanded={displayMenuOpen}
                title="Switch screen layout (Phone, Tablet, Desktop, TV) & data saver"
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                {displayIcon}
                <span className="hidden md:inline">{activeDisplayLabel}</span>
              </button>
              {displayMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-72 bg-white text-[#0f172a] border border-[#dce5ea] rounded-xl shadow-xl z-[960] p-3 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#12334b]">Viewing Display Setup</span>
                    <button
                      type="button"
                      onClick={() => setDisplayMenuOpen(false)}
                      className="text-[#5b6e7d] cursor-pointer"
                      aria-label="Close display setup"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="space-y-1">
                    {DISPLAY_PROFILE_OPTIONS.map((opt) => {
                      const active = displayProfile === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setProfile(opt.id as DisplayProfile);
                            if (opt.id !== 'tv') setWallboard(false);
                            setDisplayMenuOpen(false);
                          }}
                          className={`w-full px-2.5 py-2 rounded-lg text-left flex items-start justify-between gap-2 transition cursor-pointer ${
                            active
                              ? 'bg-[#eaf7ef] border border-[#cce7d2] text-[#0f766e]'
                              : 'hover:bg-[#f4f7f9] border border-transparent'
                          }`}
                        >
                          <div>
                            <div className="font-bold">{opt.label}</div>
                            <div className="text-[11px] text-[#5b6e7d]">{opt.description}</div>
                          </div>
                          {active && <Check className="w-4 h-4 shrink-0 mt-0.5" />}
                        </button>
                      );
                    })}
                  </div>
                  <div className="pt-2 border-t border-[#eef3f6] space-y-2">
                    <button
                      type="button"
                      onClick={() => toggleLiteMode()}
                      className={`w-full px-2.5 py-2 rounded-lg border flex items-center justify-between font-semibold cursor-pointer ${
                        liteMode
                          ? 'bg-[#0f766e] border-[#0f766e] text-white'
                          : 'bg-[#f8fafb] border-[#dce5ea] text-[#12334b]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Feather className="w-3.5 h-3.5" />
                        Data-Saver Lite Mode
                      </span>
                      <span className="font-mono text-[11px]">{liteMode ? 'ON' : 'OFF'}</span>
                    </button>
                    <div className="pt-0.5">
                      <PWAInstallButton showAlways />
                    </div>
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              title="Edit your profile details & photo"
              className="inline-flex items-center gap-2 px-2 py-1 rounded-lg hover:bg-white/10 transition cursor-pointer shrink-0"
            >
              <UserAvatar user={user} sizeClass="w-8 h-8 text-xs" className="border-white/30" />
              <div className="hidden sm:block text-right leading-tight">
                <div className="text-xs font-semibold text-white whitespace-nowrap">
                  {user.full_name}
                </div>
                <div className="text-[10px] font-mono uppercase text-slate-300">
                  {formatUserBadgeLabel(user)}
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
        </div>

        {/* Mobile Compact Nav Bar inside Header (kept compact for drivers) */}
        {!isDriver ? (
          <div className="md:hidden flex overflow-x-auto gap-1 px-3 pb-2">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'bg-[#0f766e] text-white' : 'bg-white/10 text-slate-200'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="md:hidden flex items-center gap-1 px-3 pb-2">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    active ? 'bg-[#0f766e] text-white' : 'bg-white/10 text-slate-200'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              );
            })}
          </div>
        )}
      </header>
      )}

      {/* Main Content */}
      <main
        className={`mg-app-container flex-1 max-w-[1680px] w-full mx-auto p-3 sm:p-4 ${
          activeTab === 'mobile' ? 'pb-20 lg:pb-4' : ''
        }`}
      >
        {!quickStartDismissed && !isWallboardMap && (
          <div className="mb-3 px-4 py-3 rounded-xl bg-white border border-[#cce7d2] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 min-w-0">
              <Compass className="w-4 h-4 text-[#0f766e] shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-[#12334b]">
                  Quick Start Guide ({isDriver ? 'Driver' : isViewer ? 'Manager / Viewer' : 'Office Staff & Admin'})
                </div>
                <div className="text-[#475569] mt-0.5">
                  {isDriver
                    ? '1. Turn on Live Tracking at the top right · 2. Tap any store under Stops to check delivery details · 3. Tap Mark Delivered & take a photo (works even offline).'
                    : isViewer
                    ? '1. Watch all active trucks on Live Map · 2. Review Daily Reports anytime · 3. Open Mobile App if you want to register & share this phone.'
                    : '1. Watch trucks on Live Map (click TV View for large monitors) · 2. Open Directory & Fleet → Phone Directory for handlers, numbers, Gmail & app passwords, or Phone & Crew Pairing for daily truck auto-auth · 3. Check Daily Reports for logs & Trip Replay.'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-[#eaf7ef] text-[#0f766e] font-semibold hover:bg-[#d8f1e2] cursor-pointer whitespace-nowrap"
              >
                Open Full Guide
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickStartDismissed(true);
                  try {
                    window.localStorage.setItem('mgtrack_quickstart_dismissed_v1', '1');
                  } catch {}
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[#dce5ea] text-[#5b6e7d] hover:text-[#0f172a] font-semibold cursor-pointer whitespace-nowrap"
              >
                Got it, hide
              </button>
            </div>
          </div>
        )}
        {isOfflineState && (
          <div className="mb-3 px-4 py-2 rounded-xl bg-[#fffbeb] border border-[#fde68a] text-xs font-semibold text-[#92400e] flex flex-wrap items-center justify-between gap-2">
            <span>
              Offline mode active — GPS breadcrumbs, delivery PODs &amp; stops are saving locally on this device until internet reconnects.
            </span>
            <span className="font-mono tabular-nums">
              {unsyncedOffline.total} unsynced ({unsyncedOffline.actions} actions ·{' '}
              {unsyncedOffline.points} GPS fixes)
            </span>
          </div>
        )}
        <Suspense
          fallback={
            <div className="bg-white border border-[#dce5ea] rounded-2xl p-8 text-center text-xs font-semibold text-[#5b6e7d]">
              Loading module…
            </div>
          }
        >
          {activeTab === 'map' && canViewMap && (
            <LiveMapPage user={user} focusRequest={focusRequest} />
          )}
          {activeTab === 'dispatch' && canManageDispatch && (
            <DispatchStopsPage user={user} />
          )}
          {activeTab === 'reports' && canViewReports && <DailyReportsPage />}
          {activeTab === 'directory' && canAccessDirectory && (
            <DirectoryFleetPage
              user={user}
              onJumpToGeofenceOnMap={jumpToGeofence}
              onCurrentUserUpdated={(updatedUser) => {
                setUser(updatedUser);
                saveOfflineSessionProfile(updatedUser, cachedDevice).catch(() => {});
              }}
            />
          )}
          {activeTab === 'mobile' && (
            <MobileTrackerPage
              user={user}
              initialDeviceId={cachedDeviceId}
              requestedView={requestedMobileView}
              onOpenHelp={() => setHelpOpen(true)}
              onStatusSync={setMobileStatus}
              onDeviceRegistered={(dev) => {
                setCachedDevice(dev);
                setCachedDeviceId(dev.id);
                saveOfflineSessionProfile(user, dev).catch(() => {});
              }}
            />
          )}
        </Suspense>
      </main>

      {helpOpen && (
        <Suspense fallback={null}>
          <HelpFaqModal
            onClose={() => setHelpOpen(false)}
            onRestoreQuickStart={() => {
              setQuickStartDismissed(false);
              try {
                window.localStorage.removeItem('mgtrack_quickstart_dismissed_v1');
              } catch {}
            }}
          />
        </Suspense>
      )}

      {profileOpen && (
        <Suspense fallback={null}>
          <ProfileModal
            user={user}
            onClose={() => setProfileOpen(false)}
            onUpdated={(updatedUser) => {
              setUser(updatedUser);
              saveOfflineSessionProfile(updatedUser, cachedDevice).catch(() => {});
            }}
          />
        </Suspense>
      )}

      {signOutPinOpen && (
        <div className="fixed inset-0 z-[1100] bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#dce5ea] rounded-2xl max-w-sm w-full p-5 space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2">
                <Lock className="w-5 h-5 text-[#dc2626]" />
                <h3 className="font-bold text-base text-[#0f172a]">Shift Lock Sign-Out Check</h3>
              </div>
              <button
                type="button"
                onClick={() => setSignOutPinOpen(false)}
                aria-label="Close Shift Lock Sign-Out Check"
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[#475569]">
              Active tracking is running. Enter the Supervisor Shift Lock PIN to sign out cleanly.
            </p>
            {signOutPinError && (
              <div className="p-2.5 rounded-lg bg-[#fff0ef] border border-[#efc5c1] text-xs font-semibold text-[#dc2626]">
                {signOutPinError}
              </div>
            )}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const res = await apiFetch<{ valid: boolean }>('/api/security/verify-pin', {
                    method: 'POST',
                    body: JSON.stringify({ pin: signOutPin }),
                  });
                  if (!res.valid) {
                    setSignOutPinError('Invalid Supervisor PIN. Dispatcher alerted.');
                    return;
                  }
                  await performLogout();
                } catch (err: unknown) {
                  setSignOutPinError(
                    err instanceof Error ? err.message : 'Unable to verify Supervisor PIN.'
                  );
                }
              }}
              className="space-y-3"
            >
              <input
                type="password"
                inputMode="numeric"
                required
                autoFocus
                value={signOutPin}
                onChange={(e) => setSignOutPin(e.target.value)}
                placeholder="Supervisor PIN"
                className="w-full h-11 px-3 rounded-xl border border-[#dce5ea] font-mono text-base tracking-widest"
              />
              <button
                type="submit"
                className="w-full h-11 rounded-xl bg-[#12334b] text-white text-xs font-bold cursor-pointer"
              >
                Verify PIN &amp; Sign Out
              </button>
            </form>
          </div>
        </div>
      )}
      <FloatingToast toast={toast} onDismiss={dismiss} />
    </div>
  );
}
