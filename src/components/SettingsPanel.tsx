import React from 'react';
import { RotateCcw, Settings, Trash2, X } from 'lucide-react';
import {
  DEFAULT_GRAPHICS_SETTINGS,
  GRAPHICS_PRESETS,
  GraphicsPreset,
  GraphicsSettings,
  ParticleQuality,
  ShadowQuality,
  SkidQuality,
  TouchUiMode,
} from '../sim/types';

interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
  settings: GraphicsSettings;
  onChange: (next: GraphicsSettings) => void;
  onClearSkidMarks: () => void;
}

const PRESET_OPTIONS: Array<{ id: Exclude<GraphicsPreset, 'custom'>; label: string }> = [
  { id: 'low', label: 'Низко' },
  { id: 'medium', label: 'Средне' },
  { id: 'high', label: 'Высоко' },
  { id: 'ultra', label: 'Ультра' },
];

const SHADOW_OPTIONS: Array<{ id: ShadowQuality; label: string }> = [
  { id: 'off', label: 'Выкл' },
  { id: 'basic', label: 'База' },
  { id: 'high', label: 'Выс.' },
  { id: 'ultra', label: 'Ультра' },
];

const SKID_OPTIONS: Array<{ id: SkidQuality; label: string }> = [
  { id: 'off', label: 'Выкл' },
  { id: 'short', label: 'Мало' },
  { id: 'medium', label: 'Средне' },
  { id: 'long', label: 'Много' },
];

const PARTICLE_OPTIONS: Array<{ id: ParticleQuality; label: string }> = [
  { id: 'off', label: 'Выкл' },
  { id: 'low', label: 'Мало' },
  { id: 'high', label: 'Высоко' },
];

const TOUCH_OPTIONS: Array<{ id: TouchUiMode; label: string }> = [
  { id: 'auto', label: 'Авто' },
  { id: 'on', label: 'Вкл' },
  { id: 'off', label: 'Выкл' },
];

function SegmentedRow<T extends string>({
  label,
  value,
  options,
  onSelect,
}: {
  label: string;
  value: T;
  options: Array<{ id: T; label: string }>;
  onSelect: (id: T) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] text-slate-300">{label}</span>
      <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/5 border border-white/6">
        {options.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onSelect(opt.id)}
            className={`flex-1 py-1.5 px-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              value === opt.id
                ? 'bg-amber-500 text-slate-950 font-semibold'
                : 'text-slate-300 hover:text-white hover:bg-white/10'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function SettingsPanel({
  open,
  onClose,
  settings,
  onChange,
  onClearSkidMarks,
}: SettingsPanelProps) {
  if (!open) return null;

  const applyPreset = (preset: Exclude<GraphicsPreset, 'custom'>) => {
    onChange({
      ...settings,
      ...GRAPHICS_PRESETS[preset],
      preset,
    });
  };

  const patch = (partial: Partial<GraphicsSettings>) => {
    onChange({
      ...settings,
      ...partial,
      preset: 'custom',
    });
  };

  const clearRangePct = Math.round(((1.6 - settings.fogScale) / (1.6 - 0.35)) * 100);

  return (
    <aside
      aria-label="Настройки графики и эффектов"
      className="fixed top-16 right-4 bottom-24 z-30 w-[308px] max-w-[calc(100vw-2rem)] flex flex-col rounded-xl bg-[#0e1116]/92 backdrop-blur-md border border-white/12 shadow-2xl overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/10">
        <div className="flex items-center gap-2">
          <Settings className="w-4 h-4 text-amber-400" />
          <span className="text-sm font-semibold text-white">Настройки</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-slate-400 hover:text-white hover:bg-white/10 rounded-md transition-colors cursor-pointer"
          aria-label="Закрыть настройки"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Controls */}
      <div className="flex-1 overflow-y-auto p-3.5 flex flex-col gap-3.5">
        {/* Preset Selector */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-300">Качество графики</span>
            {settings.preset === 'custom' && (
              <span className="text-[10px] text-amber-400 font-medium">Своё</span>
            )}
          </div>
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/5 border border-white/6">
            {PRESET_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => applyPreset(opt.id)}
                className={`flex-1 py-1.5 px-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  settings.preset === opt.id
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Render Resolution Scale */}
        <label className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-300">Масштаб разрешения</span>
            <span className="font-mono-num text-amber-300">{Math.round(settings.renderScale * 100)}%</span>
          </div>
          <input
            type="range"
            min={0.5}
            max={1.5}
            step={0.05}
            value={settings.renderScale}
            onChange={(e) => patch({ renderScale: Number(e.target.value) })}
            className="w-full accent-amber-500 cursor-pointer"
          />
        </label>

        {/* Shadows */}
        <SegmentedRow
          label="Тени"
          value={settings.shadows}
          options={SHADOW_OPTIONS}
          onSelect={(shadows) => patch({ shadows })}
        />

        {/* Tire Skid Marks */}
        <div className="flex flex-col gap-2 pt-2 border-t border-white/8">
          <SegmentedRow
            label="Следы от шин"
            value={settings.skidMarks}
            options={SKID_OPTIONS}
            onSelect={(skidMarks) => patch({ skidMarks })}
          />

          <label className={`flex flex-col gap-1.5 ${settings.skidMarks === 'off' ? 'opacity-45 pointer-events-none' : ''}`}>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300">Насыщенность следов</span>
              <span className="font-mono-num text-amber-300">{Math.round(settings.skidOpacity * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.1}
              max={1.0}
              step={0.05}
              value={settings.skidOpacity}
              onChange={(e) => patch({ skidOpacity: Number(e.target.value) })}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </label>

          <button
            type="button"
            onClick={onClearSkidMarks}
            className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 text-[11px] font-medium text-slate-200 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Стереть следы от шин</span>
          </button>
        </div>

        {/* Particles & Visibility */}
        <div className="flex flex-col gap-3 pt-2 border-t border-white/8">
          <SegmentedRow
            label="Дым, искры и осколки"
            value={settings.particles}
            options={PARTICLE_OPTIONS}
            onSelect={(particles) => patch({ particles })}
          />

          <label className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300">Дальность видимости</span>
              <span className="font-mono-num text-amber-300">{Math.max(0, Math.min(100, clearRangePct))}%</span>
            </div>
            <input
              type="range"
              min={0.35}
              max={1.6}
              step={0.05}
              value={1.95 - settings.fogScale}
              onChange={(e) => patch({ fogScale: Number((1.95 - Number(e.target.value)).toFixed(2)) })}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </label>
        </div>

        {/* Touch UI override (useful on touch-screen laptops!) */}
        <div className="pt-2 border-t border-white/8">
          <SegmentedRow
            label="Кнопки управления на экране"
            value={settings.touchUi}
            options={TOUCH_OPTIONS}
            onSelect={(touchUi) => onChange({ ...settings, touchUi })}
          />
        </div>
      </div>

      {/* Footer */}
      <div className="px-3.5 py-2.5 border-t border-white/10">
        <button
          type="button"
          onClick={() => onChange({ ...DEFAULT_GRAPHICS_SETTINGS })}
          className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Сбросить настройки</span>
        </button>
      </div>
    </aside>
  );
}
