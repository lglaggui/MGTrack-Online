import React from 'react';
import { ChevronDown, ChevronUp, Info } from 'lucide-react';

interface MapLegendPanelProps {
  mode: 'full' | 'mobile' | 'share';
  open: boolean;
  onToggle: () => void;
  showSpeedClues?: boolean;
  showPlannedCorridor?: boolean;
  showOffRoadTrail?: boolean;
  showRadii?: boolean;
  showTrafficHeatmap?: boolean;
  positionClassName?: string;
}

export const MapLegendPanel: React.FC<MapLegendPanelProps> = ({
  mode,
  open,
  onToggle,
  showSpeedClues = true,
  showPlannedCorridor = true,
  showOffRoadTrail = true,
  showRadii = true,
  showTrafficHeatmap = false,
  positionClassName = 'bottom-3 left-3',
}) => {
  return (
    <div className={`absolute z-[850] ${positionClassName} max-w-[calc(100%-24px)] max-h-[calc(100%-24px)] flex flex-col items-start`}>
      {!open ? (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={false}
          className="inline-flex items-center gap-2 min-h-[40px] px-3 py-2 rounded-xl bg-white/95 hover:bg-white backdrop-blur-md border border-[#dce5ea] shadow-md text-xs font-bold text-[#12334b] cursor-pointer whitespace-nowrap"
        >
          <Info className="w-3.5 h-3.5 text-[#0f766e]" />
          <span>Map Legend</span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#16a34a]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#0284c7]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#dc2626]" />
          </span>
          <ChevronUp className="w-3.5 h-3.5 text-[#5b6e7d]" />
        </button>
      ) : (
        <div className="w-72 sm:w-80 max-w-full max-h-full bg-white/95 backdrop-blur-md border border-[#dce5ea] rounded-xl shadow-lg text-[#0f172a] overflow-hidden flex flex-col">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={true}
            className="w-full min-h-[40px] px-3.5 py-2 border-b border-[#eef3f6] flex items-center justify-between text-xs font-bold text-[#12334b] hover:bg-[#f8fafb] cursor-pointer shrink-0"
          >
            <span className="inline-flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-[#0f766e]" />
              Map Legend
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-[#5b6e7d]" />
          </button>

          <div className="p-3 space-y-2.5 text-[11px] overflow-y-auto max-h-[320px]">
            {/* Route Lines */}
            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#5b6e7d]">
                Route Lines
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-2 rounded-full bg-[#0f766e] ring-2 ring-white shadow-sm shrink-0" />
                  <span className="text-[#334155]">
                    <strong>Inner Line:</strong> Truck&apos;s assigned color
                  </span>
                </div>
                {showPlannedCorridor && mode !== 'share' && (
                  <div className="flex items-center gap-2">
                    <span className="w-6 border-t-2 border-dashed border-[#0284c7] shrink-0" />
                    <span className="text-[#334155]">
                      <strong>Dashed Line:</strong> Planned route corridor
                    </span>
                  </div>
                )}
                {showOffRoadTrail && mode !== 'share' && (
                  <>
                    <div className="flex items-center gap-2">
                      <span className="w-6 border-t-[3px] border-dotted border-[#7c3aed] shrink-0" />
                      <span className="text-[#334155]">
                        <strong>Dotted Purple:</strong> Off-road / foot GPS trail
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 shrink-0">
                        <span className="w-2.5 h-2.5 rounded-full border-2 border-[#12334b] bg-white" />
                        <span className="w-3.5 border-t-2 border-dashed border-[#6d28d9]" />
                      </span>
                      <span className="text-[#334155]">
                        <strong>Walk &ge;10m:</strong> True move from parked cab
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Speed Outline */}
            {showSpeedClues && (
              <div className="pt-2 border-t border-[#eef3f6] space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#5b6e7d]">
                  Speed Outline &amp; Stops
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="w-4 h-2.5 rounded-full border-2 border-[#16a34a] bg-white shrink-0" />
                    <span className="font-medium text-[#15803d]">Fast 45+ km/h</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-4 h-2.5 rounded-full border-2 border-[#0284c7] bg-white shrink-0" />
                    <span className="font-medium text-[#0369a1]">Normal 20–44</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-4 h-2.5 rounded-full border-2 border-[#f59e0b] bg-white shrink-0" />
                    <span className="font-medium text-[#b45309]">Slow 4–19 km/h</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-[#b91c1c] text-[8px] font-mono font-extrabold text-white shrink-0">
                      STOP
                    </span>
                    <span className="font-medium text-[#b91c1c]">Truck Stopped</span>
                  </div>
                </div>
              </div>
            )}

            {/* Zones & Pins */}
            {showRadii && (
              <div className="pt-2 border-t border-[#eef3f6] space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#5b6e7d]">
                  {mode === 'full'
                    ? 'Zones & Pins'
                    : mode === 'mobile'
                    ? 'Delivery Stops'
                    : 'Destination'}
                </div>
                {mode === 'full' && (
                  <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded-full border-2 border-[#14b8a6] bg-[#14b8a6]/25 shrink-0" />
                      <span>Customer Radius</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded-full border-2 border-[#f59e0b] bg-[#f59e0b]/25 shrink-0" />
                      <span>Plant Hub</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded-full border-2 border-[#ef4444] bg-[#ef4444]/25 shrink-0" />
                      <span>Overdue 7d+</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded-full bg-[#f59e0b] border border-white shrink-0" />
                      <span>Driver Pin Request</span>
                    </div>
                  </div>
                )}
                {mode === 'mobile' && (
                  <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded-full border-2 border-[#0284c7] bg-[#38bdf8]/25 shrink-0" />
                      <span>Pending Stop</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded-full border-2 border-[#14b8a6] bg-[#14b8a6]/25 shrink-0" />
                      <span>Completed Stop</span>
                    </div>
                  </div>
                )}
                {mode === 'share' && (
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-full border-2 border-[#0284c7] bg-[#38bdf8]/25 shrink-0" />
                    <span>Customer Delivery Geofence</span>
                  </div>
                )}
              </div>
            )}

            {/* 30-Day Traffic Heatmap */}
            {showTrafficHeatmap && mode === 'full' && (
              <div className="pt-2 border-t border-[#eef3f6] space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#5b6e7d]">
                  30-Day Traffic Heatmap
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-full bg-[#dc2626]/45 border border-[#dc2626] shrink-0" />
                    <span className="font-medium text-[#b91c1c]">High</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-full bg-[#f59e0b]/45 border border-[#d97706] shrink-0" />
                    <span className="font-medium text-[#b45309]">Medium</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-full bg-[#06b6d4]/45 border border-[#0284c7] shrink-0" />
                    <span className="font-medium text-[#0369a1]">Low</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
