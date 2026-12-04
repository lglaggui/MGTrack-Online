import { useCallback, useEffect, useState } from 'react';

export type DisplayProfile = 'auto' | 'phone' | 'tablet' | 'desktop' | 'tv';

const DISPLAY_MODE_KEY = 'mgtrack_display_profile_v1';
const WALLBOARD_FULLSCREEN_KEY = 'mgtrack_wallboard_fullscreen_v1';
export const DISPLAY_MODE_EVENT = 'mgtrack:display-mode';

export const DISPLAY_PROFILE_OPTIONS: Array<{
  id: DisplayProfile;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: 'auto',
    label: 'Auto Detect',
    shortLabel: 'Auto',
    description: 'Fits your current screen automatically',
  },
  {
    id: 'phone',
    label: 'Phone / Handheld',
    shortLabel: 'Phone',
    description: 'Single-column cards and bottom thumb tabs',
  },
  {
    id: 'tablet',
    label: 'Tablet / Cab Mount',
    shortLabel: 'Tablet',
    description: 'Larger touch targets for in-truck tablets',
  },
  {
    id: 'desktop',
    label: 'Desktop / Laptop',
    shortLabel: 'Desktop',
    description: 'Compact multi-column dispatch tables',
  },
  {
    id: 'tv',
    label: 'TV / Office Wallboard',
    shortLabel: 'TV / Screen',
    description: 'Full-width display with large text and remote focus',
  },
];

export function getDisplayProfile(): DisplayProfile {
  if (typeof window === 'undefined') return 'auto';
  try {
    const val = window.localStorage.getItem(DISPLAY_MODE_KEY);
    if (
      val === 'auto' ||
      val === 'phone' ||
      val === 'tablet' ||
      val === 'desktop' ||
      val === 'tv'
    ) {
      return val;
    }
  } catch {
    // Ignore storage restriction
  }
  return 'auto';
}

export function applyDisplayProfileAttr(profile: DisplayProfile): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-display', profile);
}

export function setDisplayProfile(profile: DisplayProfile): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DISPLAY_MODE_KEY, profile);
    } catch {
      // Ignore storage restriction
    }
    applyDisplayProfileAttr(profile);
    window.dispatchEvent(new CustomEvent(DISPLAY_MODE_EVENT, { detail: { profile } }));
  }
}

export function getWallboardFullscreen(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(WALLBOARD_FULLSCREEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function setWallboardFullscreen(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WALLBOARD_FULLSCREEN_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage restriction
  }
  window.dispatchEvent(new CustomEvent(DISPLAY_MODE_EVENT, { detail: { wallboard: enabled } }));
}

export function useDisplayMode(): {
  displayProfile: DisplayProfile;
  setProfile: (profile: DisplayProfile) => void;
  wallboardFullscreen: boolean;
  setWallboard: (enabled: boolean) => void;
} {
  const [displayProfile, setLocalProfile] = useState<DisplayProfile>(() => {
    const initial = getDisplayProfile();
    applyDisplayProfileAttr(initial);
    return initial;
  });
  const [wallboardFullscreen, setLocalWallboard] = useState<boolean>(() =>
    getWallboardFullscreen()
  );

  useEffect(() => {
    applyDisplayProfileAttr(displayProfile);
  }, [displayProfile]);

  useEffect(() => {
    const onCustom = () => {
      setLocalProfile(getDisplayProfile());
      setLocalWallboard(getWallboardFullscreen());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === DISPLAY_MODE_KEY || e.key === WALLBOARD_FULLSCREEN_KEY) {
        const nextProfile = getDisplayProfile();
        applyDisplayProfileAttr(nextProfile);
        setLocalProfile(nextProfile);
        setLocalWallboard(getWallboardFullscreen());
      }
    };
    window.addEventListener(DISPLAY_MODE_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(DISPLAY_MODE_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setProfile = useCallback((next: DisplayProfile) => {
    setDisplayProfile(next);
    setLocalProfile(next);
    if (next !== 'tv' && getWallboardFullscreen()) {
      setWallboardFullscreen(false);
      setLocalWallboard(false);
    }
  }, []);

  const setWallboard = useCallback((enabled: boolean) => {
    setWallboardFullscreen(enabled);
    setLocalWallboard(enabled);
  }, []);

  return { displayProfile, setProfile, wallboardFullscreen, setWallboard };
}
