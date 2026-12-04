import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileCheck2,
  Flame,
  Fuel,
  Medal,
  Play,
  Printer,
  Sparkles,
  Star,
  Trophy,
  UserCheck,
  X,
} from 'lucide-react';
import { apiDownloadCsv, apiFetch } from '../client/api';
import type {
  CompletedShiftScope,
  CustomerVisitReportRow,
  DailyReportResponse,
  DriverLeaderboardEntry,
  FleetLeaderboardSummary,
  FleetTruck,
} from '../shared/types';

const ReportsTrendChart = lazy(() =>
  import('./ReportsTrendChart').then((m) => ({ default: m.ReportsTrendChart }))
);
const TripReplaySection = lazy(() =>
  import('./TripReplaySection').then((m) => ({ default: m.TripReplaySection }))
);

function manilaToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function formatDurationMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  if (safe < 60) return `${safe}m`;
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

function idleShareLabel(
  pct: number,
  shiftMinutes: number
): { text: string; className: string } {
  if (shiftMinutes <= 0) {
    return { text: '—', className: 'text-[#64748b]' };
  }
  if (pct >= 35) {
    return { text: `${pct}% · High idle`, className: 'text-[#b45309]' };
  }
  if (pct >= 20) {
    return { text: `${pct}% · Moderate`, className: 'text-[#0369a1]' };
  }
  return { text: `${pct}% · Normal`, className: 'text-[#0f766e]' };
}

