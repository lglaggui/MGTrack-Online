import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Download,
  HelpCircle,
  Monitor,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import { apiDownloadFile } from '../client/api';

type HelpCategory = 'all' | 'quickstart' | 'accuracy' | 'offline' | 'devices' | 'faqs';

interface HelpEntry {
  id: string;
  category: Exclude<HelpCategory, 'all'>;
  title: string;
  summary: string;
  bullets: string[];
}

const HELP_ENTRIES: HelpEntry[] = [
  {
    id: 'quickstart-easy-phone-registration',
    category: 'quickstart',
    title: 'Quick Start 1: Phone, Crew & Truck Pairing (Auto-Auth)',
    summary:
      'Pair any phone to today’s driver/agent and truck in seconds — the phone signs in automatically with zero username or password needed.',
    bullets: [
      'From the Office (Recommended): Open Directory & Fleet -> Phone & Crew Pairing, pick Today, the Phone, the Crew (Driver/Agent), and optional Truck, then click Pair & Enable Auto-Auth.',
      'Auto-Auth Link on Phone: Open or copy the Auto-Auth link once on that phone (or use Register Phone on the sign-in screen). Each morning when the driver opens MGTrack, it automatically logs in as today’s assigned crew and truck.',
      'Reassigning Phones Any Day: When a different driver or truck uses that same phone on another day, just update Today’s pairing in the office — the phone updates automatically without re-typing passwords.',
    ],
  },
  {
    id: 'quickstart-phone-directory-table',
    category: 'quickstart',
    title: 'Quick Start 2: Phone Directory Table',
    summary:
      'Keep a clean record of who holds each company phone, its SIM number, Gmail account, app login username, password, and any extra office columns.',
    bullets: [
      'Where to find it: Open Directory & Fleet -> Phone Directory (available to Site Admins and authorized Staff Encoders).',
      'Safe Password Handling: Manually encoded app passwords stay hidden behind dots (••••••••) until you click Show, with 1-click Copy buttons for quick phone setup.',
      'Custom Columns: Click "Customize Columns" to add, rename, or remove columns (for example: SIM Carrier, Phone Model, IMEI, GCash/Load Plan, or Remarks).',
    ],
  },
  {
    id: 'quickstart-displays-tv',
    category: 'quickstart',
    title: 'Quick Start 3: Switch Screen Size (Phone, Tablet, Desktop, TV)',
    summary:
      'Use the Display Setup button at the top right (or "TV View" on Live Map) to fit whatever screen you are looking at.',
    bullets: [
      'Phone / Handheld: Single-column view with big 44px+ buttons and bottom thumb tabs.',
      'Tablet / Cab Mount: Side-by-side Stops & Route Map with large easy-to-tap buttons for trucks.',
      'TV / Office Wallboard: Full-screen large-type map view with high-contrast remote D-pad highlights for office monitors and Smart TVs.',
    ],
  },
  {
    id: 'quickstart-daily-workflow',
    category: 'quickstart',
    title: 'Quick Start 4: Simple Daily Routine for Drivers & Dispatch',
    summary:
      'Everything in MGTrack follows three simple steps each day.',
    bullets: [
      '1. Morning Dispatch: Office staff assign stops under the Dispatch tab and monitor live truck locations on Live Map.',
      '2. On the Road: Drivers tap "1-Tap Confirm" or "POD Details" at each store stop — even if mobile signal drops.',
      '3. End of Shift: Open Daily Reports to view route history, animated Trip Replay, delivery totals, and exportable spreadsheets.',
    ],
  },
  {
    id: 'gps-accuracy-pipeline',
    category: 'accuracy',
    title: 'How MGTrack Keeps GPS Tracking Accurate',
    summary:
      'Every GPS update passes through high-accuracy sampling, jitter filtering, and road map-matching before appearing on the Live Map.',
    bullets: [
      'Hardware High-Accuracy GPS: Requests enableHighAccuracy: true from the device chip rather than rough cell-tower estimates.',
      'Walk Excursion vs. GPS Jitter: Separates small GPS drift (< 10 m) from a real walk away from the parked truck, showing a clear Walk +X m tether.',
      'Walk / Off-Road Precision Mode: Drivers can turn on high-precision capture in the Route Map tab to trace footpaths, gated yards, and building entrances.',
      'Road Snapping: Aligns highway driving cleanly onto roads while keeping real off-road paths visible.',
    ],
  },
  {
    id: 'field-phone-checklist',
    category: 'accuracy',
    title: 'Driver Phone Setup Checklist (Do Once Per Phone)',
    summary:
      'Turn on these basic phone settings once so GPS tracking stays reliable all shift.',
    bullets: [
      'Location Mode: Turn on High Accuracy / Precise Location in Android or iPhone Settings.',
      'Battery Setting: Set Chrome or the installed MGTrack app battery usage to Unrestricted so the phone does not pause GPS in the pocket.',
      'Keep Screen Awake & Charged: Keep the phone plugged into a cab charger on long delivery routes.',
      'Avoid Mock GPS Apps: Fake location apps trigger an immediate dispatcher alert.',
    ],
  },
  {
    id: 'offline-30s-sync',
    category: 'offline',
    title: 'Offline Mode & Automatic Sync in Dead Signal Areas',
    summary:
      'Weak signal inside rural areas never loses route history, delivery confirmations, or store pins.',
    bullets: [
      'Saves Automatically on the Phone: GPS points, delivery confirmations, and messages wait safely in local phone storage when signal drops.',
      'Header Counter: Whenever offline, the top bar shows "Offline · N unsynced" so drivers can see what is waiting to upload.',
      'Automatic Upload: As soon as internet returns (or matches your Smart Sync Wi-Fi/battery rule), saved deliveries and GPS points upload automatically.',
      'Manual Backup: Drivers can save a backup file anytime under Sync & App -> Export Route JSON.',
    ],
  },
  {
    id: 'phones-tablets-ios-tv',
    category: 'devices',
    title: 'Using MGTrack on Android, iPhone, iPad, Tablets & Smart TVs',
    summary:
      'Install MGTrack as an app icon or open it full screen on any screen size.',
    bullets: [
      'Android Phones & Tablets: Open MGTrack in Chrome -> tap Install App (or Menu -> Add to Home Screen).',
      'iPhone & iPad: Open in Safari -> Share icon -> Add to Home Screen.',
      'Smart TVs & Office Monitors: Open Live Map, click "TV View" (or choose TV / Office Wallboard in Display Setup) for full-bleed wallboard view.',
    ],
  },
  {
    id: 'apk-ipa-wrapper',
    category: 'devices',
    title: 'Android (.apk) & iOS (.ipa) Native App Builder Kit',
    summary:
      'MGTrack works right away as an installable web app, and you can also download the pre-configured Capacitor Starter Kit to compile an Android .apk.',
    bullets: [
      'Download Capacitor Project (.zip): Click "Download Capacitor Project (.zip)" below (or in Mobile App -> Sync & App) to get the ready-to-build project with this server URL and GitHub Actions .apk builder.',
      'When to build the APK: Recommended when drivers lock their phone screen or switch apps for hours and need nonstop background GPS recording.',
    ],
  },
  {
    id: 'faq-mobile-testing',
    category: 'faqs',
    title: 'FAQ: How can I test mobile tracking right away?',
    summary:
      'You can test on any phone browser or desktop simulator right now over HTTPS.',
    bullets: [
      '1. Always open the https:// link (phones block GPS on plain http:// addresses).',
      '2. Sign in with the sample Driver account (arnold.t) or register a new phone from the login screen.',
      '3. On Desktop Live Map, click "Demo Trucks" to watch sample trucks move and trigger store arrival alerts.',
    ],
  },
  {
    id: 'faq-geofence-breach',
    category: 'faqs',
    title: 'FAQ: How do Map Zone Alerts & Daily Reports work?',
    summary:
      'When a truck enters or leaves a saved customer zone, MGTrack logs the time automatically.',
    bullets: [
      'Live Notifications: Dispatchers see instant arrival/departure popups on the Live Map.',
      'Daily Reports: Arrival time, departure time, and minutes spent at each stop automatically fill the Daily Report.',
    ],
  },
  {
    id: 'faq-battery-status',
    category: 'faqs',
    title: 'FAQ: What does Phone Battery in Trucks & Crew show?',
    summary:
      'Each truck row shows the current phone battery percentage from the paired driver handset.',
    bullets: [
      'Green means 50%+, Amber means 20–49%, and Red (LOW) means under 20% so dispatchers can remind drivers to plug in.',
    ],
  },
];

