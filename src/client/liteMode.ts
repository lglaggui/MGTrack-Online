import { useCallback, useEffect, useState } from 'react';

const LITE_MODE_KEY = 'mgtrack_lite_mode_v1';
export const LITE_MODE_EVENT = 'mgtrack:lite-mode';

export function getLiteModeEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(LITE_MODE_KEY) === '1';
  } catch {
    return false;
  }
}

export function applyLiteModeClass(enabled: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('mg-lite-mode', enabled);
}

export function setLiteModeEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LITE_MODE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
  applyLiteModeClass(enabled);
  window.dispatchEvent(new CustomEvent(LITE_MODE_EVENT, { detail: { enabled } }));
}

export function useLiteMode(): [boolean, (next?: boolean | ((prev: boolean) => boolean)) => void] {
  const [liteMode, setLiteMode] = useState<boolean>(() => {
    const initial = getLiteModeEnabled();
    applyLiteModeClass(initial);
    return initial;
  });

  useEffect(() => {
    applyLiteModeClass(liteMode);
  }, [liteMode]);

  useEffect(() => {
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled?: boolean }>).detail;
      if (typeof detail?.enabled === 'boolean') {
        setLiteMode(detail.enabled);
      } else {
        setLiteMode(getLiteModeEnabled());
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LITE_MODE_KEY) {
        const next = e.newValue === '1';
        applyLiteModeClass(next);
        setLiteMode(next);
      }
    };
    window.addEventListener(LITE_MODE_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(LITE_MODE_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updateLiteMode = useCallback((next?: boolean | ((prev: boolean) => boolean)) => {
    const current = getLiteModeEnabled();
    const resolved =
      typeof next === 'function' ? next(current) : typeof next === 'boolean' ? next : !current;
    setLiteModeEnabled(resolved);
    setLiteMode(resolved);
  }, []);

  return [liteMode, updateLiteMode];
}