export const DailyReportsPage: React.FC = () => {
  const [date, setDate] = useState(manilaToday);
  const [truckFilter, setTruckFilter] = useState('');
  const [driverFilter, setDriverFilter] = useState('');
  const [shiftScope, setShiftScope] = useState<CompletedShiftScope>('all');
  const [trucks, setTrucks] = useState<FleetTruck[]>([]);
  const [report, setReport] = useState<DailyReportResponse | null>(null);
  const [expandedDriverId, setExpandedDriverId] = useState<number | null>(null);
  const [expandedSummaryDriver, setExpandedSummaryDriver] = useState<string | null>(null);
  const [podModalRow, setPodModalRow] = useState<CustomerVisitReportRow | null>(null);
  const [viewMode, setViewMode] = useState<'summary' | 'drivers' | 'trips' | 'replay' | 'leaderboard' | 'customers' | 'alerts'>('summary');
  const [leaderboardSort, setLeaderboardSort] = useState<'score' | 'ontime' | 'stops' | 'efficiency'>('score');
  const [leaderboardSearch, setLeaderboardSearch] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  // Trip Replay query state (heavy Leaflet map loads lazily only when Trip Replay tab is opened)
  const [replayTruck, setReplayTruck] = useState('');
  const [replayDate, setReplayDate] = useState(manilaToday);
  const [replayStartTime, setReplayStartTime] = useState('00:00');
  const [replayEndTime, setReplayEndTime] = useState('23:59');

  useEffect(() => {
    apiFetch<{ trucks: FleetTruck[] }>('/api/fleet')
      .then((res) => {
        setTrucks(res.trucks);
        if (res.trucks[0]) {
          setReplayTruck((prev) => prev || res.trucks[0].plate_number);
        }
      })
      .catch(() => {});
  }, []);

  const loadReport = async () => {
    const params = new URLSearchParams({ date, shift_scope: shiftScope });
    if (truckFilter) params.set('truck', truckFilter);
    if (driverFilter) params.set('driver', driverFilter);
    const res = await apiFetch<DailyReportResponse>(`/api/reports/daily?${params.toString()}`);
    setLoadError(null);
    setReport(res);
  };

  useEffect(() => {
    loadReport().catch((err: unknown) => {
      setLoadError(err instanceof Error ? err.message : 'Unable to load daily report.');
    });
  }, [date, truckFilter, driverFilter, shiftScope]);

  const handleExportCsv = async (
    exportView: 'summary' | 'drivers' | 'trips' | 'leaderboard' | 'customers' | 'alerts' | 'shifts' = viewMode === 'replay' ? 'trips' : viewMode,
    overrideDriver?: string
  ) => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const effectiveDriver = overrideDriver !== undefined ? overrideDriver : driverFilter;
      const params = new URLSearchParams({
        date,
        shift_scope: shiftScope,
        view: exportView,
      });
      if (truckFilter) params.set('truck', truckFilter);
      if (effectiveDriver) params.set('driver', effectiveDriver);

      const filenameByView: Record<typeof exportView, string> = {
        summary: `mgtrack-driver-shift-summary-${shiftScope}-${date}.csv`,
        shifts: `mgtrack-completed-shifts-detail-${shiftScope}-${date}.csv`,
        drivers: `mgtrack-daily-driver-shifts-${date}.csv`,
        trips: `mgtrack-trip-summary-${date}.csv`,
        leaderboard: `mgtrack-fleet-leaderboard-${date}.csv`,
        customers: `mgtrack-customer-visits-${date}.csv`,
        alerts: `mgtrack-compliance-alerts-${date}.csv`,
      };

      await apiDownloadCsv(
        `/api/reports/daily/csv?${params.toString()}`,
        filenameByView[exportView]
      );
      setLoadError(null);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Unable to export CSV report.');
    } finally {
      setIsExporting(false);
    }
  };

  const scopeOptions: Array<{ id: CompletedShiftScope; label: string }> = [
    { id: 'all', label: 'All Completed' },
    { id: '30d', label: 'Last 30 Days' },
    { id: '7d', label: 'Last 7 Days' },
    { id: 'date', label: `Date (${date})` },
  ];

  return (
    <div className="space-y-4">
      {/* Filter & Export Bar */}
      <div className="bg-white border border-[#dce5ea] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-mono"
          />
          <select
            value={truckFilter}
            onChange={(e) => setTruckFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-mono"
          >
            <option value="">All Trucks</option>
            {trucks.map((t) => (
              <option key={t.id} value={t.plate_number}>
                {t.plate_number}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={driverFilter}
            onChange={(e) => setDriverFilter(e.target.value)}
            placeholder="Filter driver / agent…"
            className="px-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs"
          />
        </div>

        <div className="flex items-center gap-2 no-print">
          <button
            type="button"
            disabled={isExporting || !report}
            onClick={() => handleExportCsv(viewMode === 'replay' ? 'trips' : viewMode)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] disabled:opacity-50 text-xs font-semibold text-[#0f172a] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#0f766e]" />
            {isExporting ? 'Exporting…' : 'Export to CSV'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#12334b] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" /> Print / PDF
          </button>
        </div>
      </div>

      {loadError && (
        <div className="bg-[#fff0ef] border border-[#efc5c1] text-[#9e413d] px-4 py-2 rounded-xl text-xs font-semibold">
          {loadError}
        </div>
      )}

      {/* Daily KPI Metrics Row */}
      {report && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-white border border-[#dce5ea] rounded-xl p-3.5">
            <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase">Active Trucks</div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#0f172a] mt-1">
              {report.totals.active_drivers}
            </div>
          </div>
          <div className="bg-white border border-[#dce5ea] rounded-xl p-3.5">
            <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase">True Route Km</div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#0f172a] mt-1">
              {report.totals.total_distance_km} km
            </div>
          </div>
          <div className="bg-white border border-[#dce5ea] rounded-xl p-3.5">
            <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase">Stops Done</div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#0f766e] mt-1">
              {report.totals.deliveries_completed}/{report.totals.deliveries_planned}
            </div>
          </div>
          <div className="bg-white border border-[#dce5ea] rounded-xl p-3.5">
            <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase">Full Delivered</div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#0f172a] mt-1">
              {report.totals.cylinders_delivered}{' '}
              <span className="text-xs font-normal text-[#5b6e7d]">
                / {report.totals.load_out_total} out
              </span>
            </div>
          </div>
          <div className="bg-white border border-[#dce5ea] rounded-xl p-3.5">
            <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase">Empties In</div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#075fc5] mt-1">
              {report.totals.empties_collected}
            </div>
          </div>
          <div className="bg-white border border-[#dce5ea] rounded-xl p-3.5">
            <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase">Alerts</div>
            <div
              className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                report.totals.alerts_count > 0 ? 'text-[#dc2626]' : 'text-[#0f766e]'
              }`}
            >
              {report.totals.alerts_count}
            </div>
          </div>
        </div>
      )}

      {/* 7-Day Delivery Distance Trend Chart (Lazy Recharts Bundle) */}
      {report && (
        <Suspense
          fallback={
            <div className="bg-white border border-[#dce5ea] rounded-xl p-6 text-center text-xs font-semibold text-[#5b6e7d]">
              Loading 7-day trend chart…
            </div>
          }
        >
          <ReportsTrendChart distanceTrend={report.distance_trend_7d} />
        </Suspense>
      )}

      {/* Report Sub-tabs */}
      <div className="bg-white border border-[#dce5ea] rounded-xl overflow-hidden">
        <div className="flex overflow-x-auto border-b border-[#dce5ea] px-4 gap-6 text-xs font-semibold no-print">
          <button
            type="button"
            onClick={() => setViewMode('summary')}
            className={`py-3 border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'summary'
                ? 'border-[#0f766e] text-[#0f766e]'
                : 'border-transparent text-[#5b6e7d]'
            }`}
          >
            Completed Shifts Summary ({report?.completed_shift_totals.completed_shifts_count ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('drivers')}
            className={`py-3 border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'drivers'
                ? 'border-[#0f766e] text-[#0f766e]'
                : 'border-transparent text-[#5b6e7d]'
            }`}
          >
            Daily By Driver ({report?.driver_summaries.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('trips')}
            className={`py-3 border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'trips'
                ? 'border-[#0f766e] text-[#0f766e]'
                : 'border-transparent text-[#5b6e7d]'
            }`}
          >
            Trip Summary &amp; Fuel ({report?.driver_summaries.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('replay')}
            className={`py-3 border-b-2 whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5 ${
              viewMode === 'replay'
                ? 'border-[#075fc5] text-[#075fc5]'
                : 'border-transparent text-[#5b6e7d]'
            }`}
          >
            <Play className="w-3.5 h-3.5" />
            Trip Replay
          </button>
          <button
            type="button"
            onClick={() => setViewMode('leaderboard')}
            className={`py-3 border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'leaderboard'
                ? 'border-[#0f766e] text-[#0f766e]'
                : 'border-transparent text-[#5b6e7d]'
            }`}
          >
            Fleet Leaderboard ({report?.leaderboard?.all_drivers.length ?? report?.driver_summaries.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('customers')}
            className={`py-3 border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'customers'
                ? 'border-[#0f766e] text-[#0f766e]'
                : 'border-transparent text-[#5b6e7d]'
            }`}
          >
            By Customer &amp; POD ({report?.customer_visits.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('alerts')}
            className={`py-3 border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'alerts'
                ? 'border-[#dc2626] text-[#dc2626]'
                : 'border-transparent text-[#5b6e7d]'
            }`}
          >
            Compliance Alerts ({report?.exception_alerts.length ?? 0})
          </button>
        </div>

        {/* Completed Shifts Summary View */}
        {report && viewMode === 'summary' && (
          <div>
            {/* Scope Selector + Context Line */}
            <div className="px-4 py-3 bg-[#f8fafb] border-b border-[#dce5ea] flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#475569]">
                Automatic totals for delivery distance and stationary idle time across completed shifts per driver.
              </div>
              <div className="inline-flex items-center border border-[#dce5ea] rounded-lg bg-white overflow-hidden no-print">
                {scopeOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setShiftScope(opt.id)}
                    className={`px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap shrink-0 border-r last:border-r-0 border-[#dce5ea] cursor-pointer ${
                      shiftScope === opt.id
                        ? 'bg-[#12334b] text-white'
                        : 'text-[#475569] hover:bg-[#f4f7f9]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Unboxed Hairline-Divided Summary Totals Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#dce5ea] border-b border-[#dce5ea]">
              <div className="px-4 py-3">
                <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase">
                  Drivers With Shifts
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-[#0f172a] mt-0.5">
                  {report.completed_shift_totals.drivers_count}
                </div>
                <div className="text-[11px] text-[#5b6e7d] font-mono tabular-nums">
                  {report.completed_shift_totals.total_cylinders_delivered} cylinders delivered
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase">
                  Completed Shifts
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-[#0f172a] mt-0.5">
                  {report.completed_shift_totals.completed_shifts_count}
                </div>
                <div className="text-[11px] text-[#5b6e7d] font-mono tabular-nums">
                  {formatDurationMinutes(report.completed_shift_totals.total_shift_minutes)} shift time
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase">
                  Total Delivery Distance
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-[#0f766e] mt-0.5">
                  {report.completed_shift_totals.total_distance_km} km
                </div>
                <div className="text-[11px] text-[#5b6e7d] font-mono tabular-nums">
                  {report.completed_shift_totals.completed_shifts_count > 0
                    ? `${(
                        report.completed_shift_totals.total_distance_km /
                        report.completed_shift_totals.completed_shifts_count
                      ).toFixed(2)} km avg / shift`
                    : 'No completed runs'}
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[11px] font-semibold text-[#5b6e7d] uppercase">
                  Total Idle Time
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-[#b45309] mt-0.5">
                  {formatDurationMinutes(report.completed_shift_totals.total_idle_minutes)}
                </div>
                <div className="text-[11px] text-[#5b6e7d] font-mono tabular-nums">
                  {report.completed_shift_totals.idle_share_pct}% idle ·{' '}
                  {formatDurationMinutes(report.completed_shift_totals.total_driving_minutes)} driving
                </div>
              </div>
            </div>

            {/* Per-Driver Completed Shifts Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#f8fafb] text-[#5b6e7d] border-b border-[#dce5ea]">
                    <th className="text-left px-4 py-2.5 font-semibold">Driver</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Shifts</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Total Distance</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Total Idle Time</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Driving Time</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Idle Share</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Delivered</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Breakdown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f6]">
                  {report.completed_shift_summaries.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-xs text-[#5b6e7d]">
                        <div>No completed shifts match the current filter or date range.</div>
                        {(shiftScope !== 'all' || truckFilter || driverFilter) && (
                          <button
                            type="button"
                            onClick={() => {
                              setShiftScope('all');
                              setTruckFilter('');
                              setDriverFilter('');
                            }}
                            className="mt-2 inline-flex items-center px-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-semibold text-[#12334b] hover:bg-[#f4f7f9] cursor-pointer"
                          >
                            Show All Completed Shifts
                          </button>
                        )}
                      </td>
                    </tr>
                  ) : (
                    report.completed_shift_summaries.map((summary) => {
                      const open = expandedSummaryDriver === summary.driver_key;
                      const share = idleShareLabel(
                        summary.idle_share_pct,
                        summary.total_shift_minutes
                      );
                      return (
                        <React.Fragment key={summary.driver_key}>
                          <tr className="hover:bg-[#f8fafb]">
                            <td className="px-4 py-3">
                              <div className="font-semibold text-[#0f172a]">
                                {summary.driver_name}
                              </div>
                              <div className="text-[11px] font-mono text-[#5b6e7d]">
                                {summary.truck_plates.join(', ')}
                                {summary.agent_names.length > 0
                                  ? ` · Helper: ${summary.agent_names.join(', ')}`
                                  : ''}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-[#12334b]">
                              <div>{summary.completed_shifts_count}</div>
                              <div className="text-[11px] font-normal text-[#5b6e7d]">
                                Last {summary.last_shift_date}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums">
                              <div className="font-bold text-[#0f766e]">
                                {summary.total_distance_km} km
                              </div>
                              <div className="text-[11px] text-[#5b6e7d]">
                                Avg {summary.avg_distance_per_shift_km} km/shift
                                {summary.has_estimated_distance ? ' · Stop est.' : ''}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums">
                              <div className="font-bold text-[#b45309]">
                                {formatDurationMinutes(summary.total_idle_minutes)}
                              </div>
                              <div className="text-[11px] text-[#5b6e7d]">
                                {summary.total_idle_stops_count} stop
                                {summary.total_idle_stops_count === 1 ? '' : 's'}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-[#0f172a]">
                              <div>{formatDurationMinutes(summary.total_driving_minutes)}</div>
                              <div className="text-[11px] text-[#5b6e7d]">
                                of {formatDurationMinutes(summary.total_shift_minutes)}
                              </div>
                            </td>
                            <td className={`px-3 py-3 font-mono tabular-nums font-semibold ${share.className}`}>
                              {share.text}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums">
                              <div className="font-semibold text-[#0f172a]">
                                {summary.total_cylinders_delivered} cyl
                              </div>
                              <div className="text-[11px] text-[#5b6e7d]">
                                {summary.total_deliveries_completed} stops
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSummaryDriver(open ? null : summary.driver_key)
                                }
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[#075fc5] whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                Shifts{' '}
                                {open ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </td>
                          </tr>
                          {open && (
                            <tr>
                              <td colSpan={8} className="bg-[#f8fafb] px-6 py-3 border-t border-[#eef3f6]">
                                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                  <div className="text-[11px] font-bold uppercase text-[#5b6e7d]">
                                    Completed Shift Breakdown ({summary.shifts.length} shifts)
                                  </div>
                                  <button
                                    type="button"
                                    disabled={isExporting}
                                    onClick={() => handleExportCsv('shifts', summary.driver_name)}
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0f766e] hover:underline whitespace-nowrap shrink-0 cursor-pointer no-print"
                                  >
                                    <Download className="w-3 h-3" /> Export shift rows (.csv)
                                  </button>
                                </div>
                                <div className="overflow-x-auto">
                                  <table className="w-full text-[11px]">
                                    <thead>
                                      <tr className="text-[#5b6e7d] border-b border-[#dce5ea]">
                                        <th className="text-left py-1.5 pr-3 font-semibold">Date / Run</th>
                                        <th className="text-left py-1.5 pr-3 font-semibold">Truck / Route</th>
                                        <th className="text-left py-1.5 pr-3 font-semibold">Window</th>
                                        <th className="text-right py-1.5 px-2 font-semibold">Distance</th>
                                        <th className="text-right py-1.5 px-2 font-semibold">Idle Time</th>
                                        <th className="text-right py-1.5 px-2 font-semibold">Driving</th>
                                        <th className="text-right py-1.5 pl-2 font-semibold">Delivered</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[#e2e8f0]">
                                      {summary.shifts.map((shift) => {
                                        const sourceLabel =
                                          shift.distance_source === 'gps'
                                            ? `GPS (${shift.gps_points_count} pts)`
                                            : shift.distance_source === 'estimated_stops'
                                            ? 'Stop est.'
                                            : 'No GPS';
                                        return (
                                          <tr key={shift.run_id}>
                                            <td className="py-1.5 pr-3 font-mono tabular-nums text-[#0f172a]">
                                              {shift.run_date} · Run #{shift.run_number}
                                            </td>
                                            <td className="py-1.5 pr-3">
                                              <span className="font-mono font-semibold text-[#12334b]">
                                                {shift.truck_plate}
                                              </span>
                                              {shift.route_name ? (
                                                <span className="text-[#5b6e7d]"> · {shift.route_name}</span>
                                              ) : null}
                                            </td>
                                            <td className="py-1.5 pr-3 font-mono tabular-nums text-[#475569]">
                                              {shift.shift_start ? shift.shift_start.slice(11, 16) : '—'} –{' '}
                                              {shift.shift_end ? shift.shift_end.slice(11, 16) : '—'} (
                                              {formatDurationMinutes(shift.shift_minutes)})
                                            </td>
                                            <td className="py-1.5 px-2 text-right font-mono tabular-nums">
                                              <span className="font-semibold text-[#0f766e]">
                                                {shift.distance_km} km
                                              </span>{' '}
                                              <span className="text-[#64748b]">· {sourceLabel}</span>
                                            </td>
                                            <td className="py-1.5 px-2 text-right font-mono tabular-nums text-[#b45309]">
                                              {formatDurationMinutes(shift.idle_minutes)} (
                                              {shift.idle_stops_count} stops)
                                            </td>
                                            <td className="py-1.5 px-2 text-right font-mono tabular-nums text-[#0f172a]">
                                              {formatDurationMinutes(shift.driving_minutes)}
                                            </td>
                                            <td className="py-1.5 pl-2 text-right font-mono tabular-nums text-[#475569]">
                                              {shift.cylinders_delivered} cyl · {shift.deliveries_completed}/
                                              {shift.deliveries_planned}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Driver / Agent Reconciliation Table */}
        {report && viewMode === 'drivers' && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#f8fafb] text-[#5b6e7d] border-b border-[#dce5ea]">
                  <th className="text-left px-4 py-2.5 font-semibold">Truck / Crew</th>
                  <th className="text-left px-3 py-2.5 font-semibold">Shift</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Km / Idle</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Load Out</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Full Del</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Empties</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Ret Full</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Variance</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Stops</th>
                  <th className="text-right px-4 py-2.5 font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f6]">
                {report.driver_summaries.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-xs text-[#5b6e7d]">
                      No active driver or truck runs recorded for {date}.
                    </td>
                  </tr>
                ) : (
                  report.driver_summaries.map((ds) => {
                  const open = expandedDriverId === ds.device_id;
                  return (
                    <React.Fragment key={ds.device_id}>
                      <tr className="hover:bg-[#f8fafb]">
                        <td className="px-4 py-2.5">
                          <div className="font-mono font-bold text-[#12334b]">
                            {ds.truck_plate}
                          </div>
                          <div className="text-[#5b6e7d]">
                            {ds.driver_name}
                            {ds.route_name ? ` · ${ds.route_name}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-[#475569]">
                          {ds.shift_start ? ds.shift_start.slice(11, 16) : '—'} –{' '}
                          {ds.shift_end ? ds.shift_end.slice(11, 16) : 'Live'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          <div>{ds.distance_km} km</div>
                          <div className="text-[11px] text-[#5b6e7d]">
                            {formatDurationMinutes(ds.idle_minutes ?? 0)} idle
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {ds.load_out_full}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[#0f766e]">
                          {ds.cylinders_delivered}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#075fc5]">
                          {ds.empties_collected}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {ds.returned_full ?? '—'}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono font-bold tabular-nums ${
                            ds.load_variance !== 0 ? 'text-[#dc2626]' : 'text-[#0f766e]'
                          }`}
                        >
                          {ds.returned_full != null ? ds.load_variance : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {ds.deliveries_completed}/{ds.deliveries_planned}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedDriverId(open ? null : ds.device_id)
                            }
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#075fc5] cursor-pointer"
                          >
                            Timeline {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        </td>
                      </tr>
                      {open && (
                        <tr>
                          <td colSpan={10} className="bg-[#f8fafb] px-6 py-3">
                            <div className="text-[11px] font-bold uppercase text-[#5b6e7d] mb-2">
                              Chronological Shift Activity ({ds.timeline.length} entries)
                            </div>
                            <div className="space-y-1.5">
                              {ds.timeline.map((item) => (
                                <div
                                  key={item.id}
                                  className="flex items-start justify-between gap-4 text-xs"
                                >
                                  <div>
                                    <span className="font-semibold text-[#0f172a]">
                                      {item.title}
                                    </span>
                                    <span className="text-[#5b6e7d] ml-2">{item.subtitle}</span>
                                  </div>
                                  <span className="font-mono text-[#64748b] shrink-0">
                                    {item.time.slice(11, 16)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                }))}
              </tbody>
            </table>
          </div>
        )}

        {/* Trip Summary & Fuel Estimates View */}
        {report && viewMode === 'trips' && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#f8fafb] text-[#5b6e7d] border-b border-[#dce5ea]">
                  <th className="text-left px-4 py-2.5 font-semibold">Truck / Driver</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Total Distance</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Engine-On Time</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Fuel Est. (L)</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Avg / Max Speed</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Idle Time</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Geofence Visits</th>
                  <th className="text-right px-4 py-2.5 font-semibold no-print">Replay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f6]">
                {report.driver_summaries.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-xs text-[#5b6e7d]">
                      No trip summary data recorded for {date}.
                    </td>
                  </tr>
                ) : (
                  report.driver_summaries.map((ds) => (
                    <tr key={ds.device_id} className="hover:bg-[#f8fafb]">
                      <td className="px-4 py-2.5">
                        <div className="font-mono font-bold text-[#12334b]">{ds.truck_plate}</div>
                        <div className="text-[#5b6e7d]">{ds.driver_name}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[#0f766e]">
                        {ds.distance_km} km
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#0f172a]">
                        {formatDurationMinutes(ds.engine_on_minutes ?? ds.active_minutes)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#b45309] font-semibold">
                        {ds.fuel_consumption_liters ?? 0} L
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#475569]">
                        {ds.avg_speed_kmh} / {ds.max_speed_kmh} km/h
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#b45309]">
                        {formatDurationMinutes(ds.idle_minutes ?? 0)} ({ds.idle_stops_count ?? 0} stops)
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {ds.geofences_visited_count} visited
                      </td>
                      <td className="px-4 py-2.5 text-right no-print">
                        <button
                          type="button"
                          onClick={() => {
                            setReplayTruck(ds.truck_plate);
                            setReplayDate(date);
                            setReplayStartTime('00:00');
                            setReplayEndTime('23:59');
                            setViewMode('replay');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] text-[#075fc5] text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" /> Replay
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Interactive Historical Trip Replay View (Lazy Leaflet Bundle) */}
        {viewMode === 'replay' && (
          <Suspense
            fallback={
              <div className="p-8 text-center text-xs font-semibold text-[#5b6e7d]">
                Loading Trip Replay map…
              </div>
            }
          >
            <TripReplaySection
              trucks={trucks}
              replayTruck={replayTruck}
              setReplayTruck={setReplayTruck}
              replayDate={replayDate}
              setReplayDate={setReplayDate}
              replayStartTime={replayStartTime}
              setReplayStartTime={setReplayStartTime}
              replayEndTime={replayEndTime}
              setReplayEndTime={setReplayEndTime}
            />
          </Suspense>
        )}

        {/* Fleet Performance Leaderboard View */}
        {report && viewMode === 'leaderboard' && (() => {
          const lb = report.leaderboard;
          const driversList = lb?.all_drivers || [];

          let filtered = driversList;
          if (leaderboardSearch.trim()) {
            const q = leaderboardSearch.trim().toLowerCase();
            filtered = filtered.filter(
              (d) =>
                d.driver_name.toLowerCase().includes(q) ||
                (d.agent_name || '').toLowerCase().includes(q) ||
                d.truck_plate.toLowerCase().includes(q)
            );
          }

          const sorted = [...filtered].sort((a, b) => {
            if (leaderboardSort === 'ontime')
              return (
                b.on_time_arrivals_pct - a.on_time_arrivals_pct ||
                b.overall_score - a.overall_score
              );
            if (leaderboardSort === 'stops')
              return (
                b.deliveries_completed - a.deliveries_completed ||
                b.overall_score - a.overall_score
              );
            if (leaderboardSort === 'efficiency')
              return (
                b.fuel_efficiency_km_per_liter - a.fuel_efficiency_km_per_liter ||
                b.overall_score - a.overall_score
              );
            return b.overall_score - a.overall_score || a.rank - b.rank;
          });

          const podium = lb?.top_performers || sorted.slice(0, 3);

          return (
            <div className="space-y-4 p-4">
              {/* Fleet Summary Header */}
              <div className="bg-[#f8fafb] border border-[#dce5ea] rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-bold text-[#12334b] flex items-center gap-2">
                    <Trophy className="w-4 h-4 text-[#d97706]" />
                    <span>Fleet Performance Leaderboard</span>
                    <span className="text-xs px-2 py-0.5 rounded bg-[#12334b] text-white font-mono">
                      {date}
                    </span>
                  </h3>
                  <p className="text-xs text-[#5b6e7d] mt-0.5">
                    Rankings based on delivery completion, on-time customer arrivals, fuel &amp; idle efficiency, and safety compliance.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                  <div className="bg-white border border-[#dce5ea] px-3 py-1.5 rounded-lg">
                    <span className="text-[#64748b]">Fleet Avg Score:</span>{' '}
                    <span className="font-bold text-[#0f766e]">
                      {lb?.fleet_avg_score ?? 88} / 100
                    </span>
                  </div>
                  <div className="bg-white border border-[#dce5ea] px-3 py-1.5 rounded-lg">
                    <span className="text-[#64748b]">On-Time Rate:</span>{' '}
                    <span className="font-bold text-[#0284c7]">
                      {lb?.fleet_avg_on_time_pct ?? 92}%
                    </span>
                  </div>
                  <div className="bg-white border border-[#dce5ea] px-3 py-1.5 rounded-lg">
                    <span className="text-[#64748b]">Total Delivered:</span>{' '}
                    <span className="font-bold text-[#0f172a]">
                      {lb?.fleet_total_deliveries ?? 0} stops ({lb?.fleet_total_cylinders ?? 0} cyl)
                    </span>
                  </div>
                </div>
              </div>

              {/* Podium Highlight Cards */}
              {podium.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {podium.map((top, idx) => {
                    const isFirst = idx === 0;
                    const isSecond = idx === 1;
                    return (
                      <div
                        key={top.driver_name}
                        className={`p-4 rounded-xl border relative overflow-hidden flex flex-col justify-between ${
                          isFirst
                            ? 'bg-gradient-to-b from-[#fffbeb] to-white border-[#fde68a] shadow-xs'
                            : isSecond
                            ? 'bg-gradient-to-b from-[#f8fafc] to-white border-[#cbd5e1]'
                            : 'bg-gradient-to-b from-[#fff7ed] to-white border-[#fed7aa]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-3">
                            <div
                              className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm font-mono shrink-0 shadow-xs ${
                                isFirst
                                  ? 'bg-[#f59e0b] text-white ring-2 ring-[#fef3c7]'
                                  : isSecond
                                  ? 'bg-[#64748b] text-white ring-2 ring-[#e2e8f0]'
                                  : 'bg-[#b45309] text-white ring-2 ring-[#ffedd5]'
                              }`}
                            >
                              #{top.rank}
                            </div>
                            <div>
                              <div className="font-bold text-sm text-[#0f172a]">{top.driver_name}</div>
                              <div className="text-xs text-[#5b6e7d] font-mono">
                                {top.truck_plate} {top.agent_name ? `· Helper: ${top.agent_name}` : ''}
                              </div>
                            </div>
                          </div>
                          <span
                            className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                              isFirst
                                ? 'bg-[#fef3c7] text-[#92400e]'
                                : isSecond
                                ? 'bg-[#f1f5f9] text-[#334155]'
                                : 'bg-[#ffedd5] text-[#9a3412]'
                            }`}
                          >
                            {top.badge}
                          </span>
                        </div>

                        <div className="mt-4 pt-3 border-t border-[#dce5ea]/60 grid grid-cols-3 gap-2 text-center text-xs">
                          <div>
                            <div className="text-[10px] text-[#5b6e7d] uppercase font-semibold">Score</div>
                            <div className="font-bold font-mono text-sm text-[#0f766e]">
                              {top.overall_score}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#5b6e7d] uppercase font-semibold">On-Time</div>
                            <div className="font-bold font-mono text-sm text-[#0284c7]">
                              {top.on_time_arrivals_pct}%
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#5b6e7d] uppercase font-semibold">Efficiency</div>
                            <div className="font-bold font-mono text-sm text-[#b45309]">
                              {top.fuel_efficiency_km_per_liter} <span className="text-[10px] font-normal">km/L</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Table Controls (Search, Sort, Export) */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={leaderboardSearch}
                    onChange={(e) => setLeaderboardSearch(e.target.value)}
                    placeholder="Search driver or truck plate…"
                    className="px-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs w-60"
                  />
                  <div className="flex items-center gap-1 bg-[#f1f5f8] p-0.5 rounded-lg text-xs font-semibold">
                    <span className="px-2 text-[#5b6e7d] text-[11px]">Sort:</span>
                    {(
                      [
                        ['score', 'Overall Score'],
                        ['ontime', 'On-Time %'],
                        ['stops', 'Stops Completed'],
                        ['efficiency', 'Fuel Efficiency'],
                      ] as const
                    ).map(([sKey, sLabel]) => (
                      <button
                        key={sKey}
                        type="button"
                        onClick={() => setLeaderboardSort(sKey)}
                        className={`px-2.5 py-1 rounded-md transition cursor-pointer whitespace-nowrap ${
                          leaderboardSort === sKey
                            ? 'bg-white text-[#12334b] border border-[#dce5ea] shadow-xs'
                            : 'text-[#5b6e7d] hover:text-[#0f172a]'
                        }`}
                      >
                        {sLabel}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => handleExportCsv('leaderboard')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#dce5ea] hover:bg-[#f4f7f9] text-xs font-semibold text-[#0f172a] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#0f766e]" /> Export Leaderboard
                </button>
              </div>

              {/* Leaderboard Table */}
              <div className="border border-[#dce5ea] rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-[#f8fafb] text-[#5b6e7d] border-b border-[#dce5ea]">
                      <th className="text-center px-3 py-2.5 w-12 font-semibold">Rank</th>
                      <th className="text-left px-3 py-2.5 font-semibold">Driver &amp; Unit</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Overall Score</th>
                      <th className="text-left px-3 py-2.5 font-semibold">Tier &amp; Badge</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Stops Completed</th>
                      <th className="text-right px-3 py-2.5 font-semibold">On-Time Rate</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Cylinders</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Fuel &amp; Idle</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Distance</th>
                      <th className="text-center px-3 py-2.5 font-semibold">Alerts</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef3f6]">
                    {sorted.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-4 py-8 text-center text-xs text-[#5b6e7d]">
                          No driver metrics found matching filter for {date}.
                        </td>
                      </tr>
                    ) : (
                      sorted.map((drv) => (
                        <tr key={drv.driver_name} className="hover:bg-[#f8fafb]">
                          <td className="px-3 py-2.5 text-center font-mono">
                            <span
                              className={`inline-flex items-center justify-center w-6 h-6 rounded-md font-bold text-xs ${
                                drv.rank === 1
                                  ? 'bg-[#fef3c7] text-[#92400e] border border-[#fde68a]'
                                  : drv.rank === 2
                                  ? 'bg-[#f1f5f9] text-[#334155] border border-[#cbd5e1]'
                                  : drv.rank === 3
                                  ? 'bg-[#ffedd5] text-[#9a3412] border border-[#fed7aa]'
                                  : 'text-[#5b6e7d]'
                              }`}
                            >
                              {drv.rank}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-[#0f172a]">{drv.driver_name}</div>
                            <div className="text-[11px] text-[#5b6e7d] font-mono">
                              {drv.truck_plate} {drv.agent_name ? `· Helper: ${drv.agent_name}` : ''}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            <span
                              className={`text-sm font-bold px-2 py-0.5 rounded ${
                                drv.overall_score >= 90
                                  ? 'bg-[#dcfce7] text-[#166534]'
                                  : drv.overall_score >= 80
                                  ? 'bg-[#e0f2fe] text-[#075985]'
                                  : drv.overall_score >= 70
                                  ? 'bg-[#fef3c7] text-[#92400e]'
                                  : 'bg-[#fee2e2] text-[#991b1b]'
                              }`}
                            >
                              {drv.overall_score}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-[#12334b]">{drv.tier}</div>
                            <div className="text-[11px] text-[#0f766e] font-medium">{drv.badge}</div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            <div className="font-semibold text-[#0f172a]">
                              {drv.deliveries_completed} / {drv.deliveries_planned}
                            </div>
                            <div className="text-[10px] text-[#5b6e7d]">
                              {drv.completion_rate_pct}% completed
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            <div className="font-semibold text-[#0284c7]">
                              {drv.on_time_arrivals_pct}%
                            </div>
                            <div className="text-[10px] text-[#5b6e7d]">
                              {drv.on_time_stops_count} on-time stops
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[#0f766e]">
                            {drv.cylinders_delivered} cyl
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            <div className="text-[#b45309] font-semibold">
                              {drv.fuel_consumption_liters} L
                            </div>
                            <div className="text-[10px] text-[#5b6e7d]">
                              {drv.fuel_efficiency_km_per_liter} km/L · {drv.idle_share_pct}% idle
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#475569]">
                            {drv.total_distance_km} km
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono">
                            {drv.alerts_count === 0 ? (
                              <span className="inline-flex items-center text-[#16a34a] text-[11px] font-semibold gap-0.5">
                                <CheckCircle2 className="w-3.5 h-3.5" /> 0
                              </span>
                            ) : (
                              <span className="inline-flex items-center text-[#dc2626] text-[11px] font-bold px-1.5 py-0.5 rounded bg-[#fee2e2]">
                                {drv.alerts_count}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })()}

        {/* Customer Visits & POD Table */}
        {report && viewMode === 'customers' && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#f8fafb] text-[#5b6e7d] border-b border-[#dce5ea]">
                  <th className="text-left px-4 py-2.5 font-semibold">Customer</th>
                  <th className="text-left px-3 py-2.5 font-semibold">Truck / Driver</th>
                  <th className="text-left px-3 py-2.5 font-semibold">GPS Arrival</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Full</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Empties</th>
                  <th className="text-left px-3 py-2.5 font-semibold">Payment</th>
                  <th className="text-left px-3 py-2.5 font-semibold">Status</th>
                  <th className="text-right px-4 py-2.5 font-semibold">POD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f6]">
                {report.customer_visits.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-xs text-[#5b6e7d]">
                      No customer visits or deliveries recorded for {date}.
                    </td>
                  </tr>
                ) : (
                  report.customer_visits.map((cv) => (
                  <tr key={cv.key} className="hover:bg-[#f8fafb]">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-[#0f172a]">{cv.customer_name}</div>
                      <div className="text-[11px] text-[#5b6e7d]">
                        {cv.municipality || 'Isabela'} · {cv.visit_type.replace('_', ' ')}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="font-mono font-semibold text-[#12334b]">
                        {cv.truck_plate || '—'}
                      </span>{' '}
                      <span className="text-[#5b6e7d]">{cv.driver_name || ''}</span>
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-[#475569]">
                      {cv.arrived_at ? cv.arrived_at.slice(11, 16) : 'Pending'}
                      {cv.dwell_minutes != null ? ` (${cv.dwell_minutes}m)` : ''}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {cv.actual_quantity ?? cv.planned_quantity ?? '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {cv.empty_collected ?? '—'}
                    </td>
                    <td className="px-3 py-2.5 font-mono uppercase text-[#475569]">
                      {cv.payment_method || '—'}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`font-semibold uppercase ${
                          cv.delivery_status === 'completed'
                            ? 'text-[#0f766e]'
                            : cv.delivery_status === 'gps_visited'
                            ? 'text-[#075fc5]'
                            : 'text-[#64748b]'
                        }`}
                      >
                        {cv.delivery_status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {cv.has_pod ? (
                        <button
                          type="button"
                          onClick={() => setPodModalRow(cv)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0f766e] cursor-pointer"
                        >
                          <FileCheck2 className="w-3.5 h-3.5" /> View POD
                        </button>
                      ) : (
                        <span className="text-[#94a3b8]">—</span>
                      )}
                    </td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        )}

        {/* Compliance & Delinquency Alerts Table */}
        {report && viewMode === 'alerts' && (() => {
          const tamperCount = report.exception_alerts.filter((a) =>
            ['app_closed', 'gps_disabled', 'mock_gps', 'clock_tamper', 'tracking_off'].includes(a.alert_type)
          ).length;
          const routeSpeedCount = report.exception_alerts.filter((a) =>
            ['route_deviation', 'overspeed'].includes(a.alert_type)
          ).length;
          const loadOpsCount = report.exception_alerts.filter((a) =>
            ['cylinder_variance', 'skipped_stop', 'unmatched_stop', 'long_dwell'].includes(a.alert_type)
          ).length;

          return (
            <div className="divide-y divide-[#eef3f6]">
              <div className="px-4 py-3 bg-[#f8fafb] grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <span className="font-semibold text-[#5b6e7d]">Tamper / Spoof / App Closed:</span>{' '}
                  <span className="font-mono font-bold text-[#dc2626]">{tamperCount}</span>
                </div>
                <div>
                  <span className="font-semibold text-[#5b6e7d]">Off-Route &amp; Overspeed:</span>{' '}
                  <span className="font-mono font-bold text-[#d97706]">{routeSpeedCount}</span>
                </div>
                <div>
                  <span className="font-semibold text-[#5b6e7d]">Variance / Skipped / Unscheduled:</span>{' '}
                  <span className="font-mono font-bold text-[#0f172a]">{loadOpsCount}</span>
                </div>
              </div>

              {report.exception_alerts.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#5b6e7d]">
                  Zero delinquency or compliance alerts logged on {date}.
                </div>
              ) : (
                report.exception_alerts.map((al) => (
                  <div key={al.id} className="px-4 py-3 flex items-start justify-between gap-4 text-xs">
                    <div className="space-y-0.5">
                      <div className="font-bold text-[#0f172a] flex items-center gap-1.5">
                        <AlertTriangle
                          className={`w-3.5 h-3.5 ${
                            al.severity === 'critical' ? 'text-[#dc2626]' : 'text-[#d97706]'
                          }`}
                        />
                        <span>{al.title}</span>
                        <span className="font-mono text-[10px] uppercase text-[#5b6e7d]">
                          [{al.alert_type.replace('_', ' ')}]
                        </span>
                      </div>
                      <div className="text-[#5b6e7d]">
                        {al.driver_name} · {al.details}
                      </div>
                    </div>
                    <div className="text-right font-mono text-[11px] text-[#5b6e7d] shrink-0">
                      <div>{al.recorded_at.slice(11, 16)}</div>
                      <div>{al.resolved_at ? `Resolved ${al.resolved_at.slice(11, 16)}` : 'Open'}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          );
        })()}
      </div>

      {/* POD Inspection Modal */}
      {podModalRow && (
        <div className="fixed inset-0 z-[1000] bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white border border-[#dce5ea] rounded-2xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-bold text-sm text-[#0f172a]">
                  Proof of Delivery · {podModalRow.customer_name}
                </h3>
                <p className="text-xs text-[#5b6e7d]">
                  {podModalRow.truck_plate} · Full {podModalRow.actual_quantity ?? 0} · Empties{' '}
                  {podModalRow.empty_collected ?? 0} ·{' '}
                  {(podModalRow.payment_method || '').toUpperCase()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPodModalRow(null)}
                aria-label="Close Proof of Delivery modal"
                className="text-[#5b6e7d] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {podModalRow.pod_note && (
              <div className="p-3 rounded-lg bg-[#f4f7f9] text-xs text-[#0f172a]">
                {podModalRow.pod_note}
              </div>
            )}
            {podModalRow.pod_signature && (
              <div>
                <div className="text-[11px] font-semibold text-[#5b6e7d] mb-1">
                  Customer Signature
                </div>
                <img
                  src={podModalRow.pod_signature}
                  alt="Customer signature"
                  className="w-full h-36 object-contain border border-[#dce5ea] rounded-xl bg-white"
                />
              </div>
            )}
            {podModalRow.pod_photo && (
              <div>
                <div className="text-[11px] font-semibold text-[#5b6e7d] mb-1">Delivery Photo</div>
                <img
                  src={podModalRow.pod_photo}
                  alt="Delivery photo"
                  className="w-full max-h-56 object-contain border border-[#dce5ea] rounded-xl bg-[#f8fafb]"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