interface HelpFaqModalProps {
  onClose: () => void;
  onRestoreQuickStart?: () => void;
}

export const HelpFaqModal: React.FC<HelpFaqModalProps> = ({ onClose, onRestoreQuickStart }) => {
  const [category, setCategory] = useState<HelpCategory>('all');
  const [query, setQuery] = useState('');
  const [downloadingKit, setDownloadingKit] = useState(false);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return HELP_ENTRIES.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!term) return true;
      return (
        item.title.toLowerCase().includes(term) ||
        item.summary.toLowerCase().includes(term) ||
        item.bullets.some((b) => b.toLowerCase().includes(term))
      );
    });
  }, [category, query]);

  const handleDownloadNativeKit = async () => {
    setDownloadingKit(true);
    try {
      await apiDownloadFile('/api/mobile/native-project.zip', 'mgtrack-capacitor-app.zip');
    } finally {
      setDownloadingKit(false);
    }
  };

  const tabs: Array<{ id: HelpCategory; label: string; icon: React.ReactNode }> = [
    { id: 'all', label: 'All Topics', icon: <HelpCircle className="w-3.5 h-3.5" /> },
    { id: 'quickstart', label: 'Quick Start (Beginners)', icon: <Sparkles className="w-3.5 h-3.5" /> },
    { id: 'accuracy', label: 'GPS & Phone Tips', icon: <Compass className="w-3.5 h-3.5" /> },
    { id: 'offline', label: 'Offline & Sync', icon: <WifiOff className="w-3.5 h-3.5" /> },
    { id: 'devices', label: 'Screens, TV & APK', icon: <Monitor className="w-3.5 h-3.5" /> },
    { id: 'faqs', label: 'FAQs', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Beginner Guide, Field Tips and FAQs"
      className="fixed inset-0 z-[1250] bg-slate-900/60 flex items-center justify-center p-3 sm:p-5"
    >
      <div className="bg-white border border-[#dce5ea] rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden text-[#0f172a]">
        <div className="px-5 py-4 bg-[#12334b] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <HelpCircle className="w-5 h-5 text-[#5eead4] shrink-0" />
            <div>
              <h2 className="font-bold text-base leading-tight">
                Beginner Guide, Field Tips &amp; FAQs
              </h2>
              <p className="text-[11px] text-slate-300">
                Simple step-by-step help for drivers, dispatchers &amp; phone setup
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Help and FAQs"
            className="min-w-[40px] min-h-[40px] rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 border-b border-[#eef3f6] space-y-3 bg-[#f8fafb] shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-[#5b6e7d] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search help topics (e.g. register phone, logins, password, TV, offline, APK)…"
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#dce5ea] bg-white text-xs text-[#0f172a]"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {tabs.map((t) => {
              const active = category === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setCategory(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#0f766e] text-white'
                      : 'bg-white border border-[#dce5ea] text-[#334155] hover:bg-[#eef3f6]'
                  }`}
                >
                  {t.icon}
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#5b6e7d]">
              No matching help articles or FAQs found for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filtered.map((entry) => (
              <section
                key={entry.id}
                className="border border-[#dce5ea] rounded-xl p-4 space-y-2.5 bg-white"
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-bold text-sm text-[#12334b]">{entry.title}</h3>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#0f766e] shrink-0">
                    {entry.category}
                  </span>
                </div>
                <p className="text-xs text-[#475569] leading-relaxed">{entry.summary}</p>
                <ul className="space-y-1.5 pt-1">
                  {entry.bullets.map((b, i) => (
                    <li key={i} className="flex items-start gap-2 text-xs text-[#0f172a]">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#0f766e] shrink-0 mt-0.5" />
                      <span className="leading-snug">{b}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>

        <div className="px-5 py-3 border-t border-[#dce5ea] bg-[#f8fafb] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadNativeKit}
              disabled={downloadingKit}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#dce5ea] bg-white hover:bg-[#eef3f6] text-xs font-semibold text-[#12334b] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Smartphone className="w-4 h-4 text-[#075fc5]" />
              <Download className="w-3.5 h-3.5" />
              {downloadingKit ? 'Packaging ZIP…' : 'Download Capacitor Project (.zip)'}
            </button>
            {onRestoreQuickStart && (
              <button
                type="button"
                onClick={() => {
                  onRestoreQuickStart();
                  onClose();
                }}
                className="min-h-[40px] px-3 rounded-xl border border-[#cce7d2] bg-[#eaf7ef] hover:bg-[#d8f1e2] text-xs font-semibold text-[#0f766e] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Show Top Welcome Banner
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-5 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-bold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
