import React from 'react';
import { ChevronDown, ChevronUp, Layers, Map as MapIcon, Mountain, Satellite } from 'lucide-react';
import { MAP_BASE_LAYER_OPTIONS, type MapBaseLayerId } from './leafletHelper';

export interface MapOverlayToggle {
  id: string;
  label: string;
  checked: boolean;
  onChange: () => void;
}

interface MapLayerControlPanelProps {
  activeLayer: MapBaseLayerId;
  onSelectLayer: (layer: MapBaseLayerId) => void;
  showSatelliteLabels: boolean;
  onToggleSatelliteLabels: (checked: boolean) => void;
  open: boolean;
  onToggleOpen: () => void;
  overlays?: MapOverlayToggle[];
  positionClassName?: string;
}

const LAYER_ICONS: Record<MapBaseLayerId, React.ReactNode> = {
  satellite: <Satellite className="w-3.5 h-3.5" />,
  street: <MapIcon className="w-3.5 h-3.5" />,
  terrain: <Mountain className="w-3.5 h-3.5" />,
};

export const MapLayerControlPanel: React.FC<MapLayerControlPanelProps> = ({
  activeLayer,
  onSelectLayer,
  showSatelliteLabels,
  onToggleSatelliteLabels,
  open,
  onToggleOpen,
  overlays,
  positionClassName = 'top-3 right-3',
}) => {
  const activeOption =
    MAP_BASE_LAYER_OPTIONS.find((opt) => opt.id === activeLayer) || MAP_BASE_LAYER_OPTIONS[0];

  return (
    <div className={`absolute z-[850] ${positionClassName} max-w-[calc(100%-24px)] max-h-[calc(100%-24px)] flex flex-col items-end`}>
      {!open ? (
        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={false}
          className="inline-flex items-center gap-2 min-h-[40px] px-3 py-2 rounded-xl bg-white/95 hover:bg-white backdrop-blur-md border border-[#dce5ea] shadow-md text-xs font-bold text-[#12334b] cursor-pointer whitespace-nowrap"
        >
          <Layers className="w-3.5 h-3.5 text-[#0f766e]" />
          <span>Map: {activeOption.label}</span>
          <ChevronDown className="w-3.5 h-3.5 text-[#5b6e7d]" />
        </button>
      ) : (
        <div className="w-64 max-w-full max-h-full bg-white/95 backdrop-blur-md border border-[#dce5ea] rounded-xl shadow-lg text-[#0f172a] overflow-hidden flex flex-col">
          <button
            type="button"
            onClick={onToggleOpen}
            aria-expanded={true}
            className="w-full min-h-[40px] px-3.5 py-2 border-b border-[#eef3f6] flex items-center justify-between text-xs font-bold text-[#12334b] hover:bg-[#f8fafb] cursor-pointer shrink-0"
          >
            <span className="inline-flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#0f766e]" />
              Map Layers
            </span>
            <ChevronUp className="w-3.5 h-3.5 text-[#5b6e7d]" />
          </button>

          <div className="p-3 space-y-3 overflow-y-auto max-h-[340px]">
            {/* Base Tile Layer Selector */}
            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#5b6e7d]">
                Base Map View
              </div>
              <div className="grid grid-cols-3 gap-1 bg-[#f1f5f8] p-1 rounded-lg">
                {MAP_BASE_LAYER_OPTIONS.map((opt) => {
                  const selected = activeLayer === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onSelectLayer(opt.id)}
                      title={opt.description}
                      className={`py-1.5 px-1.5 rounded-md text-[11px] font-semibold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                        selected
                          ? 'bg-white text-[#12334b] border border-[#dce5ea] shadow-xs'
                          : 'text-[#5b6e7d] hover:text-[#0f172a]'
                      }`}
                    >
                      {LAYER_ICONS[opt.id]}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              {activeLayer === 'satellite' && (
                <label className="flex items-center gap-2 pt-1 text-xs text-[#334155] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showSatelliteLabels}
                    onChange={(e) => onToggleSatelliteLabels(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[#cbd5e1] accent-[#0f766e] cursor-pointer"
                  />
                  <span>Show road &amp; place labels</span>
                </label>
              )}
            </div>

            {/* Optional Map Overlays */}
            {overlays && overlays.length > 0 && (
              <div className="pt-2.5 border-t border-[#eef3f6] space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#5b6e7d]">
                  Map Overlays
                </div>
                <div className="space-y-1.5">
                  {overlays.map((ov) => (
                    <label
                      key={ov.id}
                      className="flex items-center gap-2 text-xs text-[#334155] cursor-pointer select-none"
                    >
                      <input
                        type="checkbox"
                        checked={ov.checked}
                        onChange={ov.onChange}
                        className="h-3.5 w-3.5 rounded border-[#cbd5e1] accent-[#0f766e] cursor-pointer"
                      />
                      <span>{ov.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
