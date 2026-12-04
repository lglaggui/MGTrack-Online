import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Truck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { apiFetch, setSessionToken } from '../client/api';
import { getSmartSyncPolicy } from '../client/offlineRouteDb';
import type { Device, User } from '../shared/types';

interface AuthGateProps {
  onAuthenticated: (user: User, opts?: { device?: Device | null; deviceToken?: string | null }) => void;
}

interface AuthStatusResponse {
  ok: boolean;
  adminClaimed: boolean;
  envPasscodeConfigured: boolean;
  demoAccounts: Array<{ role: string; username: string; label: string }>;
}

const PENDING_POLL_KEY_STORAGE = 'mgtrack_pending_poll_key_v1';
const PENDING_LABEL_STORAGE = 'mgtrack_pending_device_label_v1';

function detectDefaultPhoneLabel(): string {
  if (typeof navigator === 'undefined') return 'Mobile Field Phone';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'Android Mobile Phone';
  if (/iPhone/i.test(ua)) return 'iPhone Mobile';
  if (/iPad/i.test(ua)) return 'iPad Tablet';
  return 'Mobile Tracker Phone';
}

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated }) => {
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [mode, setMode] = useState<'login' | 'claim' | 'pair'>('login');
  const [pairFlow, setPairFlow] = useState<'enroll' | 'instant'>('enroll');
  const [fullName, setFullName] = useState('Lglaggui (Site Admin)');
  const [username, setUsername] = useState('lglaggui');
  const [password, setPassword] = useState('');
  const [pairingCredential, setPairingCredential] = useState('');
  const [pairingLabel, setPairingLabel] = useState<string>(() => detectDefaultPhoneLabel());
  const [pairingRequesterName, setPairingRequesterName] = useState('');
  const [pairingTruckPlate, setPairingTruckPlate] = useState('');
  const [pairingRole, setPairingRole] = useState<'driver_agent' | 'staff_encoder' | 'manager_viewer'>('driver_agent');
  const [pendingPollKey, setPendingPollKey] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(PENDING_POLL_KEY_STORAGE);
    } catch {
      return null;
    }
  });
  const [pendingDeviceLabel, setPendingDeviceLabel] = useState<string>(() => {
    try {
      return window.localStorage.getItem(PENDING_LABEL_STORAGE) || 'Field Phone';
    } catch {
      return 'Field Phone';
    }
  });
  const [enrollmentStatus, setEnrollmentStatus] = useState<'pending' | 'approved' | 'rejected' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const completeDeviceSession = useCallback(
    async (deviceToken: string) => {
      const res = await apiFetch<{
        ok: boolean;
        user: User;
        device: Device;
        token: string;
        device_token: string;
      }>('/api/auth/device-session', {
        method: 'POST',
        body: JSON.stringify({ device_token: deviceToken }),
      });
      if (res.token) setSessionToken(res.token);
      try {
        window.localStorage.setItem('mgtrack_paired_device_token', res.device_token);
        window.localStorage.removeItem(PENDING_POLL_KEY_STORAGE);
        window.localStorage.removeItem(PENDING_LABEL_STORAGE);
        const nativeBridge = (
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
        nativeBridge?.configureDevice?.(
          window.location.origin,
          res.device_token,
          res.device?.truck_plate || '',
          wifiOnly
        );
        nativeBridge?.setSmartSyncPolicy?.(JSON.stringify(policy));
      } catch {
        // Ignore storage/native errors on desktop browsers
      }
      setPendingPollKey(null);
      onAuthenticated(res.user, { device: res.device, deviceToken: res.device_token });
    },
    [onAuthenticated]
  );

  const pollEnrollmentOnce = useCallback(
    async (pollKey: string) => {
      try {
        const res = await apiFetch<{
          ok: boolean;
          status: 'pending' | 'approved' | 'rejected' | 'revoked';
          device_token?: string;
        }>('/api/v1/phone-enrollment', {
          method: 'POST',
          body: JSON.stringify({ action: 'poll', poll_key: pollKey }),
        });
        if (res.status === 'approved' && res.device_token) {
          setEnrollmentStatus('approved');
          await completeDeviceSession(res.device_token);
        } else if (res.status === 'rejected' || res.status === 'revoked') {
          setEnrollmentStatus('rejected');
          setError('Admin rejected or revoked this phone registration request.');
        } else {
          setEnrollmentStatus('pending');
        }
      } catch {
        // Keep silent on transient polling failures; allow cancel/retry
      }
    },
    [completeDeviceSession]
  );

  useEffect(() => {
    apiFetch<AuthStatusResponse>('/api/auth/status')
      .then((res) => {
        setStatus(res);
        if (!res.adminClaimed && !res.envPasscodeConfigured) {
          setMode('claim');
        }
      })
      .catch(() => {
        setError('Unable to reach MGTrack server.');
      });
  }, []);

  useEffect(() => {
    if (!pendingPollKey) return;
    setMode('pair');
    setPairFlow('enroll');
    pollEnrollmentOnce(pendingPollKey);
    const id = window.setInterval(() => {
      pollEnrollmentOnce(pendingPollKey);
    }, 5000);
    return () => window.clearInterval(id);
  }, [pendingPollKey, pollEnrollmentOnce]);

  const cancelPendingEnrollment = () => {
    try {
      window.localStorage.removeItem(PENDING_POLL_KEY_STORAGE);
      window.localStorage.removeItem(PENDING_LABEL_STORAGE);
    } catch {
      // ignore storage errors
    }
    setPendingPollKey(null);
    setEnrollmentStatus(null);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'claim') {
        const res = await apiFetch<{ ok: boolean; user: User; token?: string }>('/api/auth/claim-admin', {
          method: 'POST',
          body: JSON.stringify({ full_name: fullName, username, password }),
        });
        if (res.token) setSessionToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'pair') {
        const trimmed = pairingCredential.trim();
        const label = pairingLabel.trim();

        if (pairFlow === 'enroll') {
          const finalLabel = label || detectDefaultPhoneLabel();
          const res = await apiFetch<{
            ok: boolean;
            status: 'pending';
            application_id: number;
            poll_key: string;
          }>('/api/v1/phone-enrollment', {
            method: 'POST',
            body: JSON.stringify({
              activation_code: trimmed || undefined,
              device_label: finalLabel,
              requester_name: pairingRequesterName.trim() || undefined,
              truck_plate:
                pairingRole === 'driver_agent' && pairingTruckPlate.trim()
                  ? pairingTruckPlate.trim().toUpperCase()
                  : undefined,
              phone_role: pairingRole,
            }),
          });
          try {
            window.localStorage.setItem(PENDING_POLL_KEY_STORAGE, res.poll_key);
            window.localStorage.setItem(PENDING_LABEL_STORAGE, finalLabel);
          } catch {
            // ignore storage errors
          }
          setPendingDeviceLabel(finalLabel);
          setPendingPollKey(res.poll_key);
          setEnrollmentStatus('pending');
          return;
        }

        const isShortCode = trimmed.length <= 12 && !trimmed.includes(' ');
        const res = await apiFetch<{
          ok: boolean;
          user: User;
          device: Device;
          token: string;
          device_token: string;
        }>('/api/auth/device-session', {
          method: 'POST',
          body: JSON.stringify(
            isShortCode
              ? { activation_code: trimmed, device_label: label || undefined }
              : { device_token: trimmed }
          ),
        });
        if (res.token) setSessionToken(res.token);
        try {
          window.localStorage.setItem('mgtrack_paired_device_token', res.device_token);
          const nativeBridge = (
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
          nativeBridge?.configureDevice?.(
            window.location.origin,
            res.device_token,
            res.device?.truck_plate || '',
            wifiOnly
          );
          nativeBridge?.setSmartSyncPolicy?.(JSON.stringify(policy));
        } catch {
          // Ignore storage/native errors on desktop browsers
        }
        onAuthenticated(res.user, { device: res.device, deviceToken: res.device_token });
      } else {
        const res = await apiFetch<{ ok: boolean; user: User; token?: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password }),
        });
        if (res.token) setSessionToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const quickFillAccount = async (uname: string, pass: string) => {
    setMode('login');
    setUsername(uname);
    setPassword(pass);
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; user: User; token?: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: uname, password: pass }),
      });
      if (res.token) setSessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f4f7f9] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md sm:max-w-lg bg-white border border-[#dce5ea] rounded-2xl p-5 sm:p-7">
        <div className="flex items-center gap-3 mb-5">
          <img
            src="/assets/mg-multigas-logo.jpg"
            alt="Multi-Gas Corporation"
            className="w-12 h-12 rounded-xl object-cover border border-[#dce5ea]"
          />
          <div>
            <h1 className="text-xl font-extrabold text-[#12334b] tracking-tight leading-tight">
              MGTrack
            </h1>
            <p className="text-xs text-[#5b6e7d]">
              Multi-Gas Corporation · Easy Fleet &amp; Delivery Tracking
            </p>
          </div>
        </div>

        <div className="flex gap-1.5 mb-5 bg-[#eef3f6] p-1 rounded-xl">
          {status && !status.adminClaimed && !status.envPasscodeConfigured && (
            <button
              type="button"
              onClick={() => {
                setMode('claim');
                setUsername('admin');
                setPassword('');
              }}
              className={`flex-1 min-h-[40px] py-2 text-xs font-semibold rounded-lg transition cursor-pointer ${
                mode === 'claim'
                  ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                  : 'text-[#5b6e7d] hover:text-[#12334b]'
              }`}
            >
              First-Time Setup
            </button>
          )}
          <button
            type="button"
            onClick={() => setMode('login')}
            className={`flex-1 min-h-[40px] py-2 text-xs font-semibold rounded-lg transition cursor-pointer ${
              mode === 'login'
                ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                : 'text-[#5b6e7d] hover:text-[#12334b]'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => setMode('pair')}
            className={`flex-1 min-h-[40px] py-2 text-xs font-semibold rounded-lg transition cursor-pointer inline-flex items-center justify-center gap-1.5 ${
              mode === 'pair'
                ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                : 'text-[#5b6e7d] hover:text-[#12334b]'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5 text-[#0f766e]" />
            Register Phone
          </button>
        </div>

        {mode === 'claim' ? (
          <div className="mb-4 p-3 rounded-xl bg-[#eaf7ef] border border-[#cce7d2] text-xs text-[#225b37] flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#0f766e]" />
            <span>
              <strong>Step 1 — Create Admin Account:</strong> Pick your password below, or tap a
              sample account at the bottom to explore right away.
            </span>
          </div>
        ) : mode === 'pair' ? (
          <div className="mb-4 space-y-2.5">
            <div className="grid grid-cols-2 gap-1.5 bg-[#f4f7f9] p-1 rounded-lg border border-[#dce5ea] text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setPairFlow('enroll')}
                className={`min-h-[36px] py-1.5 rounded-md transition cursor-pointer ${
                  pairFlow === 'enroll'
                    ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                    : 'text-[#5b6e7d] hover:text-[#12334b]'
                }`}
              >
                New Phone (No Code)
              </button>
              <button
                type="button"
                onClick={() => setPairFlow('instant')}
                className={`min-h-[36px] py-1.5 rounded-md transition cursor-pointer ${
                  pairFlow === 'instant'
                    ? 'bg-white text-[#12334b] border border-[#dce5ea]'
                    : 'text-[#5b6e7d] hover:text-[#12334b]'
                }`}
              >
                I Have a 6-Digit Code
              </button>
            </div>
            <div className="p-3 rounded-xl bg-[#eaf7ef] border border-[#cce7d2] text-xs text-[#225b37] flex items-start gap-2.5">
              <KeyRound className="w-4 h-4 shrink-0 mt-0.5 text-[#0f766e]" />
              <span>
                {pairFlow === 'instant' ? (
                  <>
                    <strong>Instant Auto-Auth:</strong> Enter a 6-character office code or device
                    token to pair this phone and auto-sign in with today&apos;s Crew &amp; Truck.
                  </>
                ) : (
                  <>
                    <strong>3 Easy Steps (Auto-Auth):</strong> 1) Type who holds this phone today
                    &amp; phone name · 2) Pick truck if driving · 3) Once approved, this phone signs
                    in automatically every shift with zero passwords.
                  </>
                )}
              </span>
            </div>
          </div>
        ) : status?.envPasscodeConfigured && !status.adminClaimed ? (
          <div className="mb-4 p-3 rounded-xl bg-[#eaf7ef] border border-[#cce7d2] text-xs text-[#225b37] flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#0f766e]" />
            <span>
              Sign in as <code className="font-mono font-bold">admin</code> with your setup
              password, or tap a sample role below to look around.
            </span>
          </div>
        ) : (
          <div className="mb-4 p-3 rounded-xl bg-[#eef4f6] border border-[#dce5ea] text-xs text-[#334e5c] flex items-start gap-2.5">
            <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#0f766e]" />
            <span>
              Enter your username and password below. You stay signed in until you click Sign Out.
            </span>
          </div>
        )}

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-[#fff0ef] border border-[#efc5c1] text-xs font-medium text-[#9e413d]">
            {error}
          </div>
        )}

        {mode === 'pair' && pairFlow === 'enroll' && pendingPollKey ? (
          <div className="p-4 rounded-xl border border-[#dce5ea] bg-[#f8fafb] space-y-3">
            <div className="flex items-start gap-2.5">
              {enrollmentStatus === 'rejected' ? (
                <XCircle className="w-5 h-5 text-[#dc2626] shrink-0 mt-0.5" />
              ) : enrollmentStatus === 'approved' ? (
                <CheckCircle2 className="w-5 h-5 text-[#0f766e] shrink-0 mt-0.5" />
              ) : (
                <Clock className="w-5 h-5 text-[#d97706] shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#0f172a]">
                  {enrollmentStatus === 'rejected'
                    ? 'Registration Declined'
                    : enrollmentStatus === 'approved'
                    ? 'Approved — Connecting Phone…'
                    : 'Waiting for Office Approval'}
                </div>
                <div className="text-[11px] text-[#5b6e7d] mt-0.5">
                  Phone: <strong className="text-[#0f172a]">{pendingDeviceLabel}</strong> · Checking
                  every 5 seconds. Your office admin approves this under Directory &amp; Fleet → App
                  Pairing &amp; Users.
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => pollEnrollmentOnce(pendingPollKey)}
                className="flex-1 h-11 px-3 rounded-lg bg-[#0f766e] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Check Now
              </button>
              <button
                type="button"
                onClick={cancelPendingEnrollment}
                className="h-11 px-3 rounded-lg border border-[#dce5ea] bg-white text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'pair' ? (
              pairFlow === 'enroll' ? (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-[#49616c] mb-1">
                      1. Who is holding this phone?
                    </label>
                    <input
                      type="text"
                      value={pairingRequesterName}
                      onChange={(e) => setPairingRequesterName(e.target.value)}
                      required
                      placeholder="e.g. Arnold Tolentino"
                      className="w-full px-3 py-2.5 rounded-xl border border-[#dce5ea] text-sm focus:outline-none focus:border-[#0f766e]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#49616c] mb-1">
                      2. Phone Name / Model
                    </label>
                    <input
                      type="text"
                      value={pairingLabel}
                      onChange={(e) => setPairingLabel(e.target.value)}
                      required
                      placeholder="e.g. Redmi 13C · Truck 6"
                      className="w-full px-3 py-2.5 rounded-xl border border-[#dce5ea] text-sm focus:outline-none focus:border-[#0f766e]"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#49616c] mb-1">
                        3. Who uses this phone?
                      </label>
                      <select
                        value={pairingRole}
                        onChange={(e) =>
                          setPairingRole(
                            e.target.value as 'driver_agent' | 'staff_encoder' | 'manager_viewer'
                          )
                        }
                        className="w-full px-3 py-2.5 rounded-xl border border-[#dce5ea] bg-white text-sm focus:outline-none focus:border-[#0f766e]"
                      >
                        <option value="driver_agent">Driver / Delivery Phone</option>
                        <option value="staff_encoder">Staff / Field Phone</option>
                        <option value="manager_viewer">Manager / Personal Phone</option>
                      </select>
                    </div>
                    {pairingRole === 'driver_agent' && (
                      <div>
                        <label className="block text-xs font-semibold text-[#49616c] mb-1">
                          Truck Plate (if assigned)
                        </label>
                        <input
                          type="text"
                          value={pairingTruckPlate}
                          onChange={(e) => setPairingTruckPlate(e.target.value)}
                          placeholder="e.g. NAI-6401"
                          className="w-full px-3 py-2.5 rounded-xl border border-[#dce5ea] font-mono text-sm uppercase focus:outline-none focus:border-[#0f766e]"
                        />
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#49616c] mb-1">
                      Optional Code (if given by office)
                    </label>
                    <input
                      type="text"
                      value={pairingCredential}
                      onChange={(e) => setPairingCredential(e.target.value)}
                      placeholder="Leave blank if registering without a code"
                      className="w-full px-3 py-2.5 rounded-xl border border-[#dce5ea] font-mono text-sm focus:outline-none focus:border-[#0f766e]"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-[#49616c] mb-1">
                      6-Character Code or Device Token
                    </label>
                    <input
                      type="text"
                      value={pairingCredential}
                      onChange={(e) => setPairingCredential(e.target.value)}
                      required
                      placeholder="e.g. TRK601"
                      className="w-full px-3 py-2.5 rounded-xl border border-[#dce5ea] font-mono text-sm focus:outline-none focus:border-[#0f766e]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#49616c] mb-1">
                      Phone Name / Model (optional)
                    </label>
                    <input
                      type="text"
                      value={pairingLabel}
                      onChange={(e) => setPairingLabel(e.target.value)}
                      placeholder="e.g. Redmi 13C · Truck 6"
                      className="w-full px-3 py-2.5 rounded-xl border border-[#dce5ea] text-sm focus:outline-none focus:border-[#0f766e]"
                    />
                  </div>
                </>
              )
            ) : (
              <>
                {mode === 'claim' && (
                  <div>
                    <label className="block text-xs font-semibold text-[#49616c] mb-1">
                      Full name
                    </label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      required
                      className="w-full px-3 py-2.5 rounded-xl border border-[#dce5ea] text-sm focus:outline-none focus:border-[#0f766e]"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-[#49616c] mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    minLength={3}
                    autoComplete="username"
                    className="w-full px-3 py-2.5 rounded-xl border border-[#dce5ea] text-sm focus:outline-none focus:border-[#0f766e]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#49616c] mb-1">
                    {mode === 'claim' ? 'Choose password (6+ characters)' : 'Password'}
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={mode === 'claim' ? 6 : 1}
                    autoComplete={mode === 'claim' ? 'new-password' : 'current-password'}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#dce5ea] text-sm focus:outline-none focus:border-[#0f766e]"
                  />
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-11 px-4 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white font-semibold text-sm transition cursor-pointer disabled:opacity-60"
            >
              {loading
                ? mode === 'pair'
                  ? pairFlow === 'enroll'
                    ? 'Submitting Registration…'
                    : 'Connecting Phone…'
                  : 'Signing in…'
                : mode === 'claim'
                ? 'Create Admin & Enter'
                : mode === 'pair'
                ? pairFlow === 'enroll'
                  ? 'Submit Phone for Approval'
                  : 'Connect This Phone Now'
                : 'Sign In'}
            </button>
          </form>
        )}

        <div className="mt-6 pt-5 border-t border-[#e6edef]">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#5b6e7d] mb-2.5">
            One-Tap Sample Accounts (For Testing &amp; Beginners)
          </p>
          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => quickFillAccount('lglaggui', 'admin123')}
              className="min-h-[44px] flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-[#dce5ea] hover:border-[#0f766e] hover:bg-[#f7fafb] text-left transition cursor-pointer"
            >
              <span className="flex items-center gap-2 text-xs font-semibold text-[#0f172a]">
                <ShieldCheck className="w-4 h-4 text-[#0f766e] shrink-0" />
                Site Admin (Full Control) · Lglaggui
              </span>
              <span className="text-[11px] font-medium text-[#5b6e7d] shrink-0 ml-2">Open →</span>
            </button>
            <button
              type="button"
              onClick={() => quickFillAccount('dispatcher', 'dispatch-preview')}
              className="min-h-[44px] flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-[#dce5ea] hover:border-[#0f766e] hover:bg-[#f7fafb] text-left transition cursor-pointer"
            >
              <span className="flex items-center gap-2 text-xs font-semibold text-[#0f172a]">
                <UserCheck className="w-4 h-4 text-[#0f766e] shrink-0" />
                Office Dispatcher · Maria Santos
              </span>
              <span className="text-[11px] font-medium text-[#5b6e7d] shrink-0 ml-2">Open →</span>
            </button>
            <button
              type="button"
              onClick={() => quickFillAccount('arnold.t', 'driver-preview')}
              className="min-h-[44px] flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-[#dce5ea] hover:border-[#0f766e] hover:bg-[#f7fafb] text-left transition cursor-pointer"
            >
              <span className="flex items-center gap-2 text-xs font-semibold text-[#0f172a]">
                <Truck className="w-4 h-4 text-[#075fc5] shrink-0" />
                Driver Phone App · Arnold (Truck 6)
              </span>
              <span className="text-[11px] font-medium text-[#5b6e7d] shrink-0 ml-2">Open →</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
