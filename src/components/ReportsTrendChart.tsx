import React, { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DailyReportResponse } from '../shared/types';

const TREND_LINE_COLORS = [
  '#0f766e',
  '#075fc5',
  '#b45309',
  '#4f46e5',
  '#dc2626',
  '#12334b',
  '#0e7490',
];

export interface ReportsTrendChartProps {
  distanceTrend: DailyReportResponse['distance_trend_7d'];
}

export const ReportsTrendChart: React.FC<ReportsTrendChartProps> = ({ distanceTrend }) => {
  const [selectedTrendDrivers, setSelectedTrendDrivers] = useState<string[] | null>(null);

  const trendDrivers = distanceTrend.drivers ?? [];
  const activeTrendDrivers = useMemo(() => {
    if (selectedTrendDrivers === null) return trendDrivers;
    const selectedSet = new Set(selectedTrendDrivers);
    return trendDrivers.filter((d) => selectedSet.has(d.driver_key));
  }, [trendDrivers, selectedTrendDrivers]);

  const trendColorMap = useMemo(() => {
    const map = new Map<string, string>();
    trendDrivers.forEach((d, idx) => {
      map.set(d.driver_key, TREND_LINE_COLORS[idx % TREND_LINE_COLORS.length]);
    });
    return map;
  }, [trendDrivers]);

  const trendChartData = useMemo(() => {
    const pts = distanceTrend.points ?? [];
    return pts.map((pt) => {
      const row: Record<string, string | number> = {
        date: pt.date,
        label: pt.label,
      };
      let selectedTotal = 0;
      for (const drv of activeTrendDrivers) {
        const km = pt.by_driver[drv.driver_key] ?? 0;
        row[drv.driver_key] = km;
        selectedTotal += km;
      }
      row.selected_total_km = Number(selectedTotal.toFixed(2));
      return row;
    });
  }, [distanceTrend.points, activeTrendDrivers]);

  const selected7dTotalKm = useMemo(
    () =>
      Number(
        activeTrendDrivers.reduce((acc, d) => acc + d.total_7d_km, 0).toFixed(2)
      ),
    [activeTrendDrivers]
  );

  const toggleTrendDriver = (driverKey: string) => {
    const allKeys = trendDrivers.map((d) => d.driver_key);
    const current =
      selectedTrendDrivers === null
        ? allKeys
        : allKeys.filter((k) => selectedTrendDrivers.includes(k));
    const next = current.includes(driverKey)
      ? current.filter((k) => k !== driverKey)
      : [...current, driverKey];
    if (next.length === allKeys.length) {
      setSelectedTrendDrivers(null);
    } else {
      setSelectedTrendDrivers(next);
    }
  };

  return (
    <div className="bg-white border border-[#dce5ea] rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-[#0f172a]">
            7-Day Delivery Distance Trend
          </h2>
          <div className="text-xs text-[#5b6e7d] font-mono tabular-nums mt-0.5">
            {distanceTrend.start_date} – {distanceTrend.end_date} ·{' '}
            {activeTrendDrivers.length} driver
            {activeTrendDrivers.length === 1 ? '' : 's'} selected ·{' '}
            <span className="font-semibold text-[#0f766e]">{selected7dTotalKm} km</span> total
          </div>
        </div>

        {trendDrivers.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 no-print">
            {trendDrivers.map((drv) => {
              const isSelected = activeTrendDrivers.some(
                (a) => a.driver_key === drv.driver_key
              );
              const lineColor = trendColorMap.get(drv.driver_key) || '#0f766e';
              return (
                <button
                  key={drv.driver_key}
                  type="button"
                  onClick={() => toggleTrendDriver(drv.driver_key)}
                  aria-pressed={isSelected}
                  className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#f8fafb] border-[#94a3b8] text-[#0f172a]'
                      : 'bg-white border-[#e2e8f0] text-[#64748b] hover:text-[#0f172a]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="w-3 h-0.5 shrink-0"
                    style={{
                      backgroundColor: isSelected ? lineColor : '#cbd5e1',
                    }}
                  />
                  <span>{drv.driver_name}</span>
                  <span className="font-mono tabular-nums text-[11px] text-[#5b6e7d]">
                    {drv.total_7d_km} km
                  </span>
                </button>
              );
            })}
            {selectedTrendDrivers !== null && (
              <button
                type="button"
                onClick={() => setSelectedTrendDrivers(null)}
                className="px-2.5 py-1 rounded-lg border border-[#dce5ea] text-xs font-semibold text-[#075fc5] hover:bg-[#f4f7f9] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Select all
              </button>
            )}
          </div>
        )}
      </div>

      {trendDrivers.length === 0 ? (
        <div className="h-[220px] flex items-center justify-center border-t border-[#eef3f6] text-xs text-[#5b6e7d]">
          No truck runs or GPS delivery distances recorded between{' '}
          {distanceTrend.start_date} and {distanceTrend.end_date}.
        </div>
      ) : activeTrendDrivers.length === 0 ? (
        <div className="h-[220px] flex flex-col items-center justify-center gap-2 border-t border-[#eef3f6] text-xs text-[#5b6e7d]">
          <span>Select at least one driver above to plot their 7-day distance trend.</span>
          <button
            type="button"
            onClick={() => setSelectedTrendDrivers(null)}
            className="px-3 py-1.5 rounded-lg border border-[#dce5ea] text-xs font-semibold text-[#12334b] hover:bg-[#f4f7f9] cursor-pointer"
          >
            Show all drivers
          </button>
        </div>
      ) : (
        <div className="h-[250px] w-full min-w-0 pt-2 border-t border-[#eef3f6]">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={trendChartData}
              margin={{ top: 10, right: 16, left: 0, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#5b6e7d' }}
                axisLine={{ stroke: '#dce5ea' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#5b6e7d' }}
                axisLine={false}
                tickLine={false}
                width={54}
                unit=" km"
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const datum = payload[0]?.payload as
                    | Record<string, string | number>
                    | undefined;
                  if (!datum) return null;
                  return (
                    <div className="bg-white border border-[#dce5ea] rounded-lg px-3 py-2 text-xs shadow-sm space-y-1">
                      <div className="font-mono font-semibold text-[#0f172a] border-b border-[#eef3f6] pb-1">
                        {String(datum.date)}
                      </div>
                      {payload.map((entry) => (
                        <div
                          key={String(entry.dataKey)}
                          className="flex items-center justify-between gap-4"
                        >
                          <span className="flex items-center gap-1.5 text-[#334155]">
                            <span
                              aria-hidden="true"
                              className="w-2.5 h-0.5 inline-block"
                              style={{ backgroundColor: entry.color || '#0f766e' }}
                            />
                            <span>{entry.name}</span>
                          </span>
                          <span className="font-mono tabular-nums font-semibold text-[#0f172a]">
                            {Number(entry.value ?? 0).toFixed(2)} km
                          </span>
                        </div>
                      ))}
                      {payload.length > 1 && (
                        <div className="flex items-center justify-between gap-4 border-t border-[#eef3f6] pt-1 text-[#5b6e7d]">
                          <span>Day total</span>
                          <span className="font-mono tabular-nums font-bold text-[#0f766e]">
                            {Number(datum.selected_total_km ?? 0).toFixed(2)} km
                          </span>
                        </div>
                      )}
                    </div>
                  );
                }}
              />
              {activeTrendDrivers.map((drv) => (
                <Line
                  key={drv.driver_key}
                  type="monotone"
                  dataKey={drv.driver_key}
                  name={drv.driver_name}
                  stroke={trendColorMap.get(drv.driver_key) || '#0f766e'}
                  strokeWidth={2.25}
                  dot={{ r: 3.5, strokeWidth: 1.5, fill: '#ffffff' }}
                  activeDot={{ r: 5 }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
};
