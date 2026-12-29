import React, { useEffect, useState } from 'react';
import { Car, Check, Mountain, Package, Plus, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import {
  DEFAULT_PROP_MASSES,
  PROP_CATALOG,
  PROP_ORDER,
  PropKind,
  PropSpawnMode,
} from '../sim/propsCatalog';
import { MapId, PAINT_FINISHES, SpawnedVehicleInfo, VehicleId } from '../sim/types';
import { VEHICLE_ORDER, VEHICLE_SPECS } from '../sim/vehicles';
import { getCachedVehicleThumbnails, subscribeVehicleThumbnails } from '../sim/vehicleThumbnails';

type MenuTab = 'vehicles' | 'items' | 'maps';

export interface PlacementSelection {
  kind: PropKind;
  mode: PropSpawnMode;
  mass: number;
}

interface SpawnMenuProps {
  open: boolean;
  onClose: () => void;
  vehicleId: VehicleId;
  paintId: string;
  spawnedVehicles: SpawnedVehicleInfo[];
  activeVehicleIndex: number;
  maxVehicles: number;
  propCount: number;
  placement: PlacementSelection | null;
  onReplaceVehicle: (id: VehicleId) => void;
  onSpawnVehicle: (id: VehicleId) => void;
  onSwitchVehicle: (index: number) => void;
  onRemoveVehicle: (index: number) => void;
  onClearExtraVehicles: () => void;
  onSelectPaint: (paintId: string) => void;
  onPlacementChange: (next: PlacementSelection | null) => void;
  onClearProps: () => void;
  mapId: MapId;
  noBrakesMode: boolean;
  onSelectMap: (id: MapId) => void;
  onToggleNoBrakes: (enabled: boolean) => void;
}

function PropIcon({ kind }: { kind: PropKind }) {
  switch (kind) {
    case 'cone':
      return (
        <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
          <rect x="6" y="24" width="20" height="4" rx="1" fill="#c2410c" />
          <polygon points="16,4 23,24 9,24" fill="#f97316" />
          <polygon points="13.5,12 18.5,12 19.8,16 12.2,16" fill="#f8fafc" opacity="0.92" />
        </svg>
      );
    case 'tire':
      return (
        <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
          <circle cx="16" cy="16" r="11" fill="none" stroke="#334155" strokeWidth="6" />
          <circle cx="16" cy="16" r="11" fill="none" stroke="#0f172a" strokeWidth="2" strokeDasharray="3 3" />
          <circle cx="16" cy="16" r="4.5" fill="none" stroke="#64748b" strokeWidth="1.5" />
        </svg>
      );
    case 'barrel':
      return (
        <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
          <rect x="8" y="4" width="16" height="24" rx="2.5" fill="#b9382c" />
          <line x1="7" y1="10" x2="25" y2="10" stroke="#7f1d1d" strokeWidth="2" />
          <line x1="7" y1="22" x2="25" y2="22" stroke="#7f1d1d" strokeWidth="2" />
          <ellipse cx="16" cy="5.5" rx="8" ry="2" fill="#dc2626" />
        </svg>
      );
    case 'crate':
      return (
        <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
          <rect x="5" y="5" width="22" height="22" rx="1.5" fill="#c2a06f" stroke="#785a32" strokeWidth="1.5" />
          <line x1="5" y1="12" x2="27" y2="12" stroke="#785a32" strokeWidth="1.2" />
          <line x1="5" y1="20" x2="27" y2="20" stroke="#785a32" strokeWidth="1.2" />
          <line x1="7" y1="7" x2="25" y2="25" stroke="#8a6739" strokeWidth="2" />
        </svg>
      );
    case 'dummy':
      return (
        <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
          <circle cx="16" cy="6.5" r="3.6" fill="#f2c230" />
          <circle cx="14.2" cy="6.5" r="0.9" fill="#1e242c" />
          <circle cx="17.8" cy="6.5" r="0.9" fill="#1e242c" />
          <rect x="12" y="11" width="8" height="8" rx="1.5" fill="#f2c230" />
          <circle cx="16" cy="14.5" r="1.6" fill="#1e242c" />
          <rect x="12.5" y="19" width="7" height="2.6" rx="0.8" fill="#1e242c" />
          <rect x="9" y="11.5" width="2.4" height="7" rx="1" fill="#f2c230" />
          <rect x="20.6" y="11.5" width="2.4" height="7" rx="1" fill="#f2c230" />
          <rect x="12.4" y="21.8" width="2.8" height="7.5" rx="1" fill="#f2c230" />
          <rect x="16.8" y="21.8" width="2.8" height="7.5" rx="1" fill="#f2c230" />
          <rect x="12" y="28" width="3.6" height="2" rx="0.6" fill="#1e242c" />
          <rect x="16.4" y="28" width="3.6" height="2" rx="0.6" fill="#1e242c" />
        </svg>
      );
    case 'barrier':
      return (
        <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
          <rect x="3" y="10" width="26" height="14" rx="1.5" fill="#f59e0b" />
          <polygon points="8,10 13,10 9,24 4,24" fill="#181b20" />
          <polygon points="18,10 23,10 19,24 14,24" fill="#181b20" />
          <rect x="3" y="23" width="26" height="3" rx="0.5" fill="#334155" />
        </svg>
      );
    case 'concrete':
      return (
        <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
          <rect x="5" y="6" width="22" height="20" rx="1.5" fill="#9ca3af" stroke="#4b5563" strokeWidth="1.5" />
          <circle cx="10" cy="11" r="1" fill="#6b7280" />
          <circle cx="21" cy="13" r="1.2" fill="#6b7280" />
          <circle cx="14" cy="21" r="1" fill="#6b7280" />
          <circle cx="22" cy="20" r="0.9" fill="#6b7280" />
        </svg>
      );
    case 'steel':
      return (
        <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
          <rect x="5" y="5" width="22" height="22" rx="1.5" fill="#475569" stroke="#94a3b8" strokeWidth="1.5" />
          <line x1="7" y1="25" x2="25" y2="7" stroke="#64748b" strokeWidth="2.5" opacity="0.65" />
          <circle cx="8.5" cy="8.5" r="1" fill="#cbd5e1" />
          <circle cx="23.5" cy="8.5" r="1" fill="#cbd5e1" />
          <circle cx="8.5" cy="23.5" r="1" fill="#cbd5e1" />
          <circle cx="23.5" cy="23.5" r="1" fill="#cbd5e1" />
        </svg>
      );
  }
}

const SPAWN_MODES: Array<{ id: PropSpawnMode; label: string }> = [
  { id: 'single', label: '1 шт' },
  { id: 'row', label: 'Ряд ×5' },
  { id: 'pyramid', label: 'Пирамида' },
];

export default function SpawnMenu({
  open,
  onClose,
  vehicleId,
  paintId,
  spawnedVehicles,
  activeVehicleIndex,
  maxVehicles,
  propCount,
  placement,
  onReplaceVehicle,
  onSpawnVehicle,
  onSwitchVehicle,
  onRemoveVehicle,
  onClearExtraVehicles,
  onSelectPaint,
  onPlacementChange,
  onClearProps,
  mapId,
  noBrakesMode,
  onSelectMap,
  onToggleNoBrakes,
}: SpawnMenuProps) {
  const [tab, setTab] = useState<MenuTab>('vehicles');
  const [selectedVehicleId, setSelectedVehicleId] = useState<VehicleId>(vehicleId);
  const [spawnMode, setSpawnMode] = useState<PropSpawnMode>('single');
  const [masses, setMasses] = useState<Record<PropKind, number>>(() => ({ ...DEFAULT_PROP_MASSES }));
  const [thumbnails, setThumbnails] = useState<Partial<Record<VehicleId, string>>>(() =>
    getCachedVehicleThumbnails(),
  );

  useEffect(() => {
    if (!open) return;
    return subscribeVehicleThumbnails(setThumbnails);
  }, [open]);

  const hasCustomMass = PROP_ORDER.some((k) => masses[k] !== DEFAULT_PROP_MASSES[k]);
  const canSpawnMore = spawnedVehicles.length < maxVehicles;

  const handleMassChange = (kind: PropKind, raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(1, Math.min(5000, Math.round(parsed)));
    setMasses((prev) => ({
      ...prev,
      [kind]: clamped,
    }));
    if (placement?.kind === kind) {
      onPlacementChange({ kind, mode: spawnMode, mass: clamped });
    }
  };

  const handleModeChange = (mode: PropSpawnMode) => {
    setSpawnMode(mode);
    if (placement) {
      onPlacementChange({ ...placement, mode });
    }
  };

  const handleToggleItem = (kind: PropKind) => {
    if (placement?.kind === kind) {
      onPlacementChange(null);
    } else {
      onPlacementChange({ kind, mode: spawnMode, mass: masses[kind] });
    }
  };

  const resetMasses = () => {
    setMasses({ ...DEFAULT_PROP_MASSES });
    if (placement) {
      onPlacementChange({ ...placement, mass: DEFAULT_PROP_MASSES[placement.kind] });
    }
  };

  return (
    <aside
      aria-label="Меню выбора машин, предметов и карт"
      aria-hidden={!open}
      className={`fixed top-[72px] left-4 bottom-24 z-30 w-[368px] max-w-[calc(100vw-2rem)] flex flex-col rounded-xl bg-[#0e1116]/90 backdrop-blur-md border border-white/10 shadow-2xl transition-all duration-200 ${
        open ? 'opacity-100 translate-x-0 pointer-events-auto' : 'opacity-0 -translate-x-4 pointer-events-none'
      }`}
    >
      {/* Tab Header */}
      <div className="flex items-center justify-between gap-2 p-2.5 border-b border-white/10">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-white/5 flex-1 min-w-0">
          <button
            type="button"
            onClick={() => setTab('vehicles')}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'vehicles'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:text-white hover:bg-white/10'
            }`}
          >
            <Car className="w-3.5 h-3.5 shrink-0" />
            <span>Машины</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('items')}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'items'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:text-white hover:bg-white/10'
            }`}
          >
            <Package className="w-3.5 h-3.5 shrink-0" />
            <span>Предметы</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('maps')}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'maps'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:text-white hover:bg-white/10'
            }`}
          >
            <Mountain className="w-3.5 h-3.5 shrink-0" />
            <span>Карты</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          title="Закрыть меню (M)"
          aria-label="Закрыть меню"
          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tab Content */}
      {tab === 'vehicles' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-2.5 py-2 divide-y divide-white/8">
            {VEHICLE_ORDER.map((id) => {
              const spec = VEHICLE_SPECS[id];
              const isCurrentActive = vehicleId === id;
              const isExpanded = selectedVehicleId === id;
              const thumb = thumbnails[id];
              return (
                <div
                  key={id}
                  onClick={() => setSelectedVehicleId(id)}
                  className={`px-2.5 py-2.5 rounded-lg transition-colors cursor-pointer ${
                    isExpanded
                      ? 'bg-white/8 text-white'
                      : isCurrentActive
                        ? 'bg-amber-500/12 text-white hover:bg-white/6'
                        : 'text-slate-200 hover:bg-white/6'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <div className="relative w-[104px] h-[66px] shrink-0 rounded-lg overflow-hidden border border-white/10 bg-[radial-gradient(ellipse_at_50%_78%,rgba(148,163,184,0.22),rgba(15,23,42,0.92))] flex items-center justify-center">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={spec.name}
                          className="w-full h-full object-contain drop-shadow-[0_4px_8px_rgba(0,0,0,0.55)]"
                          draggable={false}
                        />
                      ) : (
                        <Car className="w-6 h-6 text-slate-500 animate-pulse" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-display text-[15px] font-semibold tracking-wide leading-tight truncate">
                          {spec.name}
                        </span>
                        {isCurrentActive && (
                          <span className="text-[11px] font-medium text-amber-400 whitespace-nowrap shrink-0">
                            Активна
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5 truncate">{spec.subtitle}</p>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-300/90 mt-1 font-mono-num">
                        <span>{spec.driveType}</span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span>{spec.mass} кг</span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="text-amber-300/95">{spec.maxSpeedKmh} км/ч</span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span>{spec.engineTorque} Н·м</span>
                      </div>
                    </div>
                  </div>

                  {/* Choice: Replace current car OR Spawn an additional car */}
                  {isExpanded && (
                    <div
                      className="flex items-center gap-1.5 mt-2.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => onReplaceVehicle(id)}
                        className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-white/12 text-white hover:bg-white/20 transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                        <span>Заменить</span>
                      </button>
                      <button
                        type="button"
                        disabled={!canSpawnMore}
                        onClick={() => onSpawnVehicle(id)}
                        title={canSpawnMore ? 'Добавить машину рядом' : `Максимум ${maxVehicles} машин`}
                        className={`flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                          canSpawnMore
                            ? 'bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer'
                            : 'bg-white/6 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span>{canSpawnMore ? 'Заспавнить' : `Лимит ${maxVehicles}`}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Active garage list when more than 1 car is on the map */}
          {spawnedVehicles.length > 1 && (
            <div className="px-3 py-2 border-t border-white/10 max-h-[126px] flex flex-col min-h-0">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] text-slate-400 font-mono-num">
                  На карте: <span className="text-slate-200">{spawnedVehicles.length}/{maxVehicles}</span>
                  <span className="ml-1.5 text-slate-500">Tab — смена</span>
                </span>
                <button
                  type="button"
                  onClick={onClearExtraVehicles}
                  className="text-[11px] text-red-300 hover:text-red-200 transition-colors cursor-pointer"
                >
                  Убрать лишние
                </button>
              </div>
              <div className="overflow-y-auto space-y-1">
                {spawnedVehicles.map((v) => {
                  const isAct = v.index === activeVehicleIndex;
                  const swatch = PAINT_FINISHES.find((p) => p.id === v.paintId)?.css ?? '#64748b';
                  return (
                    <div
                      key={`${v.id}_${v.index}`}
                      className={`flex items-center gap-2 px-2 py-1 rounded-md text-xs transition-colors ${
                        isAct ? 'bg-amber-500/18 text-white' : 'bg-white/4 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSwitchVehicle(v.index)}
                        className="flex-1 flex items-center gap-2 min-w-0 text-left cursor-pointer"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: swatch }}
                        />
                        <span className="truncate">{v.name}</span>
                        <span className="ml-auto font-mono-num text-[10px] text-slate-400">
                          {Math.round(v.damage * 100)}%
                        </span>
                      </button>
                      <button
                        type="button"
                        title="Удалить машину"
                        aria-label="Удалить машину"
                        onClick={() => onRemoveVehicle(v.index)}
                        className="p-0.5 text-slate-500 hover:text-red-300 transition-colors shrink-0 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="p-3 border-t border-white/10">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-slate-400">Цвет активной машины</span>
              <span className="text-xs text-slate-300">
                {PAINT_FINISHES.find((p) => p.id === paintId)?.label ?? ''}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {PAINT_FINISHES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectPaint(p.id)}
                  title={p.label}
                  aria-label={p.label}
                  className={`w-6 h-6 rounded-full transition-transform cursor-pointer ${
                    paintId === p.id
                      ? 'ring-2 ring-amber-400 ring-offset-2 ring-offset-[#0e1116] scale-110'
                      : 'opacity-80 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: p.css }}
                />
              ))}
            </div>
          </div>
        </div>
      ) : tab === 'items' ? (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Spawn Formation Switch */}
          <div className="px-3 pt-2.5 pb-2 border-b border-white/8">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] text-slate-400">Схема перед машиной</span>
              {hasCustomMass && (
                <button
                  type="button"
                  onClick={resetMasses}
                  className="flex items-center gap-1 text-[11px] text-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Сброс весов</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/5">
              {SPAWN_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleModeChange(m.id)}
                  className={`flex-1 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    spawnMode === m.id
                      ? 'bg-white/18 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <p className="text-[10px] text-slate-400 mt-1.5 leading-snug">
              Нажми на предмет, затем кликни ЛКМ по карте.
            </p>
          </div>

          {/* Prop List — Click row to select for interactive ground placement */}
          <div className="flex-1 overflow-y-auto px-2 py-1.5 divide-y divide-white/8">
            {PROP_ORDER.map((kind) => {
              const item = PROP_CATALOG[kind];
              const currentMass = masses[kind];
              const isSelected = placement?.kind === kind;
              return (
                <div
                  key={kind}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleToggleItem(kind)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleToggleItem(kind);
                    }
                  }}
                  className={`flex items-center gap-2.5 px-2 py-2 rounded-lg transition-colors cursor-pointer ${
                    isSelected ? 'bg-amber-500/18 text-white' : 'hover:bg-white/6'
                  }`}
                >
                  <PropIcon kind={kind} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-white truncate">{item.name}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {isSelected ? 'Кликни ЛКМ по карте' : item.hint}
                    </div>
                  </div>
                  <label
                    className="flex items-center gap-1 shrink-0"
                    title="Вес в килограммах"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      step={kind === 'cone' ? 1 : 5}
                      value={currentMass}
                      onChange={(e) => handleMassChange(kind, e.target.value)}
                      className="w-[54px] px-1.5 py-1 rounded bg-white/8 border border-white/10 text-right text-[11px] font-mono-num text-slate-100 focus:outline-none focus:border-amber-400"
                    />
                    <span className="text-[10px] text-slate-400">кг</span>
                  </label>
                </div>
              );
            })}
          </div>

          {/* Footer: Live Count & Clear / Done */}
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-t border-white/10">
            <span className="text-xs text-slate-400 font-mono-num">
              На карте: <span className="text-slate-200">{propCount}</span>
            </span>
            <div className="flex items-center gap-1">
              {placement && (
                <button
                  type="button"
                  onClick={() => onPlacementChange(null)}
                  className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Готово
                </button>
              )}
              <button
                type="button"
                disabled={propCount === 0}
                onClick={onClearProps}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  propCount === 0
                    ? 'text-slate-600 cursor-not-allowed'
                    : 'text-red-300 hover:text-white hover:bg-red-500/25 cursor-pointer'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Очистить</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 min-h-0">
          {/* Proving Ground Map Card */}
          <div
            className={`rounded-lg overflow-hidden border transition-colors ${
              mapId === 'proving'
                ? 'bg-amber-500/12 border-amber-500/45'
                : 'bg-white/4 border-white/10 hover:border-white/20'
            }`}
          >
            <svg viewBox="0 0 280 96" className="w-full h-24 block" aria-hidden="true">
              <defs>
                <linearGradient id="pgSky" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6a95c2" />
                  <stop offset="100%" stopColor="#c4d6e4" />
                </linearGradient>
              </defs>
              <rect width="280" height="54" fill="url(#pgSky)" />
              <path d="M0,54 Q45,36 95,46 T195,42 T280,50 L280,58 L0,58 Z" fill="#a8b498" />
              <rect y="54" width="280" height="42" fill="#6f757e" />
              <line x1="0" y1="74" x2="280" y2="74" stroke="#eab308" strokeWidth="2" strokeDasharray="16 12" />
              <rect x="46" y="47" width="38" height="14" fill="#d97706" />
              <polygon points="52,47 58,47 54,61 48,61" fill="#1e293b" />
              <polygon points="66,47 72,47 68,61 62,61" fill="#1e293b" />
              <polygon points="196,60 228,46 228,60" fill="#eab308" />
              <rect x="132" y="42" width="6" height="18" fill="#f59e0b" />
              <rect x="148" y="42" width="6" height="18" fill="#f59e0b" />
            </svg>
            <div className="p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-[15px] font-semibold text-white">Полигон</span>
                {mapId === 'proving' && (
                  <span className="text-[11px] font-medium text-amber-400">Активна</span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                Тестовая площадка со стеной, трамплинами, столбами и гребёнкой.
              </p>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-300/90 mt-1.5 font-mono-num">
                <span>Плоско</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>300×300 м</span>
              </div>
              <button
                type="button"
                disabled={mapId === 'proving'}
                onClick={() => onSelectMap('proving')}
                className={`w-full mt-2.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  mapId === 'proving'
                    ? 'bg-white/8 text-amber-400 cursor-default'
                    : 'bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer'
                }`}
              >
                {mapId === 'proving' ? 'Выбрана' : 'Загрузить карту'}
              </button>
            </div>
          </div>

          {/* Mountain Descent Map Card */}
          <div
            className={`rounded-lg overflow-hidden border transition-colors ${
              mapId === 'mountain'
                ? 'bg-amber-500/12 border-amber-500/45'
                : 'bg-white/4 border-white/10 hover:border-white/20'
            }`}
          >
            <svg viewBox="0 0 280 96" className="w-full h-24 block" aria-hidden="true">
              <defs>
                <linearGradient id="mtSky" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#5d8ec0" />
                  <stop offset="100%" stopColor="#d2e0ec" />
                </linearGradient>
              </defs>
              <rect width="280" height="96" fill="url(#mtSky)" />
              {/* Distant hazy alpine peaks on the right drop-off */}
              <polygon points="150,96 205,28 265,96" fill="#90a2b2" opacity="0.85" />
              <polygon points="205,28 222,48 198,46" fill="#e2e8f0" opacity="0.7" />
              <polygon points="215,96 258,42 290,96" fill="#7c8f9f" opacity="0.9" />
              {/* Jagged steep mountain cliff wall on the left (+X side) */}
              <polygon points="0,0 112,0 128,28 96,52 135,96 0,96" fill="#6b5f52" />
              <polygon points="0,12 96,28 112,48 76,66 0,58" fill="#585046" />
              <polygon points="18,4 74,14 68,26 12,18" fill="#6e7f52" opacity="0.75" />
              {/* Straight downhill asphalt highway */}
              <polygon points="104,96 140,34 156,34 222,96" fill="#4b525c" />
              <line x1="148" y1="34" x2="163" y2="96" stroke="#eab308" strokeWidth="2.2" />
            </svg>
            <div className="p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-[15px] font-semibold text-white">Горный спуск</span>
                {mapId === 'mountain' && (
                  <span className="text-[11px] font-medium text-amber-400">Активна</span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                Длинный прямой спуск вдоль скал, заканчивающийся обрывом в ущелье.
              </p>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-300/90 mt-1.5 font-mono-num">
                <span>Перепад 225 м</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>~970 м</span>
              </div>

              {/* No Brakes Mode Toggle */}
              <div className="flex items-center justify-between gap-2 mt-2.5 px-2.5 py-2 rounded-md bg-white/5 border border-white/8">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white">Без тормозов</div>
                  <div className="text-[10px] text-slate-400 truncate">Отключает тормоз и ручник</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={noBrakesMode}
                  onClick={() => onToggleNoBrakes(!noBrakesMode)}
                  className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer ${
                    noBrakesMode ? 'bg-red-500' : 'bg-white/15'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform mt-0.5 ${
                      noBrakesMode ? 'translate-x-4.5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              <button
                type="button"
                disabled={mapId === 'mountain'}
                onClick={() => onSelectMap('mountain')}
                className={`w-full mt-2.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  mapId === 'mountain'
                    ? 'bg-white/8 text-amber-400 cursor-default'
                    : 'bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer'
                }`}
              >
                {mapId === 'mountain' ? 'Выбрана' : 'Загрузить карту'}
              </button>
            </div>
          </div>

          {/* Red-Rock Canyon Jump Map Card */}
          <div
            className={`rounded-lg overflow-hidden border transition-colors ${
              mapId === 'canyon'
                ? 'bg-amber-500/12 border-amber-500/45'
                : 'bg-white/4 border-white/10 hover:border-white/20'
            }`}
          >
            <svg viewBox="0 0 280 96" className="w-full h-24 block" aria-hidden="true">
              <defs>
                <linearGradient id="cnSky" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3a6a9c" />
                  <stop offset="100%" stopColor="#e8b684" />
                </linearGradient>
              </defs>
              <rect width="280" height="96" fill="url(#cnSky)" />
              {/* Warm golden sunset glow */}
              <circle cx="212" cy="30" r="14" fill="#ffe8c2" opacity="0.85" />
              {/* Sandstone arch in distant canyon */}
              <path d="M188,82 Q212,26 238,82" fill="none" stroke="#a65232" strokeWidth="9" />
              {/* Deep canyon chasm with turquoise river */}
              <rect x="0" y="72" width="280" height="24" fill="#8b4528" />
              <rect x="85" y="79" width="110" height="8" fill="#2b8698" opacity="0.88" />
              {/* Left sandstone mesa & mega-ramp launch */}
              <polygon points="0,44 102,44 114,96 0,96" fill="#9f4d2e" />
              <polygon points="0,56 104,56 108,64 0,64" fill="#b8663e" />
              <polygon points="32,44 106,30 106,44" fill="#6b6661" />
              <line x1="94" y1="32" x2="106" y2="30" stroke="#f59e0b" strokeWidth="2.5" />
              {/* Right sandstone mesa & landing slope */}
              <polygon points="168,96 178,42 280,50 280,96" fill="#a85634" />
              <polygon points="175,58 280,62 280,70 172,66" fill="#c27147" />
              <polygon points="178,42 238,52 238,56 177,47" fill="#635e59" />
              {/* Broken truss bridge silhouette */}
              <rect x="112" y="42" width="14" height="54" fill="#7d766e" opacity="0.7" />
              <line x1="102" y1="42" x2="128" y2="45" stroke="#473026" strokeWidth="3" />
              <line x1="154" y1="45" x2="178" y2="42" stroke="#473026" strokeWidth="3" />
            </svg>
            <div className="p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-[15px] font-semibold text-white">Каньон</span>
                {mapId === 'canyon' && (
                  <span className="text-[11px] font-medium text-amber-400">Активна</span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                Гигантский трамплин над пропастью, рухнувший мост, река в ущелье и стена на финише.
              </p>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-300/90 mt-1.5 font-mono-num">
                <span>Пропасть 42 м</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>Глубина 38 м</span>
              </div>
              <button
                type="button"
                disabled={mapId === 'canyon'}
                onClick={() => onSelectMap('canyon')}
                className={`w-full mt-2.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  mapId === 'canyon'
                    ? 'bg-white/8 text-amber-400 cursor-default'
                    : 'bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer'
                }`}
              >
                {mapId === 'canyon' ? 'Выбрана' : 'Загрузить карту'}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
